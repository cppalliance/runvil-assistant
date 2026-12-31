//! Session-owned conversations. A socket owns a subscription, never the
//! task that runs inference or the authority to answer a later turn's review.
//!
//! ## Invariants
//!
//! - **Role:** Tier 2: Conversation & Runtime - host-owned multi-chat task
//!   lifetimes (`Threads`), journal reconciliation, turn admission, archive and
//!   follow-up queues (`FollowUpWriter`), and `TerminalHeads`.
//! - **Allowed workspace dependencies:** `assistant-chat`,
//!   `assistant-inference`, `assistant-input`, `assistant-journal`, and
//!   `assistant-protocol`; HTTP/WebSocket serving and profile writers live in
//!   `assistant-server`.
//! - **Core guarantees:** Owns running turn tasks on the host so client
//!   disconnects only drop subscriptions. Admits at most one active turn per
//!   chat while sibling conversations progress concurrently, commits project
//!   updates atomically with admission, restricts follow-up edits to the latest
//!   `FollowUpWriter` lease, and accepts each `ApprovalKey` decision at most
//!   once from a caught-up subscriber.

mod approvals;
mod archive;
pub use archive::History;
mod events;
mod follow_up;
mod terminal;
mod timeline;
pub use terminal::{TerminalHead, TerminalHeads};

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::io;
use std::path::PathBuf;
use std::sync::Arc;

use assistant_chat::{Activity, Answer, Conversation, Steering};
use assistant_inference::ModelSettings;
use assistant_input::Question;
use assistant_protocol::{
    ApprovalKey, Decision, MAX_RECOVERED_CHATS, PendingMessages, QueuedText, RestoredTurn, Resume,
    TurnEvent, TurnInput, TurnKey,
};
use tokio::sync::{Mutex, mpsc, oneshot, watch};
use tokio::task::JoinHandle;
use tokio::time::Instant;

use assistant_journal::{Journal, Recording, Replay, STORAGE, SavedTurn};
use follow_up::FollowUp;
pub use follow_up::FollowUpWriter;
use timeline::{Cursor, Timeline};

const TURN_ENDED: &str = "This turn is no longer running.";

/// Each thread owns its conversation, plugin runs and latest turn. Different
/// threads run independently. A completed turn stays replayable until that
/// thread is deleted or accepts its next request.
pub struct Threads {
    heads: terminal::Heads,
    entries: HashMap<String, Thread>,
    approvals_disabled: watch::Sender<bool>,
    root: Option<PathBuf>,
}

impl Threads {
    /// Observe cached committed terminal frontiers without reading journals.
    #[must_use]
    pub fn terminal_heads(&self) -> watch::Receiver<TerminalHeads> {
        self.heads.0.subscribe()
    }

    /// Reconcile only unavailable heads. This never executes saved work.
    /// A concurrent completion wins over the reconciled snapshot.
    pub async fn reconcile_terminal_heads(&self) {
        let unknown: Vec<_> = self
            .heads
            .0
            .borrow()
            .iter()
            .filter(|(_, head)| matches!(head, TerminalHead::Unavailable(_)))
            .map(|(id, head)| (id.clone(), head.clone()))
            .collect();
        for (id, captured) in unknown {
            let Some(thread) = self.entries.get(&id) else {
                continue;
            };
            if let Ok(turns) = thread.journal.turns().await {
                let terminal = turns
                    .into_iter()
                    .rev()
                    .find(|turn| turn.terminal)
                    .map(|turn| turn.input.id);
                self.heads.0.send_modify(|heads| {
                    if heads.get(&id) == Some(&captured) {
                        heads.insert(id.clone(), TerminalHead::Known(terminal));
                    }
                });
            }
        }
    }
    /// Whether this exact identity is in the conversation registry, including cold history.
    #[must_use]
    pub fn contains(&self, thread: &str) -> bool {
        self.entries.contains_key(thread)
    }

