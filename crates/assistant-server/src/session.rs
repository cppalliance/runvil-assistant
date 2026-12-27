//! Serve one window. Closing the socket cancels its pending request.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use assistant_chat::{Conversation, Question};
use axum::extract::ws::{Message, WebSocket};
use tokio::sync::{Mutex, mpsc, watch};
use tokio::time;

use crate::protocol::{Command, Event};

const WRITE_LIMIT: Duration = Duration::from_secs(1);
type Histories = Arc<Mutex<HashMap<String, Conversation>>>;

pub(super) async fn connected(
    mut socket: WebSocket,
    mut stopped: watch::Receiver<bool>,
    chats: Histories,
    token: String,
) {
    tokio::select! {
        _ = stopped.changed() => (),
        _ = session(&mut socket, chats, token) => (),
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

async fn receive(socket: &mut WebSocket) -> Option<Command> {
    loop {
        match socket.recv().await?.ok()? {
            Message::Text(text) => return serde_json::from_str(&text).ok(),
            Message::Ping(_) | Message::Pong(_) => (),
            _ => return None,
        }
    }
}

async fn session(socket: &mut WebSocket, chats: Histories, token: String) -> Option<()> {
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
    send(socket, &Event::Ready { models }).await?;
    loop {
        // A stop can arrive just after its answer. It must never affect the next turn.
        let Command::Ask {
            thread,
            id,
            model,
            prompt,
            file,
        } = receive(socket).await?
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
) -> Option<Event> {
    let (tx, mut rx) = mpsc::channel(128);
    let saturated = AtomicBool::new(false);
    let answer = chat.ask(model, question, move |piece| {
        // A slow webview must not block inference. On overflow, pause previews
        // until the authoritative answer arrives rather than showing fragments.
        if !saturated.load(Ordering::Relaxed) && tx.try_send(piece).is_err() {
            saturated.store(true, Ordering::Relaxed);
        }
    });
    tokio::pin!(answer);
    loop {
        tokio::select! {
            result = &mut answer => return Some(match result {
                Ok(reply) => Event::Answer { id, text: reply.text, partial: reply.partial },
                Err(message) => Event::Failed { id, message: message.into() },
            }),
            Some(text) = rx.recv() => {
                send(socket, &Event::Preview { id: id.clone(), text }).await?;
            }
            command = receive(socket) => match command? {
                Command::Stop { id: target } if target == id => return Some(Event::Stopped { id }),
                Command::Stop { .. } => (),
                Command::Ask { id: extra, .. } => send(socket, &Event::Failed { id: extra, message: "Wait for this reply or stop it first.".into() }).await?,
            },
        }
    }
}
