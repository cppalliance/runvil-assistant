//! Generic consent belongs to a turn, independently of its subscribers.

use assistant_chat::PermissionRequest;
use assistant_protocol::{ApprovalKey, Decision, TurnEvent};
use tokio::sync::{oneshot, watch};

use super::Timeline;

#[derive(Default)]
pub(super) struct Reviews {
    pending: Option<Pending>,
}

struct Pending {
    key: ApprovalKey,
    respond: oneshot::Sender<bool>,
}

impl Reviews {
    pub(super) fn request(
        &mut self,
        id: &str,
        key: ApprovalKey,
        permission: PermissionRequest,
        respond: oneshot::Sender<bool>,
        publish: &watch::Sender<Timeline>,
        disabled: bool,
    ) {
        self.resolve(id, false, publish);
        publish.send_modify(|state| {
            state.approval = (!disabled).then_some(key);
            state.push(TurnEvent::Permission {
                id: id.to_owned(),
                step: key.step,
                request: key.request,
                action: permission.action,
                target: permission.target,
                details: permission.details,
                automatic: disabled,
            });
        });
        self.pending = Some(Pending { key, respond });
        if disabled {
            self.resolve(id, true, publish);
        }
    }

    pub(super) fn decide(
        &mut self,
        id: &str,
        key: ApprovalKey,
        decision: Decision,
        publish: &watch::Sender<Timeline>,
        mode: &watch::Sender<bool>,
    ) {
        if !self
            .pending
            .as_ref()
            .is_some_and(|pending| pending.key == key)
        {
            return;
        }
        let delivered = self.resolve(id, decision != Decision::Deny, publish);
        if delivered && decision == Decision::DisableApprovals {
            // Temporary process-local policy. Never serialize permission choices.
            mode.send_if_modified(|disabled| {
                let changed = !*disabled;
                *disabled = true;
                changed
            });
        }
    }

    pub(super) async fn closed(&mut self) {
        match self.pending.as_mut() {
            Some(pending) => pending.respond.closed().await,
            None => std::future::pending().await,
        }
    }

    pub(super) fn resolve(
        &mut self,
        id: &str,
        approved: bool,
        publish: &watch::Sender<Timeline>,
    ) -> bool {
        let Some(pending) = self.pending.take() else {
            return false;
        };
        let delivered = pending.respond.send(approved).is_ok();
        publish.send_modify(|state| {
            state.approval = None;
            state.push(TurnEvent::PermissionResolved {
                id: id.to_owned(),
                step: pending.key.step,
                request: pending.key.request,
                approved: approved && delivered,
            });
        });
        delivered
    }
}