    /// Read whether this exact conversation consumed the submission identity.
    /// A missing conversation returns false without creating it. Presence does
    /// not prove visible input, execution or completion; this never starts work.
    /// The caller must keep admission serialized through its recovery decision.
    ///
    /// # Errors
    /// Returns the journal's safe diagnosis for an invalid submission or an
    /// unreadable receipt. Unknown presence must not be treated as absence.
    pub async fn contains_submission(&self, key: &TurnKey) -> Result<bool, &'static str> {
        match self.entries.get(&key.thread) {
            Some(thread) => thread.journal.contains_submission(&key.id).await,
            None => Ok(false),
        }
    }

    /// Create a disposable registry, with an in-memory Runvil journal per chat.
    #[must_use]
    pub fn memory() -> Self {
        Self {
            heads: terminal::Heads::default(),
            entries: HashMap::new(),
            approvals_disabled: watch::Sender::new(false),
            root: None,
        }
    }
}

struct TurnState {
    terminal: terminal::Publisher,
    publish: watch::Sender<Timeline>,
    approvals_disabled: watch::Sender<bool>,
    recording: Recording,
}

struct Thread {
    conversation: Arc<Mutex<Conversation>>,
    journal: Arc<Journal>,
    latest: Option<Turn>,
}

struct Turn {
    input: Arc<TurnInput>,
    follow_up: Arc<watch::Sender<FollowUp>>,
    started: Instant,
    feed: watch::Receiver<Timeline>,
    control: mpsc::Sender<Control>,
    task: Option<JoinHandle<()>>,
    replay: Replay,
    reader: std::sync::Weak<Journal>,
}

enum Control {
    Stop,
    Decide {
        key: ApprovalKey,
        decision: Decision,
    },
    Steer {
        input: Steering,
        plugins: Option<Vec<String>>,
        admitted: oneshot::Sender<Result<(), &'static str>>,
    },
}

/// A window's view of one specific turn. Safe to drop and resume.
pub struct Subscription {
    input: Arc<TurnInput>,
    follow_up: Arc<watch::Sender<FollowUp>>,
    started: Instant,
    cursor: Cursor,
    control: mpsc::Sender<Control>,
}

fn matches_turn(input: &TurnInput, key: &TurnKey) -> bool {
    input.thread == key.thread && input.id == key.id
}

impl Threads {
    /// List live turns for a newly opened window without browser recovery keys.
    #[must_use]
    pub fn active(&self) -> Vec<TurnKey> {
        self.entries
            .values()
            .filter(|thread| thread.busy())
            .filter_map(|thread| thread.latest.as_ref())
            .map(|turn| TurnKey {
                thread: turn.input.thread.clone(),
                id: turn.input.id.clone(),
            })
            .collect()
    }

    /// Observe whether interactive approvals are disabled for this process.
    /// Starts `false` (approvals enabled) for every new application and becomes
    /// `true` after [`Decision::DisableApprovals`], resetting on restart or
    /// an explicit [`Self::enable_approvals`] call.
    #[must_use]
    pub fn approvals_disabled(&self) -> watch::Receiver<bool> {
        self.approvals_disabled.subscribe()
    }

