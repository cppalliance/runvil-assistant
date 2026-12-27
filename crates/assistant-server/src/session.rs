//! Serve one window. Closing the socket cancels its pending request.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use assistant_chat::{Activity, Conversation, Question};
use axum::extract::ws::{Message, WebSocket};
use tokio::sync::{Mutex, mpsc, oneshot, watch};
use tokio::time;

use crate::drafts::{Snapshots, Updates};
use crate::protocol::{Command, Event};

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

async fn receive(socket: &mut WebSocket, updates: &Snapshots) -> Option<Command> {
    loop {
        match socket.recv().await?.ok()? {
            Message::Text(text) => match serde_json::from_str(&text).ok()? {
                Command::Remember { drafts } => {
                    if text.len() <= 768 * 1024 && updates.borrow().is_some() {
                        updates.send_replace(Some(drafts));
                    }
                }
                command => return Some(command),
            },
            Message::Ping(_) | Message::Pong(_) => (),
            _ => return None,
        }
    }
}

async fn session(
    socket: &mut WebSocket,
    chats: Histories,
    token: String,
    mut updates: Updates,
) -> Option<()> {
    // Host and Origin protect the browser boundary. Only the window started
    // by this process receives the credential to use this user's models.
    let hello = time::timeout(Duration::from_secs(3), socket.recv())
        .await
        .ok()??
        .ok()?;
    if !matches!(hello, Message::Text(value) if value.as_str() == token) {
        return None;
    }
    let models = time::timeout(Duration::from_secs(3), assistant_chat::saved_models())
        .await
        .unwrap_or_default();
    let drafts = updates.snapshots.borrow().clone();
    let unsaved = *updates.failure.borrow_and_update();
    send(
        socket,
        &Event::Ready {
            models,
            drafts,
            unsaved,
        },
    )
    .await?;
    loop {
        let next = tokio::select! {
            Ok(()) = updates.failure.changed() => {
                let unsaved = *updates.failure.borrow_and_update();
                send(socket, &Event::Storage { unsaved }).await?;
                continue;
            }
            command = receive(socket, &updates.snapshots) => command?,
        };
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
            id,
            model,
            prompt,
            file,
        } = next
        else {
            continue;
        };
        if id.is_empty() || id.len() > 64 || thread.is_empty() || thread.len() > 64 {
            return None;
        }
        let mut question = Question::new(prompt);
        if let Some(file) = file {
            question = question.with_file(file.name, file.text);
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
                model,
                question,
                &mut updates,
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
    model: String,
    question: Question,
    updates: &mut Updates,
) -> Option<Event> {
    let (tx, mut rx) = mpsc::channel(128);
    let mut review = None;
    let answer = chat.ask(model, question, tx);
    tokio::pin!(answer);
    loop {
        tokio::select! {
            result = &mut answer => {
                while let Ok(update) = rx.try_recv() {
                    if matches!(update, Activity::Output { .. }) {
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
            Ok(()) = updates.failure.changed() => {
                let unsaved = *updates.failure.borrow_and_update();
                send(socket, &Event::Storage { unsaved }).await?;
            }
            command = receive(socket, &updates.snapshots) => match command? {
                Command::Stop { id: target } if target == id => return Some(Event::Stopped { id }),
                Command::Decide { id: target, step, allow } if target == id => {
                    if let Some((_, respond)) = review.take_if(|(pending, _)| *pending == step) {
                        let _ = respond.send(allow);
                    }
                }
                Command::Delete { thread } => {
                    send(socket, &Event::Deletion { thread, removed: false }).await?;
                }
                Command::Remember { .. } | Command::Stop { .. } | Command::Decide { .. } => (),
                Command::Ask { id: extra, .. } => send(socket, &Event::Failed { id: extra, message: "Wait for this reply or stop it first.".into() }).await?,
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
        Activity::Review {
            step,
            command,
            directory,
            decision,
        } => {
            *review = Some((step, decision));
            Event::Review {
                id,
                step,
                command,
                directory,
            }
        }
        Activity::Output {
            step,
            approved,
            exit,
            text,
        } => Event::Output {
            id,
            step,
            approved,
            exit,
            text,
        },
    };
    send(socket, &event).await
}
