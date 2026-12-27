//! Authenticate a window and relay events. Losing a socket only drops its subscription.

use std::sync::Arc;
use std::time::Duration;

use assistant_chat::{Catalog, Question};
use assistant_protocol::{Attachment, Command, Hello, ServerEvent as Event, TurnEvent, TurnKey};
use assistant_threads::{Subscription, Threads};
use axum::extract::ws::{Message, WebSocket};
use tokio::sync::{Mutex, watch};
use tokio::time;

use crate::drafts::Updates;
use crate::inbox::{Inbox, Incoming};

const WRITE_LIMIT: Duration = Duration::from_secs(1);
type Histories = Arc<Mutex<Threads>>;

pub(super) async fn connected(
    mut socket: WebSocket,
    mut stopped: watch::Receiver<bool>,
    chats: Histories,
    token: String,
    drafts: Updates,
    catalog: Catalog,
) {
    tokio::select! {
        _ = stopped.changed() => (),
        _ = session(&mut socket, chats, token, drafts, catalog) => (),
    }
    let _ = time::timeout(WRITE_LIMIT, socket.send(Message::Close(None))).await;
}

async fn send(socket: &mut WebSocket, event: &(impl serde::Serialize + Sync)) -> Option<()> {
    let text = serde_json::to_string(event).ok()?;
    time::timeout(WRITE_LIMIT, socket.send(Message::Text(text.into())))
        .await
        .ok()?
        .ok()
}

async fn authenticate(socket: &mut WebSocket, token: &str) -> Option<Hello> {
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
    Some(hello)
}

async fn ready(
    socket: &mut WebSocket,
    updates: &mut Updates,
    active: Option<&Subscription>,
) -> Option<()> {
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
            resume: active.map(Subscription::status),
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
        &TurnEvent::Failed {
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
    catalog: Catalog,
) -> Option<()> {
    let hello = authenticate(socket, &token).await?;
    let mut active = if let Some(key) = hello.recover {
        chats.lock().await.resume(&key, hello.seen)
    } else {
        None
    };
    ready(socket, &mut updates, active.as_ref()).await?;
    let mut inbox = Inbox::new(updates, catalog);
    loop {
        let next = next_command(socket, &mut inbox, &mut active).await?;
        if let Command::RenameProject { id, name } = next {
            // Do not change which name identifies a project mid-approval.
            let project = chats
                .try_lock()
                .ok()
                .filter(|threads| !threads.busy())
                .and_then(|_guard| inbox.updates.rename_project(&id, &name));
            send(socket, &Event::ProjectRenamed { project }).await?;
            continue;
        }
        if let Command::RemoveProject { id } = next {
            let removed = chats
                .try_lock()
                .is_ok_and(|threads| !threads.busy() && inbox.updates.remove_project(&id));
            send(socket, &Event::ProjectRemoved { id, removed }).await?;
            continue;
        }
        if let Command::Delete { thread } = next {
            if thread.is_empty() || thread.len() > 64 {
                return None;
            }
            // A draft can have no conversation yet. A repeated request
            // after a lost acknowledgement must also be safe.
            let removed = chats.lock().await.forget(&thread);
            send(socket, &Event::Deletion { thread, removed }).await?;
            continue;
        }
        let Command::Ask {
            thread,
            project,
            id,
            model,
            effort,
            mcp,
            instructions,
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
        if let Some(file) = instructions {
            question = question.with_project_instructions(file.path, file.text);
        }
        if let Some(server) = mcp {
            question = question.with_mcp_server(server);
        }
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
        if active.is_some() {
            reject(socket, id, "Wait for this reply or stop it first.").await?;
            continue;
        }
        let key = TurnKey {
            thread,
            id: id.clone(),
        };
        let model = inbox.catalog.settings(model, effort);
        let result = chats.lock().await.start(key, model, question);
        match result {
            Ok(turn) => active = Some(turn),
            Err(reason) => reject(socket, id, reason).await?,
        }
    }
}

// Relay public activity until the window needs a workspace operation.
async fn next_command(
    socket: &mut WebSocket,
    inbox: &mut Inbox,
    active: &mut Option<Subscription>,
) -> Option<Command> {
    loop {
        let incoming = if let Some(turn) = active.as_mut() {
            tokio::select! {
                event = turn.next() => {
                    let event = event?;
                    send(socket, event.as_ref()).await?;
                    if event.is_terminal() {
                        *active = None;
                    }
                    continue;
                }
                incoming = inbox.next(socket) => incoming?,
            }
        } else {
            inbox.next(socket).await?
        };
        let next = match incoming {
            Incoming::Notify(event) => {
                send(socket, &event).await?;
                continue;
            }
            Incoming::Command(command) => command,
        };
        if let Command::Steer { key, request, text } = next {
            if key.id.len() > 64 || key.thread.len() > 64 || request.len() > 64 {
                return None;
            }
            let result = match active.as_ref() {
                Some(turn) => turn.steer(&key, request.clone(), text).await,
                None => Err("This turn has ended."),
            };
            if let Err(message) = result {
                send(
                    socket,
                    &Event::SteerRejected {
                        id: key.id,
                        request,
                        message: message.into(),
                    },
                )
                .await?;
            }
            continue;
        }
        if let Command::Stop { id } = next {
            if let Some(turn) = active.as_ref() {
                turn.stop(&id).await;
            }
            continue;
        }
        if let Command::Decide { id, step, allow } = next {
            if let Some(turn) = active.as_ref() {
                turn.decide(&id, step, allow).await;
            }
            continue;
        }
        return Some(next);
    }
}