    /// Enable interactive review without restarting or changing saved chats.
    /// Already-enabled review succeeds even while work is running. Otherwise
    /// every chat must be idle, so no automatic approval can still be committing.
    /// This synchronous operation neither admits work nor changes a queue.
    ///
    /// # Errors
    /// Returns a safe explanation if any chat is still running, leaving the
    /// mode unchanged. Retrying after work finishes or stops is safe.
    ///
    /// ```
    /// let mut threads = assistant_threads::Threads::memory();
    /// threads.enable_approvals().expect("already enabled");
    /// assert!(!*threads.approvals_disabled().borrow());
    /// ```
    pub fn enable_approvals(&mut self) -> Result<(), &'static str> {
        if !*self.approvals_disabled.borrow() {
            return Ok(());
        }
        if self.entries.values().any(Thread::busy) {
            return Err("Finish or stop all running chats before enabling approvals.");
        }
        self.approvals_disabled.send_replace(false);
        Ok(())
    }

    /// Whether this project's turns are still reviewing or executing.
    /// Other projects and turns without a project do not block its mutation.
    #[must_use]
    pub fn project_busy(&self, project: &str) -> bool {
        self.entries.values().any(|thread| {
            thread.busy()
                && thread
                    .latest
                    .as_ref()
                    .is_some_and(|turn| turn.input.project.as_deref() == Some(project))
        })
    }

    fn persistent_dir(&self, thread: &str) -> Result<Option<PathBuf>, &'static str> {
        let Some(root) = &self.root else {
            return Ok(None);
        };
        let id = uuid::Uuid::parse_str(thread).map_err(|_| "Invalid conversation identifier.")?;
        if self
            .entries
            .keys()
            .any(|key| key != thread && uuid::Uuid::parse_str(key).ok() == Some(id))
        {
            return Err("Use this conversation's original identifier.");
        }
        Ok(Some(root.join(id.to_string())))
    }

    /// Start one turn and retain its input and remaining drafts for a window reload.
    /// The server keeps the task alive across socket changes. Other chats can
    /// start and continue work independently; only this chat's replay is replaced.
    ///
    /// # Errors
    /// Returns a user-facing explanation if the same chat already has a running
    /// turn, the same chat has previously accepted this turn id or the remaining
    /// drafts are invalid. At most [`MAX_RECOVERED_CHATS`] chats can run at once;
    /// completed chats do not count. Storage failures may leave admitted input;
    /// its identity remains reserved and recovery never executes it. Retry a
    /// failed or stopped request with a fresh id.
    pub async fn start(
        &mut self,
        input: TurnInput,
        settings: ModelSettings,
        question: Question,
        remaining: PendingMessages,
    ) -> Result<Subscription, &'static str> {
        let directory = self.persistent_dir(&input.thread)?;
        if self.entries.get(&input.thread).is_some_and(Thread::busy) {
            return Err("Wait for this reply or stop it first.");
        }
        let follow_up = FollowUp::new(remaining)?;
        if self.entries.values().filter(|thread| thread.busy()).count() >= MAX_RECOVERED_CHATS {
            const _: () = assert!(MAX_RECOVERED_CHATS == 64);
            return Err("64 chats are already running. Stop a reply or wait for one to finish.");
        }
        let recording = self.record_input(&input, directory).await?;
        let replay = recording.replay();
        let prior = recording.prior_checkpoint().map(str::to_owned);
        let history = self.entries.get_mut(&input.thread).ok_or(STORAGE)?;
        let reader = Arc::downgrade(&history.journal);
        let conversation = Arc::clone(&history.conversation);
        let (control, commands) = mpsc::channel(8);
        let (publish, feed) = watch::channel(Timeline::default());
        let id = input.id.clone();
        let started = Instant::now();
        let mut state = TurnState {
            terminal: self.heads.publisher(&input.thread),
            publish,
            approvals_disabled: self.approvals_disabled.clone(),
            recording,
        };
        let task = tokio::spawn(async move {
            let mut chat = conversation.lock().await;
            if let Some(saved) = prior
                && let Err(message) = chat.restore_checkpoint(&saved)
            {
                let event = TurnEvent::Failed {
                    id,
                    message: message.into(),
                };
                if let Err(error) = publish_event(
                    &mut state.recording,
                    &state.publish,
                    Some(&state.terminal),
                    event,
                )
                .await
                {
                    state
                        .publish
                        .send_modify(|timeline| timeline.failure = Some(error));
                } else {
                    let elapsed = elapsed_ms(started);
                    state
                        .publish
                        .send_modify(|timeline| timeline.finished_ms = Some(elapsed));
                }
                return;
            }
            let (tx, rx) = mpsc::channel(128);
            let (steering, input) = mpsc::channel(Steering::LIMIT);
            let answer = chat.ask_with_steering(settings, question, tx, input);
            Box::pin(run_turn(id, started, answer, rx, commands, steering, state)).await;
        });
        let turn = Turn {
            input: Arc::new(input),
            follow_up: Arc::new(watch::Sender::new(follow_up)),
            started,
            feed,
            control,
            task: Some(task),
            replay,
            reader,
        };
        let stream = turn.subscribe(0).ok_or("Unable to open this turn.")?;
        history.latest = Some(turn);
        Ok(stream)
    }

    async fn record_input(
        &mut self,
        input: &TurnInput,
        directory: Option<PathBuf>,
    ) -> Result<Recording, &'static str> {
        if !self.entries.contains_key(&input.thread) {
            let persistent = directory.is_some();
            let journal = if let Some(path) = directory {
                let directory = path.clone();
                tokio::task::spawn_blocking(move || std::fs::create_dir_all(directory))
                    .await
                    .map_err(|_| STORAGE)?
                    .map_err(|_| STORAGE)?;
                Journal::open_or_create(path.join("journal.sqlite"))
                    .await
                    .map_err(|_| STORAGE)?
            } else {
                Journal::memory()
            };
            let saved = if persistent {
                journal.turns().await?
            } else {
                Vec::new()
            };
            self.heads.set(
                &input.thread,
                TerminalHead::Known(
                    saved
                        .into_iter()
                        .rev()
                        .find(|turn| turn.terminal)
                        .map(|turn| turn.input.id),
                ),
            );
            self.entries.insert(
                input.thread.clone(),
                Thread {
                    conversation: Arc::default(),
                    journal: Arc::new(journal),
                    latest: None,
                },
            );
        }
        let history = self.entries.get_mut(&input.thread).ok_or(STORAGE)?;
        if let Some(turn) = history.latest.as_mut()
            && let Some(task) = turn.task.take()
        {
            let _ = task.await;
        }
        let prior_head = self.heads.0.borrow().get(&input.thread).cloned();
        let refresh_head = matches!(prior_head, Some(TerminalHead::Unavailable(_)))
            || history.latest.as_ref().is_some_and(|turn| {
                !matches!(&prior_head, Some(TerminalHead::Known(Some(id))) if id == &turn.input.id)
            });
        if refresh_head {
            self.heads.set(
                &input.thread,
                TerminalHead::Unavailable(uuid::Uuid::new_v4().to_string()),
            );
        }
        let result = history.journal.admit(input).await;
        // Admission settles previously interrupted work. Refresh only when its
        // previous turn lacked a confirmed head; ordinary admission stays cached.
        if result.is_ok() && refresh_head {
            let turns = history.journal.turns().await?;
            self.heads.set(
                &input.thread,
                TerminalHead::Known(
                    turns
                        .into_iter()
                        .rev()
                        .find(|turn| turn.terminal)
                        .map(|turn| turn.input.id),
                ),
            );
        }
        if result.is_err() {
            self.heads.set(
                &input.thread,
                TerminalHead::Unavailable(uuid::Uuid::new_v4().to_string()),
            );
        }
        result
    }

    /// Rejoin a matching turn after the given number of non-preview items.
    /// A mismatched identity or impossible position exposes no history.
    #[must_use]
    pub fn resume(&self, key: &TurnKey, seen: u32) -> Option<Subscription> {
        self.entries
            .get(&key.thread)?
            .latest
            .as_ref()
            .filter(|turn| matches_turn(&turn.input, key))?
            .subscribe(seen as usize)
    }

    /// Release an idle chat and its replay data. Repeated deletion is safe.
    /// Returns `true` when the chat is now absent (including never-created or
    /// already-deleted chats). Returns `false` while work or a read is active,
    /// for invalid or differently-spelled persistent UUIDs, or on
    /// storage/removal failure. Removal may already have started on filesystem
    /// failure; retry is safe. Other chats are unaffected.
    pub async fn forget(&mut self, thread: &str) -> bool {
        let Ok(path) = self.persistent_dir(thread) else {
            return false;
        };
        if self.entries.get(thread).is_some_and(Thread::busy) {
            return false;
        }
        let previous_head = self.heads.0.borrow().get(thread).cloned();
        if previous_head.is_some() {
            self.heads.set(
                thread,
                TerminalHead::Unavailable(uuid::Uuid::new_v4().to_string()),
            );
        }
        if let Some(mut entry) = self.entries.remove(thread) {
            if let Some(turn) = entry.latest.as_mut()
                && let Some(task) = turn.task.take()
            {
                let _ = task.await;
            }
            let Thread {
                conversation,
                journal,
                latest,
            } = entry;
            match Arc::try_unwrap(journal) {
                Ok(journal) => {
                    if journal.close().await.is_err() {
                        return false;
                    }
                }
                Err(journal) => {
                    if let Some(head) = previous_head {
                        self.heads.set(thread, head);
                    }
                    self.entries.insert(
                        thread.to_owned(),
                        Thread {
                            conversation,
                            journal,
                            latest,
                        },
                    );
                    return false;
                }
            }
            drop(latest);
        }
        if let Some(path) = path {
            let removed =
                tokio::task::spawn_blocking(move || match std::fs::remove_dir_all(path) {
                    Ok(()) => true,
                    Err(error) => error.kind() == io::ErrorKind::NotFound,
                })
                .await
                .unwrap_or(false);
            if removed {
                self.heads.remove(thread);
            }
            return removed;
        }
        self.heads.remove(thread);
        true
    }

    /// Cancel every turn before waiting for cleanup and releasing all conversations.
    pub async fn shutdown(&mut self) {
        for turn in self
            .entries
            .values()
            .filter_map(|thread| thread.latest.as_ref())
        {
            let _ = turn.control.send(Control::Stop).await;
        }
        for turn in self
            .entries
            .values_mut()
            .filter_map(|thread| thread.latest.as_mut())
        {
            if let Some(task) = turn.task.take() {
                let _ = task.await;
            }
        }
        for (_, entry) in self.entries.drain() {
            if let Ok(journal) = Arc::try_unwrap(entry.journal) {
                let _ = journal.close().await;
            }
        }
    }
}

