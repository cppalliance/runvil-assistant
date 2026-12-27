//! Serve one window. Closing the socket cancels its pending request.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use assistant_chat::{Activity, Answer, Conversation, ModelSettings, Operation, Question};
use axum::extract::ws::{Message, WebSocket};
use tokio::sync::{Mutex, mpsc, oneshot, watch};
use tokio::time;

use crate::drafts::Updates;
use crate::inbox::{Inbox, Incoming};
use crate::protocol::{Attachment, Command, Event, Hello, Outcome, Reply, TurnKey};

const WRITE_LIMIT: Duration = Duration::from_secs(1);
type Histories = Arc<Mutex<Window>>;

// One window can have only one turn in flight. Keep its last committed
// reply across the gap between updating chat history and delivery.
#[derive(Default)]
pub(super) struct Window {
    conversations: HashMap<String, Conversation>,
    last: Option<(String, Reply)>,
}

impl Window {
    fn recover(&self, key: &TurnKey) -> Option<Reply> {
        let (thread, reply) = self.last.as_ref()?;
        (thread == &key.thread && reply.id == key.id).then(|| reply.clone())
    }

    fn forget(&mut self, thread: &str) {
        self.conversations.remove(thread);
        self.last.take_if(|(owner, _)| owner == thread);
    }
}

pub(super) async fn connected(
    mut socket: WebSocket,
    mut stopped: watch::Receiver<bool>,
    chats: Histories,
    token: String,
    drafts: Updates,
) {
    tokio::select! {
        _ = stopped.changed() => (),
        _ = session(&mut socket, chats, token, drafts) => (),
    }
    let _ = time::timeout(WRITE_LIMIT, socket.send(Message::Close(None))).await;
}

async fn send(socket: &mut WebSocket, event: &Event) -> Option<()> {
    let text = serde_json::to_string(event).ok()?;
    time::timeout(WRITE_LIMIT, socket.send(Message::Text(text.into())))
        .await
        .ok()?
        .ok()
}

async fn handshake(
    socket: &mut WebSocket,
    token: &str,
    updates: &mut Updates,
    chats: &Histories,
) -> Option<()> {
    // Host and Origin protect the browser boundary. Only the window started
    // by this process receives the credential to use this user's models.
    let hello = time::timeout(Duration::from_secs(3), socket.recv())
        .await
        .ok()??
        .ok()?;
    let Message::Text(value) = hello else {
        return None;
    };
    if value.len() > 2048 {
        return None;
    }
    let hello: Hello = serde_json::from_str(&value).ok()?;
    if hello.token != token {
        return None;
    }
    let recovered = if let Some(key) = hello.recover {
        // The old connection may still be dropping the turn. A busy
        // server is not evidence that the answer was lost.
        time::timeout(Duration::from_secs(1), chats.lock())
            .await
            .ok()?
            .recover(&key)
    } else {
        None
    };
    let (models, providers) = time::timeout(Duration::from_secs(3), async {
        tokio::join!(assistant_chat::saved_models(), assistant_chat::providers())
    })
    .await
    .unwrap_or_default();
    let (drafts, projects) = updates.initial();
    let unsaved = *updates.failure.borrow_and_update();
    send(
        socket,
        &Event::Ready {
            recovered,
            models,
            providers,
            drafts,
            projects,
            unsaved,
        },
    )
    .await
}

async fn reject(socket: &mut WebSocket, id: String, message: &str) -> Option<()> {
    send(
        socket,
        &Event::Failed {
            id,
            message: message.into(),
        },
    )
    .await
}

