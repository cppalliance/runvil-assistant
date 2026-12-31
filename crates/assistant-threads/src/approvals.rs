//! Generic consent belongs to a turn, independently of its subscribers.

use assistant_protocol::{ApprovalKey, Decision, TurnEvent};
use runvil_host::plugin::PermissionRequest;
use tokio::sync::{oneshot, watch};

use super::{Recording, Timeline, publish_event};

#[derive(Default)]
pub(super) struct Reviews {
    pending: Option<Pending>,
    turn_allowed: bool,
}

pub(super) const SCOPE_STORAGE: &str = "Could not save approval for the rest of this turn. The original approved operation may already have run. Review its activity before retrying.";

struct Pending {
    key: ApprovalKey,
    respond: oneshot::Sender<bool>,
}

impl Reviews {
    pub(super) async fn request(
        &mut self,
        id: &str,
        key: ApprovalKey,
        request: (PermissionRequest, oneshot::Sender<bool>),
        publish: &watch::Sender<Timeline>,
        disabled: bool,
        recording: &mut Recording,
    ) -> Result<(), &'static str> {
        let (permission, respond) = request;
        let disabled = disabled || self.turn_allowed;
        self.resolve(id, false, publish, recording).await?;
        let event = TurnEvent::Permission {
            id: id.to_owned(),
            step: key.step,
            request: key.request,
            action: permission.action,
            target: permission.target,
            details: permission.details,
            automatic: disabled,
        };
        publish_event(recording, publish, None, event).await?;
        self.pending = Some(Pending { key, respond });
        if disabled {
            self.resolve(id, true, publish, recording).await?;
        }
        Ok(())
    }

    pub(super) async fn decide(
        &mut self,
        id: &str,
        key: ApprovalKey,
        decision: Decision,
        publish: &watch::Sender<Timeline>,
        mode: &watch::Sender<bool>,
        recording: &mut Recording,
    ) -> Result<(), &'static str> {
        if !self
            .pending
            .as_ref()
            .is_some_and(|pending| pending.key == key)
        {
            return Ok(());
        }
        let delivered = self
            .resolve(id, decision != Decision::Deny, publish, recording)
            .await?;
        if delivered && decision == Decision::Turn {
            self.allow_turn(id, key, publish, recording).await?;
        }
        if delivered && decision == Decision::DisableApprovals {
            // Temporary process-local policy. Never persist this mode or restore grants from recorded decisions.
            mode.send_if_modified(|disabled| {
                let changed = !*disabled;
                *disabled = true;
                changed
            });
        }
        Ok(())
    }

    // The original approval must already be recorded and delivered. Publish
    // confirmation only after this second barrier, before any later review.
    async fn allow_turn(
        &mut self,
        id: &str,
        key: ApprovalKey,
        publish: &watch::Sender<Timeline>,
        recording: &mut Recording,
    ) -> Result<(), &'static str> {
        publish_event(
            recording,
            publish,
            None,
            TurnEvent::ApprovalsForTurn {
                id: id.to_owned(),
                step: key.step,
                request: key.request,
            },
        )
        .await
        .map_err(|_| SCOPE_STORAGE)?;
        self.turn_allowed = true;
        Ok(())
    }

    pub(super) async fn closed(&mut self) {
        match self.pending.as_mut() {
            Some(pending) => pending.respond.closed().await,
            None => std::future::pending().await,
        }
    }

    pub(super) async fn resolve(
        &mut self,
        id: &str,
        approved: bool,
        publish: &watch::Sender<Timeline>,
        recording: &mut Recording,
    ) -> Result<bool, &'static str> {
        let Some(pending) = self.pending.take() else {
            return Ok(false);
        };
        let approved = approved && !pending.respond.is_closed();
        publish_event(
            recording,
            publish,
            None,
            TurnEvent::PermissionResolved {
                id: id.to_owned(),
                step: pending.key.step,
                request: pending.key.request,
                approved,
            },
        )
        .await?;
        Ok(pending.respond.send(approved).is_ok())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use assistant_journal::Journal;
    use assistant_protocol::TurnInput;

    #[tokio::test]
    async fn turn_scope_ignores_an_abandoned_review() {
        let journal = Journal::memory();
        let mut recording = journal
            .admit(&TurnInput {
                thread: "chat".into(),
                id: "turn".into(),
                ..TurnInput::default()
            })
            .await
            .unwrap();
        let (publish, feed) = watch::channel(Timeline::default());
        let mode = watch::Sender::new(false);
        let mut reviews = Reviews::default();
        let key = ApprovalKey {
            step: 1,
            request: 1,
        };
        let (send, receive) = oneshot::channel();
        reviews
            .request(
                "turn",
                key,
                (PermissionRequest::new("write", "fixture"), send),
                &publish,
                false,
                &mut recording,
            )
            .await
            .unwrap();
        drop(receive);
        reviews
            .decide("turn", key, Decision::Turn, &publish, &mode, &mut recording)
            .await
            .unwrap();
        assert!(!reviews.turn_allowed);
        assert!(!feed.borrow().status("turn").approvals_for_turn);
        assert!(!*mode.borrow());
        let saved = journal.turns().await.unwrap().remove(0);
        assert!(matches!(
            journal.events(&saved).await.unwrap().events.as_slice(),
            [
                TurnEvent::Permission { .. },
                TurnEvent::PermissionResolved {
                    approved: false,
                    ..
                }
            ]
        ));
        drop(recording);
        journal.close().await.unwrap();
    }

    #[tokio::test]
    async fn turn_scope_marker_failure_keeps_delivered_approval_but_never_enables_scope() {
        let journal = std::sync::Arc::new(Journal::memory());
        let mut recording = journal
            .admit(&TurnInput {
                thread: "chat".into(),
                id: "turn".into(),
                ..TurnInput::default()
            })
            .await
            .unwrap();
        let (publish, feed) = watch::channel(Timeline::default());
        let mut reviews = Reviews::default();
        let key = ApprovalKey {
            step: 1,
            request: 1,
        };
        let (send, receive) = oneshot::channel();
        reviews
            .request(
                "turn",
                key,
                (PermissionRequest::new("write", "fixture"), send),
                &publish,
                false,
                &mut recording,
            )
            .await
            .unwrap();
        assert!(
            reviews
                .resolve("turn", true, &publish, &mut recording)
                .await
                .unwrap()
        );
        assert!(receive.await.unwrap());
        let mut cursor = crate::timeline::Cursor::open(
            &feed,
            0,
            std::sync::Arc::downgrade(&journal),
            recording.replay(),
        )
        .unwrap();
        assert!(matches!(
            &*cursor.next("turn").await.unwrap(),
            TurnEvent::Permission { .. }
        ));
        assert!(matches!(
            &*cursor.next("turn").await.unwrap(),
            TurnEvent::PermissionResolved { approved: true, .. }
        ));
        // Seal the real recording at the boundary after delivery, as in the
        // existing failed-approval fixture. The next append must fail closed.
        recording
            .event(&TurnEvent::Stopped { id: "turn".into() })
            .await
            .unwrap();
        let error = reviews
            .allow_turn("turn", key, &publish, &mut recording)
            .await
            .unwrap_err();
        assert_eq!(error, SCOPE_STORAGE);
        assert!(!reviews.turn_allowed);
        assert!(!feed.borrow().status("turn").approvals_for_turn);
        let (_progress, rx) = tokio::sync::mpsc::channel(1);
        let (_control, commands) = tokio::sync::mpsc::channel(1);
        let (steering, _instructions) = tokio::sync::mpsc::channel(1);
        let mode = watch::Sender::new(false);
        crate::run_turn(
            "turn".into(),
            tokio::time::Instant::now(),
            async { Err(error) },
            rx,
            commands,
            steering,
            crate::TurnState {
                terminal: crate::terminal::Heads::default().publisher("chat"),
                publish,
                approvals_disabled: mode.clone(),
                recording,
            },
        )
        .await;
        assert!(
            matches!(&*cursor.next("turn").await.unwrap(), TurnEvent::Failed { message, .. } if message == SCOPE_STORAGE)
        );
        assert!(!cursor.status("turn").approvals_for_turn);
        assert!(!*mode.borrow());
        let saved = journal.turns().await.unwrap().remove(0);
        let history = journal.events(&saved).await.unwrap();
        assert!(matches!(
            history.events.as_slice(),
            [
                TurnEvent::Permission { .. },
                TurnEvent::PermissionResolved { approved: true, .. },
                TurnEvent::Stopped { .. }
            ]
        ));
        std::sync::Arc::try_unwrap(journal)
            .ok()
            .unwrap()
            .close()
            .await
            .unwrap();
    }
}