impl Drop for Threads {
    fn drop(&mut self) {
        // Dropping the owner without shutdown must not leave work running
        // just because a window still holds a subscription.
        for turn in self
            .entries
            .values()
            .filter_map(|thread| thread.latest.as_ref())
        {
            if let Some(task) = &turn.task {
                task.abort();
            }
        }
    }
}

impl Thread {
    fn busy(&self) -> bool {
        self.latest.as_ref().is_some_and(|turn| {
            !turn.feed.borrow().finished()
                && turn.task.as_ref().is_some_and(|task| !task.is_finished())
        })
    }
}

impl Turn {
    fn archived(journal: &Arc<Journal>, saved: SavedTurn) -> Self {
        let (control, _) = mpsc::channel(1);
        let (_, feed) = watch::channel(Timeline::restored(saved.count, saved.elapsed_ms));
        Self {
            input: Arc::new(saved.input),
            follow_up: Arc::new(watch::Sender::new(FollowUp::default())),
            started: Instant::now(),
            feed,
            control,
            task: None,
            replay: saved.replay,
            reader: Arc::downgrade(journal),
        }
    }
    fn subscribe(&self, seen: usize) -> Option<Subscription> {
        // A task lost before its outcome cannot answer a replayed review.
        if self.task.as_ref().is_some_and(JoinHandle::is_finished) && !self.feed.borrow().finished()
        {
            return None;
        }
        Some(Subscription {
            input: Arc::clone(&self.input),
            follow_up: Arc::clone(&self.follow_up),
            started: self.started,
            cursor: Cursor::open(&self.feed, seen, self.reader.clone(), self.replay.clone())?,
            control: self.control.clone(),
        })
    }
}

