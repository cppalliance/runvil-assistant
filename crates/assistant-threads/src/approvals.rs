//! Generic consent belongs to a turn, independently of its subscribers.

use assistant_chat::PermissionRequest;
use assistant_protocol::{ApprovalKey, Decision, TurnEvent};
use tokio::sync::{oneshot, watch};

use super::{Recording, Timeline, publish_event};

#[derive(Default)]
pub(super) struct Reviews {
    pending: Option<Pending>,
}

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
        publish_event(recording, publish, event, None).await?;
        publish.send_modify(|state| state.approval = (!disabled).then_some(key));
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
            TurnEvent::PermissionResolved {
                id: id.to_owned(),
                step: pending.key.step,
                request: pending.key.request,
                approved,
            },
            None,
        )
        .await?;
        publish.send_modify(|state| state.approval = None);
        Ok(pending.respond.send(approved).is_ok())
    }
}