async fn session(
    socket: &mut WebSocket,
    chats: Histories,
    token: String,
    mut updates: Updates,
) -> Option<()> {
    handshake(socket, &token, &mut updates, &chats).await?;
    let mut inbox = Inbox::new(updates);
    loop {
        let next = match inbox.next(socket).await? {
            Incoming::Notify(event) => {
                send(socket, &event).await?;
                continue;
            }
            Incoming::Command(command) => command,
        };
        if let Command::RenameProject { id, name } = next {
            // Do not change which name identifies a project mid-approval.
            let project = chats
                .try_lock()
                .ok()
                .and_then(|_guard| inbox.updates.rename_project(&id, &name));
            send(socket, &Event::ProjectRenamed { project }).await?;
            continue;
        }
        if let Command::RemoveProject { id } = next {
            let removed = chats
                .try_lock()
                .is_ok_and(|_guard| inbox.updates.remove_project(&id));
            send(socket, &Event::ProjectRemoved { id, removed }).await?;
            continue;
        }
        if let Command::Delete { thread } = next {
            if thread.is_empty() || thread.len() > 64 {
                return None;
            }
            // A draft can have no conversation yet. A repeated request
            // after a lost acknowledgement must also be safe.
            let removed = if let Ok(mut histories) = chats.try_lock() {
                histories.forget(&thread);
                true
            } else {
                false
            };
            send(socket, &Event::Deletion { thread, removed }).await?;
            continue;
        }
        // A stop can arrive just after its answer. It must never affect the next turn.
        let Command::Ask {
            thread,
            project,
            id,
            model,
            effort,
            prompt,
            quotes,
            files,
        } = next
        else {
            continue;
        };
        if id.is_empty() || id.len() > 64 || thread.is_empty() || thread.len() > 64 {
            return None;
        }
        let mut question = Question::new(prompt);
        for text in quotes {
            question = question.with_quote(text);
        }
        if let Some(project) = project {
            let Some(folder) = inbox.updates.project(&project) else {
                reject(
                    socket,
                    id,
                    "Project unavailable. Reopen the folder and try again.",
                )
                .await?;
                continue;
            };
            question = question.with_project(folder);
        }
        for file in files {
            question = match file {
                Attachment::Text { name, text } => question.with_file(name, text),
                Attachment::ToolFile { name, text } => question.with_tool_file(name, text),
                Attachment::Image { data } => question.with_image(data),
            };
        }
        let closing = {
            let Ok(mut histories) = chats.try_lock() else {
                reject(socket, id, "Another request is still running.").await?;
                continue;
            };
            turn(
                socket,
                &mut histories,
                TurnKey { thread, id },
                inbox.catalog.settings(model, effort),
                question,
                &mut inbox,
            )
            .await?
        };
        for event in closing {
            send(socket, &event).await?;
        }
    }
}

async fn turn(
    socket: &mut WebSocket,
    window: &mut Window,
    TurnKey { thread, id }: TurnKey,
    model: ModelSettings,
    question: Question,
    inbox: &mut Inbox,
) -> Option<Vec<Event>> {
    let (tx, mut rx) = mpsc::channel(128);
    let mut review = None;
    let result = {
        let chat = window.conversations.entry(thread.clone()).or_default();
        let answer = chat.ask(model, question, tx);
        tokio::pin!(answer);
        loop {
            tokio::select! {
                result = &mut answer => break Some(result),
                Some(update) = rx.recv() => {
                    let event = progress(&id, update, &mut review);
                    send(socket, &event).await?;
                }
                incoming = inbox.next(socket) => match incoming? {
                    Incoming::Notify(event) => send(socket, &event).await?,
                    Incoming::Command(command) => match command {
                        Command::Stop { id: target } if target == id => break None,
                        Command::Decide { id: target, step, allow } if target == id => {
                            if let Some((_, respond)) = review.take_if(|(pending, _)| *pending == step) {
                                let _ = respond.send(allow);
                            }
                        }
                        Command::RenameProject { .. } => {
                            send(socket, &Event::ProjectRenamed { project: None }).await?;
                        }
                        Command::RemoveProject { id } => {
                            send(socket, &Event::ProjectRemoved { id, removed: false }).await?;
                        }
                        Command::Delete { thread } => {
                            send(socket, &Event::Deletion { thread, removed: false }).await?;
                        }
                        Command::AddProject | Command::Remember { .. } | Command::Browse { .. } | Command::Inspect { .. } | Command::CancelBrowse
                            | Command::FindFiles { .. } | Command::CancelFindFiles
                            | Command::Stop { .. } | Command::Decide { .. } => (),
                        Command::Ask { id: extra, .. } => reject(socket, extra, "Wait for this reply or stop it first.").await?,
                    }
                },
            }
        }
    };
    let closing = finish(id, result, rx);
    if let Some(Event::Answer(reply)) = closing.last() {
        window.last = Some((thread, reply.clone()));
    }
    Some(closing)
}