impl Subscription {
    /// Report the replay boundary, pending review and last steering admission.
    #[must_use]
    pub fn status(&self) -> Resume {
        self.cursor.status(&self.input.id)
    }

    /// Restore the composer and its replay boundary at the same instant.
    /// Use this pair when a window needs both parts of a reload.
    #[must_use]
    pub fn restore_with_status(&self) -> (Resume, Box<RestoredTurn>) {
        // Copy immutable attachments outside both locks. A terminal event can
        // clear a review and steering together while this copy is in progress.
        let input = self.input.as_ref().clone();
        let saved = self.follow_up.borrow();
        let timeline = self.cursor.snapshot();
        let status = timeline.status(&input.id);
        let steering = timeline.restored_steering(&saved.queue);
        let elapsed_ms = timeline
            .finished_ms
            .unwrap_or_else(|| elapsed_ms(self.started));
        drop(timeline);
        let restored = RestoredTurn {
            input,
            follow_up: saved.text.clone(),
            queue: saved.queue.clone(),
            steering,
            elapsed_ms,
        };
        (status, Box::new(restored))
    }

    /// Get the next public item or preview. Safe to cancel while waiting.
    pub async fn next(&mut self) -> Option<Arc<TurnEvent>> {
        self.cursor.next(&self.input.id).await
    }

