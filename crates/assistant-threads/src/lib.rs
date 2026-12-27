//! Session-owned conversations. A socket owns a subscription, never the
//! task that runs inference or the authority to answer a later turn's review.

mod events;
mod timeline;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use assistant_chat::{Activity, Answer, Conversation, ModelSettings, Question};
use assistant_protocol::{Resume, TurnEvent, TurnKey};
use tokio::sync::{Mutex, mpsc, oneshot, watch};
use tokio::task::JoinHandle;

use timeline::{Cursor, Timeline};

/// Model history for each chat plus the current window's latest turn.
/// A completed turn stays available until deletion or the next request.
#[derive(Default)]
pub struct Threads {
    histories: HashMap<String, History>,
    latest: Option<Run>,
}

#[derive(Default)]
struct History {
    conversation: Arc<Mutex<Conversation>>,
    submitted: HashSet<String>,
}

struct Run {
    key: TurnKey,
    feed: watch::Receiver<Timeline>,
    control: mpsc::Sender<Control>,
    task: JoinHandle<()>,
}

enum Control {
    Stop,
    Decide { step: u32, allow: bool },
}

/// A window's view of one specific turn. Safe to drop and resume.
pub struct Subscription {
    id: String,
    cursor: Cursor,
    control: mpsc::Sender<Control>,
}

impl Threads {
    /// A project cannot be renamed or detached during a review or execution.
    #[must_use]
    pub fn busy(&self) -> bool {
        self.latest
            .as_ref()
            .is_some_and(|run| !run.feed.borrow().finished() && !run.task.is_finished())
    }

    /// Start one turn. The server keeps the task alive across socket changes.
    ///
    /// # Errors
    /// Returns a user-facing explanation if the window already has a running
    /// turn or the same chat has previously accepted this turn id. Retry a
    /// failed or stopped request with a fresh id.
    pub fn start(
        &mut self,
        key: TurnKey,
        settings: ModelSettings,
        question: Question,
    ) -> Result<Subscription, &'static str> {
        if self.busy() {
            return Err("Wait for this reply or stop it first.");
        }
        let history = self.histories.entry(key.thread.clone()).or_default();
        if !history.submitted.insert(key.id.clone()) {
            return Err("This request has already been submitted.");
        }
        let conversation = Arc::clone(&history.conversation);
        let (control, commands) = mpsc::channel(8);
        let (publish, feed) = watch::channel(Timeline::default());
        let id = key.id.clone();
        let task = tokio::spawn(async move {
            let mut chat = conversation.lock().await;
            let (tx, rx) = mpsc::channel(128);
            run_turn(id, chat.ask(settings, question, tx), rx, commands, publish).await;
        });
        let run = Run {
            key,
            feed,
            control,
            task,
        };
        let stream = run.subscribe(0).ok_or("Unable to open this turn.")?;
        self.latest = Some(run);
        Ok(stream)
    }

    /// Rejoin a matching turn after the given number of non-preview items.
    /// A mismatched identity or impossible position exposes no history.
    #[must_use]
    pub fn resume(&self, key: &TurnKey, seen: u32) -> Option<Subscription> {
        self.latest
            .as_ref()
            .filter(|run| &run.key == key)?
            .subscribe(seen as usize)
    }

    /// Release the conversation and its replay data. Repeated deletion is safe.
    pub fn forget(&mut self, thread: &str) -> bool {
        if self.busy() {
            return false;
        }
        self.histories.remove(thread);
        self.latest.take_if(|run| run.key.thread == thread);
        true
    }

    /// Cancel any outstanding work and wait for the task to release its resources.
    pub async fn shutdown(&mut self) {
        if let Some(run) = &mut self.latest {
            let _ = run.control.send(Control::Stop).await;
            let _ = (&mut run.task).await;
            self.latest = None;
        }
    }
}

impl Drop for Threads {
    fn drop(&mut self) {
        // Dropping the owner without shutdown must not leave work running
        // just because a window still holds a subscription.
        if let Some(run) = &self.latest {
            run.task.abort();
        }
    }
}

impl Run {
    fn subscribe(&self, seen: usize) -> Option<Subscription> {
        // A task lost before its outcome cannot answer a replayed review.
        if self.task.is_finished() && !self.feed.borrow().finished() {
            return None;
        }
        Some(Subscription {
            id: self.key.id.clone(),
            cursor: Cursor::open(&self.feed, seen)?,
            control: self.control.clone(),
        })
    }
}

impl Subscription {
    /// Describe an outstanding decision without granting or denying it.
    #[must_use]
    pub fn status(&self) -> Resume {
        Resume {
            id: self.id.clone(),
            approval: self.cursor.approval(),
        }
    }

    /// Get the next public item or preview. Safe to cancel while waiting.
    pub async fn next(&mut self) -> Option<Arc<TurnEvent>> {
        self.cursor.next(&self.id).await
    }

    /// Only an explicit stop for this turn can interrupt its work.
    pub async fn stop(&self, id: &str) {
        if id == self.id {
            let _ = self.control.send(Control::Stop).await;
        }
    }

    /// Answer a specific outstanding request. Duplicate and stale decisions
    /// are ignored and a decision is never buffered for a later tool.
    pub async fn decide(&self, id: &str, step: u32, allow: bool) {
        if id == self.id && self.cursor.can_decide(step) {
            let _ = self.control.send(Control::Decide { step, allow }).await;
        }
    }
}

async fn run_turn(
    id: String,
    answer: impl Future<Output = Result<Answer, &'static str>>,
    mut rx: mpsc::Receiver<Activity>,
    mut commands: mpsc::Receiver<Control>,
    publish: watch::Sender<Timeline>,
) {
    let mut review: Option<(u32, oneshot::Sender<bool>)> = None;
    let result = {
        tokio::pin!(answer);
        loop {
            tokio::select! {
                // Honor a queued Stop before polling inference or dispatching a tool.
                biased;
                control = commands.recv() => match control {
                    None | Some(Control::Stop) => break None,
                    Some(Control::Decide { step, allow }) => {
                        if let Some((_, respond)) = review.take_if(|(pending, _)| *pending == step) {
                            publish.send_modify(|state| state.approval = None);
                            let _ = respond.send(allow);
                        }
                    }
                },
                result = &mut answer => break Some(result),
                Some(update) = rx.recv() => {
                    let event = events::progress(&id, update, &mut review);
                    publish.send_modify(|state| {
                        state.approval = review.as_ref().map(|(step, _)| *step);
                        state.push(event);
                    });
                }
            }
        }
    };
    let closing = events::finish(id, result, rx);
    publish.send_modify(|state| {
        for event in closing {
            state.push(event);
        }
    });
}
