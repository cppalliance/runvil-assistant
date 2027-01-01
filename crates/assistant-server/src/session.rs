//! Authenticate a window and relay events. Losing a socket only drops its subscription.

use std::collections::{HashSet, VecDeque};
use std::sync::Arc;
use std::time::Duration;

use assistant_inference::Catalog;
use assistant_input::Question;
use assistant_protocol::{
    ApprovalKey, Attachment, Hello, MAX_RECOVERED_CHATS, PendingMessages, Recovery,
    ServerEvent as Event, SubmissionRecovery, SubmissionState, TurnEvent, TurnInput, TurnKey,
    TurnNotification,
};
use assistant_threads::{FollowUpWriter, Subscription, Threads};
use axum::extract::ws::{Message, WebSocket};
use tokio::sync::{Mutex, watch};
use tokio::time;

use crate::drafts::Updates;
use crate::inbox::{Inbox, Incoming, SessionCommand};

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
    // 64 recovery records, including maximally escaped 64-byte identities.
    if value.len() > 64 * 1024 {
        return None;
    }
    let hello: Hello = serde_json::from_str(&value).ok()?;
    if hello.token != token || !valid_recovery(&hello) {
        return None;
    }
    Some(hello)
}

fn valid_key(key: &TurnKey) -> bool {
    !key.id.is_empty() && key.id.len() <= 64 && !key.thread.is_empty() && key.thread.len() <= 64
}

fn valid_recovery(hello: &Hello) -> bool {
    let mut threads = HashSet::new();
    hello.recover.len() <= MAX_RECOVERED_CHATS
        && hello
            .recover
            .iter()
            .all(|item| valid_key(&item.key) && threads.insert(item.key.thread.as_str()))
}

async fn ready(
    socket: &mut WebSocket,
    chats: &Histories,
    catalog: &Catalog,
    updates: &mut Updates,
    approvals_disabled: &mut watch::Receiver<bool>,
    active: Vec<TurnKey>,
) -> Option<()> {
    let models = time::timeout(Duration::from_secs(2), catalog.saved_models())
        .await
        .unwrap_or_default();
    let providers = time::timeout(Duration::from_secs(3), catalog.providers())
        .await
        .unwrap_or_default();
    let plugins = tokio::task::spawn_blocking(assistant_plugins::installed_plugins)
        .await
        .ok()?
        .into_iter()
        .map(|plugin| assistant_protocol::InstalledPlugin {
            name: plugin.name().to_owned(),
            version: plugin.version().to_owned(),
        })
        .collect();
    // Capture one editor snapshot, then observe its exact submission identities
    // under the same lock as admission. Receipt presence never removes text.
    let (drafts, projects, archived_threads, idle_draft_recovery, queued_draft_recovery) = {
        let threads = chats.lock().await;
        let (drafts, projects) = updates.initial();
        let mut recovery = Vec::with_capacity(drafts.idle_drafts.len());
        for draft in &drafts.idle_drafts {
            let key = TurnKey {
                thread: draft.thread.clone(),
                id: draft.submission.clone(),
            };
            let state = match threads.contains_submission(&key).await {
                Ok(false) => SubmissionState::Unused,
                Ok(true) => SubmissionState::Used,
                Err(_) => SubmissionState::Unavailable,
            };
            recovery.push(SubmissionRecovery {
                thread: draft.thread.clone(),
                submission: draft.submission.clone(),
                state,
            });
        }
        let mut queued = Vec::new();
        for queue in &drafts.queued_drafts {
            for row in &queue.rows {
                let key = TurnKey {
                    thread: queue.thread.clone(),
                    id: row.message.id.clone(),
                };
                let state = match threads.contains_submission(&key).await {
                    Ok(false) => SubmissionState::Unused,
                    Ok(true) => SubmissionState::Used,
                    Err(_) => SubmissionState::Unavailable,
                };
                queued.push(SubmissionRecovery {
                    thread: queue.thread.clone(),
                    submission: row.message.id.clone(),
                    state,
                });
            }
        }
        (
            drafts,
            projects,
            updates.archived_threads(),
            recovery,
            queued,
        )
    };
    let unsaved = *updates.failure.borrow_and_update();
    let approvals_disabled = *approvals_disabled.borrow_and_update();
    send(
        socket,
        &Event::Ready {
            read_states: updates.read_snapshot(),
            active,
            archived_threads,
            idle_draft_recovery,
            queued_draft_recovery,
            approvals_disabled,
            models,
            providers,
            plugins,
            drafts: Some(drafts),
            projects,
            unsaved,
        },
    )
    .await
}

