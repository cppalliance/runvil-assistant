//! Only the last window to join a turn can update its unsent messages.

use std::collections::HashSet;
use std::sync::{Arc, Weak};

use assistant_input::MAX_TEXT_BYTES;
use assistant_protocol::{PendingMessages, QueuedText, TurnKey};
use tokio::sync::watch;

use super::{Subscription, validate_message};

#[derive(Default)]
pub(super) struct FollowUp {
    writer: Arc<()>,
    pub(super) text: String,
    pub(super) queue: Vec<QueuedText>,
}

fn valid(text: &str, queue: &[QueuedText]) -> bool {
    let mut ids = HashSet::new();
    text.len() <= MAX_TEXT_BYTES
        && queue.len() <= 8
        && queue
            .iter()
            .all(|item| validate_message(&item.id, &item.text).is_ok() && ids.insert(&item.id))
}

impl FollowUp {
    pub(super) fn new(
        PendingMessages { text, queue }: PendingMessages,
    ) -> Result<Self, &'static str> {
        if !valid(&text, &queue) {
            return Err("Could not save the remaining messages. Check the queue before retrying.");
        }
        Ok(Self {
            writer: Arc::default(),
            text,
            queue,
        })
    }
}

/// One window's permission to save drafts. A terminal frame can be in transit,
/// but keeping this handle must not keep the turn or its draft alive.
pub struct FollowUpWriter {
    key: TurnKey,
    follow_up: Weak<watch::Sender<FollowUp>>,
    writer: Arc<()>,
}

impl FollowUpWriter {
    /// Remember the unsent draft and optionally replace its ordered text queue.
    /// `None` keeps the queue. An empty list clears it. Ignore the entire update
    /// for a different turn, oversized text or an invalid queue.
    pub fn remember(&self, key: &TurnKey, text: String, queue: Option<Vec<QueuedText>>) {
        if key != &self.key || !valid(&text, queue.as_deref().unwrap_or_default()) {
            return;
        }
        let Some(follow_up) = self.follow_up.upgrade() else {
            return;
        };
        follow_up.send_modify(|saved| {
            if !Arc::ptr_eq(&saved.writer, &self.writer) {
                return;
            }
            saved.text = text;
            if let Some(queue) = queue {
                saved.queue = queue;
            }
        });
    }
}

impl Subscription {
    /// Claim exclusive editing for this turn. Every call, even on the same
    /// subscription, invalidates previous writers. Dropping the new writer
    /// does not reinstate them. Reading a snapshot never claims the composer.
    #[must_use]
    pub fn follow_up_writer(&self) -> FollowUpWriter {
        let writer = Arc::new(());
        self.follow_up
            .send_modify(|saved| saved.writer = Arc::clone(&writer));
        FollowUpWriter {
            key: TurnKey {
                thread: self.input.thread.clone(),
                id: self.input.id.clone(),
            },
            follow_up: Arc::downgrade(&self.follow_up),
            writer,
        }
    }
}