// Inference has stopped. A result may have been queued just before Stop
// won the select. Keep those records in order, without waiting for a
// sender, presenting another approval or replaying stale preview text.
fn finish(
    id: String,
    result: Option<Result<Answer, &'static str>>,
    mut rx: mpsc::Receiver<Activity>,
) -> Vec<Event> {
    let mut events = Vec::new();
    while let Ok(update) = rx.try_recv() {
        if matches!(
            update,
            Activity::Output { .. } | Activity::Blocked { .. } | Activity::Update(_)
        ) {
            events.push(progress(&id, update, &mut None));
        }
    }
    events.push(match result {
        Some(Ok(reply)) => Event::Answer(Reply {
            id,
            text: reply.text,
            partial: reply.partial,
            tokens: reply.tokens,
            window: reply.window,
        }),
        Some(Err(message)) => Event::Failed {
            id,
            message: message.into(),
        },
        None => Event::Stopped { id },
    });
    events
}

fn approval_event(id: String, step: u32, operation: Operation) -> Event {
    match operation {
        Operation::Shell {
            command,
            directory,
            timeout_ms,
        } => Event::Review {
            id,
            step,
            command,
            directory,
            timeout_ms,
        },
        Operation::SearchAttachment { path, query } => Event::Passages {
            id,
            step,
            path,
            query,
        },
        Operation::Grep {
            project,
            path,
            pattern,
            options,
        } => Event::Grep {
            id,
            step,
            project,
            path,
            pattern,
            options,
        },
        Operation::Glob {
            project,
            path,
            pattern,
        } => Event::Glob {
            id,
            step,
            project,
            path,
            pattern,
        },
        Operation::ListDir {
            project,
            path,
            ignore,
        } => Event::ListDir {
            id,
            step,
            project,
            path,
            ignore,
        },
        Operation::Read {
            project,
            path,
            offset,
            limit,
        } => Event::Read {
            id,
            step,
            project,
            path,
            offset,
            limit,
        },
    }
}

fn progress(
    id: &str,
    update: Activity,
    review: &mut Option<(u32, oneshot::Sender<bool>)>,
) -> Event {
    let id = id.to_owned();
    match update {
        Activity::Preview(text) => Event::Preview { id, text },
        Activity::Update(text) => Event::Update { id, text },
        Activity::Blocked { step, reason } => Event::Blocked {
            id,
            step,
            reason: reason.into(),
        },
        Activity::Review {
            step,
            operation,
            decision,
        } => {
            *review = Some((step, decision));
            approval_event(id, step, operation)
        }
        Activity::Output {
            step,
            approved,
            failed,
            exit,
            text,
        } => Event::Output {
            id,
            step,
            outcome: if !approved {
                Outcome::Declined
            } else if failed {
                Outcome::Failed
            } else {
                Outcome::Completed
            },
            exit,
            text,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delivery_matches_both_ids_and_ends_with_the_chat() {
        let mut window = Window::default();
        let mut key = TurnKey {
            thread: "a".into(),
            id: "1".into(),
        };
        let reply = Reply {
            id: "1".into(),
            text: "kept once".into(),
            partial: true,
            tokens: Some(123),
            window: Some(1000),
        };
        assert!(window.recover(&key).is_none());
        window.last = Some(("a".into(), reply));
        key.thread = "b".into();
        assert!(window.recover(&key).is_none());
        key.thread = "a".into();
        key.id = "2".into();
        assert!(window.recover(&key).is_none());
        key.id = "1".into();
        window.forget("b");
        assert_eq!(window.recover(&key).unwrap().text, "kept once");
        assert!(window.recover(&key).unwrap().partial);
        window.forget("a");
        assert!(window.recover(&key).is_none());
    }

    #[test]
    fn stop_preserves_queued_results_and_discards_new_reviews() {
        let (tx, rx) = mpsc::channel(4);
        let (decision, mut pending) = oneshot::channel();
        tx.try_send(Activity::Output {
            step: 1,
            approved: true,
            failed: false,
            exit: Some(0),
            text: "done".into(),
        })
        .unwrap();
        tx.try_send(Activity::Preview("partial".into())).unwrap();
        tx.try_send(Activity::Update("Second step".into())).unwrap();
        tx.try_send(Activity::Review {
            step: 2,
            operation: Operation::Shell {
                command: "pwd".into(),
                directory: "/".into(),
                timeout_ms: 30_000,
            },
            decision,
        })
        .unwrap();

        let events = finish("turn".into(), None, rx);
        assert!(matches!(events.as_slice(), [
            Event::Output { step: 1, outcome: Outcome::Completed, text, .. },
            Event::Update { .. },
            Event::Stopped { id },
        ] if text == "done" && id == "turn"));
        assert_eq!(
            pending.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        );
    }
}