// The writer survives terminal delivery so late composer edits remain recoverable.
// Claim it under the registry lock; an older socket cannot reclaim a newer lease.
struct Joined {
    key: TurnKey,
    active: Option<Subscription>,
    writer: FollowUpWriter,
}

fn join(key: TurnKey, turn: Subscription) -> Joined {
    let writer = turn.follow_up_writer();
    Joined {
        key,
        active: Some(turn),
        writer,
    }
}

async fn admit(
    chats: &Histories,
    catalog: &Catalog,
    updates: &Updates,
    input: TurnInput,
    queued: Option<PendingMessages>,
) -> Result<Joined, &'static str> {
    // Prepare the potentially large copies outside the admission lock.
    // Keep the submitted input intact for reload.
    let model = catalog
        .settings(input.model.clone(), input.effort.clone())
        .with_max_tokens(input.max_tokens);
    let mut question = Question::new(input.prompt.clone());
    if let Some(limit) = input.max_tool_calls {
        question = question.with_max_tool_calls(limit.get())?;
    }
    if let Some(text) = &input.chat_instructions {
        question = question.with_chat_instructions(text.clone())?;
    }
    if let Some(plugins) = &input.plugins {
        question = question.with_plugins(plugins.clone());
    }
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
    if queued.is_some() && !updates.is_editor() {
        return Err("Another window owns these queued messages. Reconnect before sending them.");
    }
    if updates.is_archived(&input.thread) {
        return Err("Restore this chat before sending another message.");
    }
    if let Some(id) = &input.project {
        let folder = updates
            .project(id)
            .ok_or("Project unavailable. Reopen the folder and try again.")?;
        question = question.with_project(folder);
    }
    let key = TurnKey {
        thread: input.thread.clone(),
        id: input.id.clone(),
    };
    threads
        .start(input, model, question, queued.unwrap_or_default())
        .await
        .map(|turn| join(key, turn))
}

async fn reject(socket: &mut WebSocket, key: &TurnKey, message: &str) -> Option<()> {
    let event = TurnEvent::Failed {
        id: key.id.clone(),
        message: message.into(),
    };
    send(socket, &TurnNotification::Turn { key, event: &event }).await
}

async fn restore_turns(
    socket: &mut WebSocket,
    recovered: Vec<(Recovery, Option<Joined>)>,
) -> Option<VecDeque<Joined>> {
    let mut joined = VecDeque::new();
    // Every recovery result precedes replay, letting the window finish rebuilding
    // its chats before any terminal event can submit a queued follow-up.
    for (request, turn) in recovered {
        let active = turn.as_ref().and_then(|turn| turn.active.as_ref());
        let (resume, restore) = active
            .filter(|_| request.restore && request.seen == 0)
            .map(Subscription::restore_with_status)
            .unzip();
        send(
            socket,
            &Event::Resumed {
                key: request.key,
                resume: resume.or_else(|| active.map(Subscription::status)),
                restore,
            },
        )
        .await?;
        if let Some(turn) = turn {
            joined.push_back(turn);
        }
    }
    Some(joined)
}