    /// Only an explicit stop for this turn can interrupt its work.
    pub async fn stop(&self, key: &TurnKey) {
        if matches_turn(&self.input, key) {
            let _ = self.control.send(Control::Stop).await;
        }
    }

    /// Answer a review this subscription has seen on the exact turn.
    /// Duplicate and stale decisions are ignored.
    pub async fn decide(&self, key: &TurnKey, approval: ApprovalKey, decision: Decision) {
        if matches_turn(&self.input, key) && self.cursor.can_decide(approval) {
            let _ = self
                .control
                .send(Control::Decide {
                    key: approval,
                    decision,
                })
                .await;
        }
    }

    /// Queue text for the next inference in this turn. Only a replayable
    /// [`TurnEvent::Steered`] confirms consumption. If the turn stops before
    /// that event, the message stays with the user.
    ///
    /// # Errors
    /// Rejects stale turns, blank or oversized input, repeated request IDs
    /// and messages beyond the turn's steering limit.
    pub async fn steer(
        &self,
        key: &TurnKey,
        request: String,
        text: String,
    ) -> Result<(), &'static str> {
        if !matches_turn(&self.input, key) {
            return Err(TURN_ENDED);
        }
        let input = Steering::new(request, text)?;
        // Steering belongs to the current turn's captured tools. A queued
        // message with another selection must remain for its own next turn.
        let plugins = if let Some(row) = self
            .follow_up
            .borrow()
            .queue
            .iter()
            .find(|row| row.id == input.request())
        {
            let same = match (&row.plugins, &self.input.plugins) {
                (None, None) => true,
                (Some(a), Some(b)) => {
                    a.iter().all(|name| b.contains(name)) && b.iter().all(|name| a.contains(name))
                }
                _ => false,
            };
            if !same {
                return Err("This queued message has different plugins. Send it as the next turn.");
            }
            row.plugins.clone()
        } else {
            self.input.plugins.clone()
        };
        let (admitted, result) = oneshot::channel();
        self.control
            .send(Control::Steer {
                input,
                plugins,
                admitted,
            })
            .await
            .map_err(|_| TURN_ENDED)?;
        result.await.map_err(|_| TURN_ENDED)?
    }
}

fn validate_message(id: &str, text: &str) -> Result<(), &'static str> {
    if id.len() > 64 || id.trim().is_empty() {
        return Err("Invalid message ID.");
    }
    assistant_input::validate_text(text)
}

// Serialize admission with Stop and completion for every window. Never wait
// for capacity here. This same task must poll the consumer.
fn enqueue(
    steering: &mpsc::Sender<Steering>,
    submitted: &mut HashSet<String>,
    input: Steering,
    plugins: Option<Vec<String>>,
    publish: &watch::Sender<Timeline>,
) -> Result<(), &'static str> {
    if submitted.len() >= Steering::LIMIT {
        return Err("This turn has reached its steering limit.");
    }
    let permit = steering.try_reserve().map_err(|_| TURN_ENDED)?;
    if !submitted.insert(input.request().to_owned()) {
        return Err("This message has already been submitted.");
    }
    // The queue snapshot can arrive after admission. Keep one exact
    // request independently until the next admission or terminal event.
    publish.send_modify(|state| {
        state.steering = Some(QueuedText {
            plugins,
            id: input.request().to_owned(),
            text: input.text().to_owned(),
        });
        permit.send(input);
    });
    Ok(())
}

fn elapsed_ms(started: Instant) -> u32 {
    u32::try_from(started.elapsed().as_millis()).unwrap_or(u32::MAX)
}

