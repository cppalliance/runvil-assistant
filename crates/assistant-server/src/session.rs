//! Serve one window. Closing the socket cancels its pending request.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use assistant_chat::{Activity, Conversation, ModelSettings, Operation, Question};
use axum::extract::ws::{Message, WebSocket};
use tokio::sync::{Mutex, mpsc, oneshot, watch};
use tokio::time;

use crate::drafts::Updates;
use crate::inbox::{Inbox, Incoming};
use crate::protocol::{Attachment, Command, Event, Outcome};

const WRITE_LIMIT: Duration = Duration::from_secs(1);
type Histories = Arc<Mutex<HashMap<String, Conversation>>>;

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

async fn handshake(socket: &mut WebSocket, token: &str, updates: &mut Updates) -> Option<()> {
    // Host and Origin protect the browser boundary. Only the window started
    // by this process receives the credential to use this user's models.
    let hello = time::timeout(Duration::from_secs(3), socket.recv())
        .await
        .ok()??
        .ok()?;
    if !matches!(hello, Message::Text(value) if value.as_str() == token) {
        return None;
    }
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
            models,
            providers,
            drafts,
            projects,
            unsaved,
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
    handshake(socket, &token, &mut updates).await?;
    let mut inbox = Inbox::new(updates);
    loop {
        let next = match inbox.next(socket).await? {
            Incoming::Notify(event) => {
                send(socket, &event).await?;
                continue;
            }
            Incoming::Command(command) => command,
        };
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
                histories.remove(&thread);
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
                send(
                    socket,
                    &Event::Failed {
                        id,
                        message: "Project unavailable. Reopen the folder and try again.".into(),
                    },
                )
                .await?;
                continue;
            };
            question = question.with_project(folder);
        }
        for file in files {
            question = match file {
                Attachment::Text { name, text } => question.with_file(name, text),
                Attachment::Image { data } => question.with_image(data),
            };
        }
        let event = {
            let Ok(mut histories) = chats.try_lock() else {
                send(
                    socket,
                    &Event::Failed {
                        id,
                        message: "Another request is still running.".into(),
                    },
                )
                .await?;
                continue;
            };
            turn(
                socket,
                histories.entry(thread).or_default(),
                id,
                inbox.catalog.settings(model, effort),
                question,
                &mut inbox,
            )
            .await?
        };
        send(socket, &event).await?;
    }
}

async fn turn(
    socket: &mut WebSocket,
    chat: &mut Conversation,
    id: String,
    model: ModelSettings,
    question: Question,
    inbox: &mut Inbox,
) -> Option<Event> {
    let (tx, mut rx) = mpsc::channel(128);
    let mut review = None;
    let answer = chat.ask(model, question, tx);
    tokio::pin!(answer);
    loop {
        tokio::select! {
            result = &mut answer => {
                while let Ok(update) = rx.try_recv() {
                    if matches!(update, Activity::Output { .. } | Activity::Update(_)) {
                        forward(socket, &id, update, &mut review).await?;
                    }
                }
                return Some(match result {
                    Ok(reply) => Event::Answer {
                        id,
                        text: reply.text,
                        partial: reply.partial,
                        tokens: reply.tokens,
                        window: reply.window,
                    },
                    Err(message) => Event::Failed { id, message: message.into() },
                });
            }
            Some(update) = rx.recv() => forward(socket, &id, update, &mut review).await?,
            incoming = inbox.next(socket) => match incoming? {
                Incoming::Notify(event) => send(socket, &event).await?,
                Incoming::Command(command) => match command {
                Command::Stop { id: target } if target == id => return Some(Event::Stopped { id }),
                Command::Decide { id: target, step, allow } if target == id => {
                    if let Some((_, respond)) = review.take_if(|(pending, _)| *pending == step) {
                        let _ = respond.send(allow);
                    }
                }
                Command::RemoveProject { id } => {
                    send(socket, &Event::ProjectRemoved { id, removed: false }).await?;
                }
                Command::Delete { thread } => {
                    send(socket, &Event::Deletion { thread, removed: false }).await?;
                }
                Command::AddProject | Command::Remember { .. } | Command::Browse { .. } | Command::Inspect { .. } | Command::CancelBrowse
                    | Command::Stop { .. } | Command::Decide { .. } => (),
                Command::Ask { id: extra, .. } => send(socket, &Event::Failed { id: extra, message: "Wait for this reply or stop it first.".into() }).await?,
                }
            },
        }
    }
}

async fn forward(
    socket: &mut WebSocket,
    id: &str,
    update: Activity,
    review: &mut Option<(u32, oneshot::Sender<bool>)>,
) -> Option<()> {
    let id = id.to_owned();
    let event = match update {
        Activity::Preview(text) => Event::Preview { id, text },
        Activity::Update(text) => Event::Update { id, text },
        Activity::Review {
            step,
            operation,
            decision,
        } => {
            *review = Some((step, decision));
            match operation {
                Operation::Shell { command, directory } => Event::Review {
                    id,
                    step,
                    command,
                    directory,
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
    };
    send(socket, &event).await
}