async fn restore_session(
    socket: &mut WebSocket,
    chats: &Histories,
    catalog: &Catalog,
    updates: &mut Updates,
    mut hello: Hello,
) -> Option<(VecDeque<Joined>, watch::Receiver<bool>)> {
    let load_history = hello.history;
    let (active, recovered, mut history, mut approvals_disabled) = {
        let threads = chats.lock().await;
        threads.reconcile_terminal_heads().await;
        updates.claim_drafts();
        let active = if load_history {
            threads.active()
        } else {
            Vec::new()
        };
        for key in &active {
            if !hello.recover.iter().any(|request| request.key == *key) {
                hello.recover.push(Recovery {
                    key: key.clone(),
                    seen: 0,
                    restore: true,
                });
            }
        }
        let recovered = hello
            .recover
            .into_iter()
            .map(|request| {
                let turn = threads
                    .resume(&request.key, request.seen)
                    .map(|turn| join(request.key.clone(), turn));
                (request, turn)
            })
            .collect::<Vec<_>>();
        let excluded = recovered
            .iter()
            .filter_map(|(request, turn)| turn.as_ref().map(|_| request.key.clone()))
            .collect();
        let history = threads.history(excluded);
        let approvals_disabled = threads.approvals_disabled();
        (active, recovered, history, approvals_disabled)
    };
    ready(
        socket,
        chats,
        catalog,
        updates,
        &mut approvals_disabled,
        active,
    )
    .await?;
    if load_history {
        loop {
            match history.next().await {
                Ok(Some(turn)) => {
                    send(socket, &Event::History { turn }).await?;
                }
                Ok(None) => break,
                Err(message) => {
                    send(
                        socket,
                        &Event::HistoryError {
                            message: message.into(),
                        },
                    )
                    .await?;
                    return None;
                }
            }
        }
        send(socket, &Event::HistoryComplete).await?;
    }
    drop(history);
    let joined = restore_turns(socket, recovered).await?;
    Some((joined, approvals_disabled))
}

async fn steer(
    chats: &Histories,
    updates: &Updates,
    joined: &VecDeque<Joined>,
    key: TurnKey,
    request: String,
    text: String,
) -> Result<(), &'static str> {
    // Serialize editor handoff with immediate queue admission, not consumption.
    // Existing storage work may delay the actor; no model or review is awaited.
    let _threads = chats.lock().await;
    if !updates.is_editor() {
        return Err("Another window owns these queued messages. Reconnect before steering.");
    }
    match active_turn(joined, &key) {
        Some(turn) => turn.steer(&key, request.clone(), text).await,
        None => Err("This turn has ended."),
    }
}

fn active_turn<'a>(joined: &'a VecDeque<Joined>, key: &TurnKey) -> Option<&'a Subscription> {
    joined
        .iter()
        .find(|turn| turn.key == *key)
        .and_then(|turn| turn.active.as_ref())
}

async fn reject_steering(
    socket: &mut WebSocket,
    key: TurnKey,
    request: String,
    message: &'static str,
) -> Option<()> {
    send(
        socket,
        &Event::SteerRejected {
            key,
            request,
            message: message.into(),
        },
    )
    .await
}

async fn submit(
    socket: &mut WebSocket,
    chats: &Histories,
    catalog: &Catalog,
    updates: &Updates,
    joined: &mut VecDeque<Joined>,
    input: TurnInput,
    queued: Option<PendingMessages>,
) -> Option<()> {
    let key = TurnKey {
        thread: input.thread.clone(),
        id: input.id.clone(),
    };
    if !valid_key(&key) {
        return None;
    }
    if joined
        .iter()
        .any(|turn| turn.key.thread == key.thread && turn.active.is_some())
    {
        reject(socket, &key, "Wait for this reply or stop it first.").await?;
        return Some(());
    }
    match admit(chats, catalog, updates, input, queued).await {
        Ok(turn) => {
            joined.retain(|old| old.key.thread != key.thread);
            joined.push_back(turn);
        }
        Err(reason) => reject(socket, &key, reason).await?,
    }
    Some(())
}

