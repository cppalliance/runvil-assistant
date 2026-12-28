//! Authenticate a window and relay events. Losing a socket only drops its subscription.

use std::sync::Arc;
use std::time::Duration;

use assistant_chat::{Catalog, Question};
use assistant_protocol::{
    ApprovalKey, Attachment, Command, Hello, PendingMessages, ServerEvent as Event, TurnEvent,
    TurnInput,
};
use assistant_threads::{FollowUpWriter, Subscription, Threads};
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
    restore: bool,
    approval_mode: &mut watch::Receiver<bool>,
) -> Option<()> {
    let (models, providers) = time::timeout(Duration::from_secs(3), async {
        tokio::join!(assistant_chat::saved_models(), assistant_chat::providers())
    })
    .await
    .unwrap_or_default();
    let (drafts, projects) = updates.initial();
    let unsaved = *updates.failure.borrow_and_update();
    let (resume, restore) = active
        .filter(|_| restore)
        .map(Subscription::restore_with_status)
        .unzip();
    let approvals_disabled = *approval_mode.borrow_and_update();
    send(
        socket,
        &Event::Ready {
            approvals_disabled,
            resume: resume.or_else(|| active.map(Subscription::status)),
            restore,
            models,
            providers,
            drafts,
            projects,
            unsaved,
        },
    )
    .await
}

// Claim the composer under the same lock as admission or recovery. An older
// socket must never take over after a newer one has obtained its snapshot.
fn join(turn: Subscription) -> (Subscription, FollowUpWriter) {
    let writer = turn.follow_up_writer();
    (turn, writer)
}

async fn admit(
    chats: &Histories,
    inbox: &Inbox,
    input: TurnInput,
    remaining: PendingMessages,
) -> Result<(Subscription, FollowUpWriter), &'static str> {
    // Prepare the potentially large copies outside the admission lock.
    // Keep the submitted input intact for reload.
    let model = inbox
        .catalog
        .settings(input.model.clone(), input.effort.clone());
    let mut question = Question::new(input.prompt.clone());
    if let Some(file) = &input.instructions {
        question = question.with_project_instructions(file.path.clone(), file.text.clone());
    }
    if let Some(server) = &input.mcp {
        question = question.with_mcp_server(server.clone());
    }
    for text in &input.quotes {
        question = question.with_quote(text.clone());
    }
    for file in input.files.iter().cloned() {
        question = match file {
            Attachment::Text { name, text } => question.with_file(name, text),
            Attachment::ToolFile { name, text } => question.with_tool_file(name, text),
            Attachment::Image { data } => question.with_image(data),
        };
    }
    // Rename and removal take this same lock. Resolve the folder only
    // when we can start immediately, keeping its host path out of replay.
    let mut threads = chats.lock().await;
    if let Some(id) = &input.project {
        let folder = inbox
            .updates
            .project(id)
            .ok_or("Project unavailable. Reopen the folder and try again.")?;
        question = question.with_project(folder);
    }
    threads.start(input, model, question, remaining).map(join)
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
    updates.claim_drafts();
    let (mut active, mut writer) = if let Some(key) = &hello.recover {
        chats.lock().await.resume(key, hello.seen).map(join).unzip()
    } else {
        (None, None)
    };
    let mut approval_mode = chats.lock().await.approval_mode();
    ready(
        socket,
        &mut updates,
        active.as_ref(),
        hello.restore && hello.seen == 0,
        &mut approval_mode,
    )
    .await?;
    let mut inbox = Inbox::new(updates, catalog);
    loop {
        let next = next_command(socket, &mut inbox, &mut active, &mut approval_mode).await?;
        if let Command::RememberFollowUp { key, text, queue } = next {
            if let Some(writer) = &writer {
                writer.remember(&key, text, queue);
            }
            continue;
        }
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
            let removed = {
                let mut threads = chats.lock().await;
                inbox.updates.delete(&thread, || threads.forget(&thread))
            };
            send(socket, &Event::Deletion { thread, removed }).await?;
            continue;
        }
        let (input, remaining) = match next {
            Command::Ask(input) => (input, PendingMessages::default()),
            Command::AskQueued { input, remaining } => (input, remaining),
            _ => continue,
        };
        if input.id.is_empty()
            || input.id.len() > 64
            || input.thread.is_empty()
            || input.thread.len() > 64
        {
            return None;
        }
        if active.is_some() {
            reject(socket, input.id, "Wait for this reply or stop it first.").await?;
            continue;
        }
        let id = input.id.clone();
        match admit(&chats, &inbox, input, remaining).await {
            Ok((turn, editor)) => {
                writer = Some(editor);
                active = Some(turn);
            }
            Err(reason) => reject(socket, id, reason).await?,
        }
    }
}