async fn run_turn(
    id: String,
    started: Instant,
    answer: impl Future<Output = Result<Answer, &'static str>>,
    mut rx: mpsc::Receiver<Activity>,
    mut commands: mpsc::Receiver<Control>,
    steering: mpsc::Sender<Steering>,
    state: TurnState,
) {
    let TurnState {
        terminal,
        publish,
        approvals_disabled,
        mut recording,
    } = state;
    let mut mode = approvals_disabled.subscribe();
    let mut reviews = approvals::Reviews::default();
    let mut submitted = HashSet::new();
    let result = {
        tokio::pin!(answer);
        loop {
            tokio::select! {
                // Honor a queued Stop before polling inference or dispatching a tool.
                biased;
                control = commands.recv() => match control {
                    None | Some(Control::Stop) => break None,
                    Some(Control::Steer { input, plugins, admitted }) => {
                        let _ = admitted.send(enqueue(&steering, &mut submitted, input, plugins, &publish));
                    }
                    Some(Control::Decide { key, decision }) => {
                        if let Err(error) = reviews.decide(&id, key, decision, &publish, &approvals_disabled, &mut recording).await { break Some(Err(error)); }
                    }
                },
                () = reviews.closed() => { if let Err(error) = reviews.resolve(&id, false, &publish, &mut recording).await { break Some(Err(error)); } },
                changed = mode.changed() => {
                    if changed.is_ok() && *mode.borrow_and_update() && let Err(error) = reviews.resolve(&id, true, &publish, &mut recording).await { break Some(Err(error)); }
                },
                result = &mut answer => break Some(result),
                Some(update) = rx.recv() => {
                    match update {
                        Activity::Review { step, request, permission, decision } => {
                            let disabled = *approvals_disabled.borrow();
                            if let Err(error) = reviews.request(&id, ApprovalKey { step, request }, (permission, decision), &publish, disabled, &mut recording).await { break Some(Err(error)); }
                        }
                        Activity::Checkpoint { state, committed } => {
                            if let Err(error) = recording.checkpoint(state).await { break Some(Err(error)); }
                            let _ = committed.send(());
                        }
                        update => {
                            let (event, committed) = events::progress(&id, update);
                            if let Some(event) = event && let Err(error) = publish_event(&mut recording, &publish, Some(&terminal), event).await { break Some(Err(error)); }
                            if let Some(committed) = committed { let _ = committed.send(()); }
                        }
                    }
                }
            }
        }
    };
    let _ = reviews.resolve(&id, false, &publish, &mut recording).await;
    let elapsed_ms = elapsed_ms(started);
    // Scope confirmation can fail after the original approval was delivered.
    // Preserve that causal warning even when storage also rejects closing records.
    let scope_failure = matches!(result, Some(Err(approvals::SCOPE_STORAGE)));
    let closing = events::finish(id, result, rx, elapsed_ms);
    for event in closing {
        if let Err(error) = publish_event(&mut recording, &publish, Some(&terminal), event).await {
            publish.send_modify(|state| {
                state.failure = Some(if scope_failure {
                    approvals::SCOPE_STORAGE
                } else {
                    error
                });
            });
            return;
        }
    }
    publish.send_modify(|state| state.finished_ms = Some(elapsed_ms));
}

async fn publish_event(
    recording: &mut Recording,
    publish: &watch::Sender<Timeline>,
    terminal: Option<&terminal::Publisher>,
    mut event: TurnEvent,
) -> Result<(), &'static str> {
    let interrupted = if let TurnEvent::Failed { id, .. } | TurnEvent::Stopped { id } = &event {
        publish.borrow().interrupted_answer(id)
    } else {
        None
    };
    if let Some(interrupted) = interrupted {
        recording.event(&interrupted).await?;
        publish.send_modify(|state| state.push(interrupted));
    }
    publish.borrow().explain_failure(&mut event);
    if !event.is_provisional() {
        if let Err(error) = recording.event(&event).await {
            if let Some(terminal) = terminal {
                terminal.unavailable();
            }
            return Err(error);
        }
        if event.is_terminal() {
            let id = match &event {
                TurnEvent::Answer(reply) => &reply.id,
                TurnEvent::Failed { id, .. } | TurnEvent::Stopped { id } => id,
                _ => unreachable!("terminal classification"),
            };
            if let Some(terminal) = terminal {
                terminal.committed(id);
            }
        }
    }
    publish.send_modify(|state| state.push(event));
    Ok(())
}