async fn delete_thread(
    socket: &mut WebSocket,
    chats: &Histories,
    updates: &Updates,
    joined: &mut VecDeque<Joined>,
    thread: String,
) -> Option<()> {
    if thread.is_empty() || thread.len() > 64 {
        return None;
    }
    // A draft can have no conversation yet. A repeated request
    // after a lost acknowledgement must also be safe.
    let removed = {
        let mut threads = chats.lock().await;
        if updates.is_editor() {
            let removed = threads.forget(&thread).await;
            if removed {
                updates.deleted(&thread).await;
            }
            removed
        } else {
            false
        }
    };
    if removed {
        joined.retain(|turn| turn.key.thread != thread);
    }
    send(socket, &Event::Deletion { thread, removed }).await
}

async fn enable_approvals(socket: &mut WebSocket, chats: &Histories) -> Option<()> {
    // Serialize the idle check and mode change with turn admission.
    let error = chats
        .lock()
        .await
        .enable_approvals()
        .err()
        .map(str::to_owned);
    if error.is_none() {
        // Confirm even an already-enabled retry. Leave the watch
        // cursor untouched so a newer mode change cannot be lost.
        send(socket, &Event::ApprovalMode { disabled: false }).await?;
    }
    send(socket, &Event::EnableApprovalsResult { error }).await
}

async fn session(
    socket: &mut WebSocket,
    chats: Histories,
    token: String,
    mut updates: Updates,
    catalog: Catalog,
) -> Option<()> {
    let hello = authenticate(socket, &token).await?;
    let (mut joined, mut approvals_disabled) =
        restore_session(socket, &chats, &catalog, &mut updates, hello).await?;
    let mut inbox = Inbox::new(updates, catalog);
    loop {
        match next_command(socket, &mut inbox, &mut joined, &mut approvals_disabled).await? {
            SessionCommand::EnableApprovals => enable_approvals(socket, &chats).await?,
            SessionCommand::Steer { key, request, text } => {
                (valid_key(&key) && request.len() <= 64).then_some(())?;
                if let Err(message) = steer(
                    &chats,
                    &inbox.updates,
                    &joined,
                    key.clone(),
                    request.clone(),
                    text,
                )
                .await
                {
                    reject_steering(socket, key, request, message).await?;
                }
            }
            SessionCommand::Stop { key } => {
                if let Some(turn) = active_turn(&joined, &key) {
                    turn.stop(&key).await;
                }
            }
            SessionCommand::Decide {
                key,
                step,
                request,
                decision,
            } => {
                if let Some(turn) = active_turn(&joined, &key) {
                    turn.decide(&key, ApprovalKey { step, request }, decision)
                        .await;
                }
            }
            SessionCommand::RememberFollowUp { key, text, queue } => {
                if let Some(turn) = joined.iter().find(|turn| turn.key == key) {
                    turn.writer.remember(&key, text, queue);
                }
            }
            SessionCommand::RenameProject { id, name } => {
                // Serialize the project check and mutation with turn admission.
                let project = {
                    let threads = chats.lock().await;
                    (!threads.project_busy(&id))
                        .then(|| inbox.updates.rename_project(&id, &name))
                        .flatten()
                };
                send(socket, &Event::ProjectRenamed { project }).await?;
            }
            SessionCommand::RemoveProject { id } => {
                let removed = {
                    let threads = chats.lock().await;
                    if threads.project_busy(&id) {
                        false
                    } else {
                        inbox.updates.remove_project(&id);
                        true
                    }
                };
                send(socket, &Event::ProjectRemoved { id, removed }).await?;
            }
            SessionCommand::Delete { thread } => {
                delete_thread(socket, &chats, &inbox.updates, &mut joined, thread).await?;
            }
            SessionCommand::SetArchive { thread, archived } => {
                let event =
                    crate::archiving::result(&chats, &inbox.updates, thread, archived).await;
                send(socket, &event).await?;
            }
            SessionCommand::Ask(input) => {
                submit(
                    socket,
                    &chats,
                    &inbox.catalog,
                    &inbox.updates,
                    &mut joined,
                    *input,
                    None,
                )
                .await?;
            }
            SessionCommand::AskQueued { input, remaining } => {
                submit(
                    socket,
                    &chats,
                    &inbox.catalog,
                    &inbox.updates,
                    &mut joined,
                    *input,
                    Some(remaining),
                )
                .await?;
            }
        }
    }
}