// Relay public activity until the window needs a workspace operation.
async fn next_command(
    socket: &mut WebSocket,
    inbox: &mut Inbox,
    active: &mut Option<Subscription>,
    approval_mode: &mut watch::Receiver<bool>,
) -> Option<Command> {
    loop {
        let incoming = if let Some(turn) = active.as_mut() {
            tokio::select! {
                changed = approval_mode.changed() => {
                    changed.ok()?;
                    let disabled = *approval_mode.borrow_and_update();
                    send(socket, &Event::ApprovalMode { disabled }).await?;
                    continue;
                }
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
            tokio::select! {
                changed = approval_mode.changed() => {
                    changed.ok()?;
                    let disabled = *approval_mode.borrow_and_update();
                    send(socket, &Event::ApprovalMode { disabled }).await?;
                    continue;
                }
                incoming = inbox.next(socket) => incoming?,
            }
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
        if let Command::Stop { key } = next {
            if let Some(turn) = active.as_ref() {
                turn.stop(&key).await;
            }
            continue;
        }
        if let Command::Decide {
            key,
            step,
            request,
            decision,
        } = next
        {
            if let Some(turn) = active.as_ref() {
                turn.decide(&key, ApprovalKey { step, request }, decision)
                    .await;
            }
            continue;
        }
        return Some(next);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::drafts::{self, Storage};
    use assistant_protocol::TurnKey;
    use std::task::{Context, Waker};

    #[test]
    fn queued_submissions_keep_recovery_data_out_of_the_input() {
        let mut command = serde_json::json!({
            "kind":"askQueued",
            "input":{"thread":"chat","id":"turn","model":"test","prompt":"Hello"},
            "remaining":{"text":"Later","queue":[]}
        });
        for (target, field) in [("input", "remaining"), ("remaining", "prompt")] {
            command[target][field] = "extra".into();
            assert!(serde_json::from_value::<Command>(command.clone()).is_err());
            command[target].as_object_mut().unwrap().remove(field);
        }
        command["prompt"] = "extra".into();
        assert!(serde_json::from_value::<Command>(command).is_err());
    }

    #[test]
    fn turn_controls_require_one_unambiguous_key() {
        for fields in [
            r#""kind":"stop""#,
            r#""kind":"decide","step":1,"request":1,"decision":"once""#,
            r#""kind":"steer","request":"r","text":"Wait""#,
            r#""kind":"rememberFollowUp","text":"Later""#,
        ] {
            let parse = |key: &str| serde_json::from_str::<Command>(&format!("{{{fields},{key}}}"));
            assert!(matches!(
                parse(r#""key":{"thread":"a","id":"turn"}"#).unwrap(),
                Command::Stop { key } | Command::Decide { key, .. } | Command::Steer { key, .. }
                    | Command::RememberFollowUp { key, .. }
                    if key.thread == "a" && key.id == "turn"
            ));
            for invalid in [
                r#""id":"turn""#,
                r#""thread":"a","id":"turn""#,
                r#""key":{"thread":"a"}"#,
                r#""key":{"id":"turn"}"#,
                r#""key":{"thread":"a","id":"turn"},"id":"other""#,
                r#""key":{"thread":"a","id":"turn","extra":null}"#,
                r#""key":{"thread":"a","thread":"b","id":"turn"}"#,
            ] {
                assert!(parse(invalid).is_err(), "Accepted {fields},{invalid}");
            }
        }
    }

    #[tokio::test]
    async fn busy_delete_retry_after_a_lost_reply_keeps_the_other_edit_and_selection() {
        let dir = tempfile::tempdir().unwrap();
        let (first, writer) = drafts::start(Storage::Directory(dir.path().into())).await;
        let removed = uuid::Uuid::new_v4().to_string();
        let kept = uuid::Uuid::new_v4().to_string();
        let mut stale: assistant_protocol::Drafts = serde_json::from_value(serde_json::json!({
            "items":[{"id":removed,"model":"local","text":"Remove"},
                     {"id":kept,"model":"local","text":"Keep"}],
            "selected":1
        }))
        .unwrap();
        first.remember(stale.clone());
        let chats = Histories::default();
        let delete = |window: &Updates| {
            let mut threads = chats.try_lock().unwrap();
            window.delete(&removed, || threads.forget(&removed))
        };
        assert!(delete(&first));
        // The same document reconnects without seeing the deletion reply.
        let mut current = first.clone();
        current.claim_drafts();
        let inbox = Inbox::new(current, Catalog::default());
        let input = TurnInput {
            thread: "other".into(),
            id: "unrelated".into(),
            ..TurnInput::default()
        };
        let (mut active, _) = admit(&chats, &inbox, input, PendingMessages::default())
            .await
            .unwrap();
        // No yield on this single-thread runtime until after the retry. The
        // new turn is busy, then its empty question fails without a provider.
        assert!(chats.try_lock().unwrap().busy());
        assert!(!delete(&inbox.updates));
        let expected = {
            // A full draft save can progress even while admission is locked.
            let _guard = chats.try_lock().unwrap();
            stale.items[1].text = "Edited".into();
            inbox.updates.remember(stale.clone());
            stale.items[1].text = "Stale".into();
            first.remember(stale);
            let saved = inbox.updates.initial().0.unwrap();
            assert_eq!(saved.selected, Some(0));
            assert_eq!(saved.items.len(), 1);
            assert_eq!(saved.items[0].id, kept);
            assert_eq!(saved.items[0].text, "Edited");
            serde_json::to_value(saved).unwrap()
        };
        assert!(matches!(
            &*active.next().await.unwrap(),
            TurnEvent::Failed { .. }
        ));
        assert!(delete(&inbox.updates));
        drop(first);
        drop(inbox);
        writer.await.unwrap().unwrap();
        let bytes = std::fs::read(dir.path().join("drafts.json")).unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(),
            expected
        );
    }

    #[tokio::test]
    async fn removing_a_project_while_ask_waits_prevents_a_stale_grant() {
        let (updates, writer) = drafts::start(Storage::Memory).await;
        writer.await.unwrap().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let project = updates
            .register(dir.path().canonicalize().unwrap())
            .unwrap();
        let inbox = Inbox::new(updates, Catalog::default());
        let chats = Histories::default();
        let key = TurnKey {
            thread: "chat".into(),
            id: "turn".into(),
        };
        let input = TurnInput {
            thread: key.thread.clone(),
            id: key.id.clone(),
            project: Some(project.id.clone()),
            ..TurnInput::default()
        };

        // A second socket owns the removal lock. Poll the incoming Ask up
        // to its first wait, then complete removal before admitting it.
        let guard = chats.lock().await;
        let mut ask = std::pin::pin!(admit(&chats, &inbox, input, PendingMessages::default()));
        assert!(
            ask.as_mut()
                .poll(&mut Context::from_waker(Waker::noop()))
                .is_pending()
        );
        assert!(inbox.updates.remove_project(&project.id));
        drop(guard);
        assert_eq!(
            ask.await.err(),
            Some("Project unavailable. Reopen the folder and try again.")
        );
        let threads = chats.try_lock().unwrap();
        assert!(!threads.busy());
        assert!(threads.resume(&key, 0).is_none());
    }
}