// Each next() is cancellation-safe. Borrow subscriptions only while polling;
// rotating after delivery prevents one replay from starving another chat.
async fn next_turn(joined: &mut VecDeque<Joined>) -> (usize, Option<Arc<TurnEvent>>) {
    let waits = joined
        .iter_mut()
        .enumerate()
        .filter_map(|(index, turn)| {
            turn.active
                .as_mut()
                .map(|active| Box::pin(async move { (index, active.next().await) }))
        })
        .collect::<Vec<_>>();
    if waits.is_empty() {
        return std::future::pending().await;
    }
    futures_util::future::select_all(waits).await.0
}

// Relay public activity until the window needs a session operation.
async fn next_command(
    socket: &mut WebSocket,
    inbox: &mut Inbox,
    joined: &mut VecDeque<Joined>,
    approvals_disabled: &mut watch::Receiver<bool>,
) -> Option<SessionCommand> {
    loop {
        let incoming = tokio::select! {
            changed = approvals_disabled.changed() => {
                changed.ok()?;
                let disabled = *approvals_disabled.borrow_and_update();
                send(socket, &Event::ApprovalMode { disabled }).await?;
                continue;
            }
            (index, event) = next_turn(joined) => {
                let mut turn = joined.remove(index)?;
                if let Some(event) = event {
                    if event.is_terminal() { send(socket, &Event::ReadStates { snapshot: inbox.updates.read_snapshot() }).await?; }
                    send(socket, &TurnNotification::Turn { key: &turn.key, event: &event }).await?;
                    if event.is_terminal() { turn.active = None; }
                } else {
                    reject(socket, &turn.key, "This turn is no longer available.").await?;
                    turn.active = None;
                }
                joined.push_back(turn);
                continue;
            }
            incoming = inbox.next(socket) => incoming?,
        };
        match incoming {
            Incoming::Notify(event) => {
                if matches!(&*event, Event::ReadStateResult { .. }) {
                    send(
                        socket,
                        &Event::ReadStates {
                            snapshot: inbox.updates.read_snapshot(),
                        },
                    )
                    .await?;
                }
                send(socket, &*event).await?;
            }
            Incoming::Command(command) => return Some(command),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::drafts;
    use assistant_protocol::Command;
    use std::task::{Context, Waker};

    #[test]
    fn generated_token_limits_accept_only_positive_whole_u32_values() {
        use assistant_protocol::Draft;
        use serde_json::{Value, json};

        let draft = json!({"id":"chat","text":"Keep","model":"local","pinned":false});
        let input = json!({"thread":"chat","id":"turn","model":"local","prompt":"Keep"});
        assert!(
            serde_json::from_value::<Draft>(draft.clone())
                .unwrap()
                .max_tokens
                .is_none()
        );
        assert!(
            serde_json::from_value::<TurnInput>(input.clone())
                .unwrap()
                .max_tokens
                .is_none()
        );
        for value in [Value::Null, json!(1), json!(1024), json!(u32::MAX)] {
            let mut draft = draft.clone();
            let mut input = input.clone();
            draft["maxTokens"] = value.clone();
            input["maxTokens"] = value.clone();
            let draft: Draft = serde_json::from_value(draft).unwrap();
            let input: TurnInput = serde_json::from_value(input).unwrap();
            assert_eq!(draft.max_tokens, input.max_tokens);
            assert_eq!(serde_json::to_value(draft).unwrap()["maxTokens"], value);
            assert_eq!(serde_json::to_value(input).unwrap()["maxTokens"], value);
        }
        for value in [
            json!(0),
            json!(-1),
            json!(1.5),
            json!(4_294_967_296_u64),
            json!("1024"),
        ] {
            let mut draft = draft.clone();
            let mut input = input.clone();
            draft["maxTokens"] = value.clone();
            input["maxTokens"] = value;
            assert!(serde_json::from_value::<Draft>(draft).is_err());
            assert!(serde_json::from_value::<TurnInput>(input).is_err());
        }
    }

    #[test]
    fn tool_limits_decode_positive_overrides_and_leave_upper_bound_to_admission() {
        use assistant_protocol::Draft;
        use serde_json::{Value, json};

        let draft = json!({"id":"chat","text":"Keep","model":"local","pinned":false});
        let input = json!({"thread":"chat","id":"turn","model":"local","prompt":"Keep"});
        assert!(
            serde_json::from_value::<Draft>(draft.clone())
                .unwrap()
                .max_tool_calls
                .is_none()
        );
        assert!(
            serde_json::from_value::<TurnInput>(input.clone())
                .unwrap()
                .max_tool_calls
                .is_none()
        );
        for value in [
            Value::Null,
            json!(1),
            json!(4),
            json!(64),
            json!(65),
            json!(u32::MAX),
        ] {
            let mut draft = draft.clone();
            let mut input = input.clone();
            draft["maxToolCalls"] = value.clone();
            input["maxToolCalls"] = value.clone();
            let draft: Draft = serde_json::from_value(draft).unwrap();
            let input: TurnInput = serde_json::from_value(input).unwrap();
            assert_eq!(draft.max_tool_calls, input.max_tool_calls);
            assert_eq!(serde_json::to_value(draft).unwrap()["maxToolCalls"], value);
            assert_eq!(serde_json::to_value(input).unwrap()["maxToolCalls"], value);
        }
        for value in [
            json!(0),
            json!(-1),
            json!(1.5),
            json!(4_294_967_296_u64),
            json!("4"),
        ] {
            let mut draft = draft.clone();
            let mut input = input.clone();
            draft["maxToolCalls"] = value.clone();
            input["maxToolCalls"] = value;
            assert!(serde_json::from_value::<Draft>(draft).is_err());
            assert!(serde_json::from_value::<TurnInput>(input).is_err());
        }
    }

    #[test]
    fn omitted_plugin_selection_enables_all_but_empty_selection_disables_all() {
        use assistant_protocol::{Draft, QueuedText};
        let mut value =
            serde_json::json!({"thread":"chat","id":"turn","model":"model","prompt":"hello"});
        let default: TurnInput = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(default.plugins, None);
        value["plugins"] = serde_json::json!([]);
        let disabled: TurnInput = serde_json::from_value(value).unwrap();
        assert_eq!(disabled.plugins, Some(vec![]));
        let draft: Draft =
            serde_json::from_value(serde_json::json!({"id":"ab22c840-7a52-413d-8dd1-93e088b51e5e","text":"draft","model":"model","pinned":false})).unwrap();
        assert_eq!(draft.plugins, None);
        let queued: QueuedText =
            serde_json::from_value(serde_json::json!({"id":"row","text":"next"})).unwrap();
        assert_eq!(queued.plugins, None);
    }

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
    async fn delete_retry_during_another_turn_keeps_the_other_edit_and_selection() {
        let dir = tempfile::tempdir().unwrap();
        let (first, writer) = drafts::Profile::open(dir.path().into())
            .await
            .unwrap()
            .start(Arc::new(|| None));
        let removed = uuid::Uuid::new_v4().to_string();
        let kept = uuid::Uuid::new_v4().to_string();
        let mut stale: assistant_protocol::Drafts = serde_json::from_value(serde_json::json!({
            "items":[{"id":removed,"model":"local","text":"Remove","pinned":false},
                     {"id":kept,"model":"local","text":"Keep","pinned":false}],
            "selected":1,"appearance":assistant_protocol::Appearance::default()
        }))
        .unwrap();
        first.remember(stale.clone());
        let chats = Arc::new(Mutex::new(Threads::memory()));
        let delete = async |window: &Updates| {
            let mut threads = chats.lock().await;
            if !window.is_editor() {
                return false;
            }
            let gone = threads.forget(&removed).await;
            if gone {
                window.deleted(&removed).await;
            }
            gone
        };
        assert!(delete(&first).await);
        // The same document reconnects without seeing the deletion reply.
        let mut current = first.clone();
        current.claim_drafts();
        let inbox = Inbox::new(current, Catalog::default());
        let input = TurnInput {
            thread: "other".into(),
            id: "unrelated".into(),
            ..TurnInput::default()
        };
        let mut joined = admit(&chats, &inbox.catalog, &inbox.updates, input, None)
            .await
            .unwrap();
        // No yield on this single-thread runtime until after the retry. The
        // new turn is busy, then its empty question fails without a provider.
        assert_eq!(chats.try_lock().unwrap().active().len(), 1);
        assert!(delete(&inbox.updates).await);
        let expected = {
            // A full draft save can progress even while admission is locked.
            let _guard = chats.try_lock().unwrap();
            stale.items[1].text = "Edited".into();
            inbox.updates.remember(stale.clone());
            stale.items[1].text = "Stale".into();
            first.remember(stale);
            let saved = inbox.updates.initial().0;
            assert_eq!(saved.selected, Some(0));
            assert_eq!(saved.items.len(), 1);
            assert_eq!(saved.items[0].id, kept);
            assert_eq!(saved.items[0].text, "Edited");
            serde_json::to_value(saved).unwrap()
        };
        assert!(matches!(
            &*joined.active.as_mut().unwrap().next().await.unwrap(),
            TurnEvent::Failed { .. }
        ));
        assert!(delete(&inbox.updates).await);
        drop(first);
        drop(inbox);
        writer.await.unwrap().unwrap();
        let bytes = std::fs::read(dir.path().join("drafts.json")).unwrap();
        let saved: assistant_protocol::Drafts = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(serde_json::to_value(saved).unwrap(), expected);
    }

    #[tokio::test]
    async fn editor_handoff_serializes_queued_admission_and_steering() {
        for handoff_first in [false, true] {
            let (old, writer) = drafts::Profile::memory().start(Arc::new(|| None));
            let mut current = old.clone();
            let chats = Arc::new(Mutex::new(Threads::memory()));
            let catalog = Catalog::default();
            let key = TurnKey {
                thread: uuid::Uuid::new_v4().to_string(),
                id: uuid::Uuid::new_v4().to_string(),
            };
            let input = TurnInput {
                thread: key.thread.clone(),
                id: key.id.clone(),
                ..TurnInput::default()
            };
            let guard = chats.lock().await;
            let mut ask = Box::pin(admit(
                &chats,
                &catalog,
                &old,
                input,
                Some(PendingMessages::default()),
            ));
            assert!(
                ask.as_mut()
                    .poll(&mut Context::from_waker(Waker::noop()))
                    .is_pending()
            );
            if handoff_first {
                current.claim_drafts();
            }
            drop(guard);
            let result = ask.await;
            if handoff_first {
                assert_eq!(
                    result.err(),
                    Some(
                        "Another window owns these queued messages. Reconnect before sending them."
                    )
                );
                assert!(!chats.lock().await.contains_submission(&key).await.unwrap());
                drop(current);
                drop(old);
                writer.await.unwrap().unwrap();
                continue;
            }
            let joined = VecDeque::from([result.unwrap()]);
            // No executor yield after admission: enqueue precedes the blank
            // model's local failure. This asserts admission, not consumption.
            assert!(
                steer(
                    &chats,
                    &old,
                    &joined,
                    key.clone(),
                    "first".into(),
                    "Accepted instruction".into()
                )
                .await
                .is_ok()
            );
            let guard = chats.lock().await;
            let mut pending = Box::pin(steer(
                &chats,
                &old,
                &joined,
                key.clone(),
                "late".into(),
                "Stale instruction".into(),
            ));
            assert!(
                pending
                    .as_mut()
                    .poll(&mut Context::from_waker(Waker::noop()))
                    .is_pending()
            );
            current.claim_drafts();
            drop(guard);
            assert_eq!(
                pending.await,
                Err("Another window owns these queued messages. Reconnect before steering.")
            );
            assert!(chats.lock().await.contains_submission(&key).await.unwrap());
            chats.lock().await.shutdown().await;
            drop(current);
            drop(old);
            writer.await.unwrap().unwrap();
        }
    }

    #[tokio::test]
    async fn archiving_while_ask_waits_rejects_admission_without_new_history() {
        let writer = {
            let (updates, writer) = drafts::Profile::memory().start(Arc::new(|| None));
            let chats = Arc::new(Mutex::new(Threads::memory()));
            let thread = uuid::Uuid::new_v4().to_string();
            let catalog = Catalog::default();
            let mut first = admit(
                &chats,
                &catalog,
                &updates,
                TurnInput {
                    thread: thread.clone(),
                    id: "first".into(),
                    ..TurnInput::default()
                },
                None,
            )
            .await
            .unwrap();
            assert!(
                first
                    .active
                    .as_mut()
                    .unwrap()
                    .next()
                    .await
                    .unwrap()
                    .is_terminal()
            );
            let guard = chats.lock().await;
            let input = TurnInput {
                thread: thread.clone(),
                id: "late".into(),
                ..TurnInput::default()
            };
            let mut ask = std::pin::pin!(admit(&chats, &catalog, &updates, input, None));
            assert!(
                ask.as_mut()
                    .poll(&mut Context::from_waker(Waker::noop()))
                    .is_pending()
            );
            assert_eq!(guard.active(), []);
            updates.set_archived(&thread, true).unwrap();
            drop(guard);
            assert_eq!(
                ask.await.err(),
                Some("Restore this chat before sending another message.")
            );
            let threads = chats.lock().await;
            assert_eq!(threads.active(), []);
            assert!(
                threads
                    .resume(
                        &TurnKey {
                            thread,
                            id: "first".into()
                        },
                        0
                    )
                    .is_some()
            );
            writer
        };
        writer.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn removing_a_project_while_ask_waits_prevents_a_stale_grant() {
        let writer = {
            let (updates, writer) = drafts::Profile::memory().start(Arc::new(|| None));
            let dir = tempfile::tempdir().unwrap();
            let project = updates
                .register(dir.path().canonicalize().unwrap())
                .unwrap();
            let inbox = Inbox::new(updates, Catalog::default());
            let chats = Arc::new(Mutex::new(Threads::memory()));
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
            let mut ask =
                std::pin::pin!(admit(&chats, &inbox.catalog, &inbox.updates, input, None));
            assert!(
                ask.as_mut()
                    .poll(&mut Context::from_waker(Waker::noop()))
                    .is_pending()
            );
            inbox.updates.remove_project(&project.id);
            drop(guard);
            assert_eq!(
                ask.await.err(),
                Some("Project unavailable. Reopen the folder and try again.")
            );
            let threads = chats.try_lock().unwrap();
            assert_eq!(threads.active(), []);
            assert!(threads.resume(&key, 0).is_none());
            writer
        };
        writer.await.unwrap().unwrap();
    }
}
