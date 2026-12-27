//! Permission belongs to the running turn, independent of its subscribers.

use assistant_chat::Operation;
use assistant_protocol::Decision;
use tokio::sync::{oneshot, watch};

use super::{Timeline, events};

#[derive(Default)]
pub(super) struct Reviews {
    pending: Option<Pending>,
    commands: bool,
}

struct Pending {
    step: u32,
    shell: bool,
    respond: oneshot::Sender<bool>,
}

impl Reviews {
    pub(super) fn request(
        &mut self,
        id: &str,
        step: u32,
        operation: Operation,
        respond: oneshot::Sender<bool>,
        publish: &watch::Sender<Timeline>,
    ) {
        let shell = matches!(operation, Operation::Shell { .. });
        let automatic = shell && self.commands;
        let event = events::approval_event(id.to_owned(), step, operation, automatic);
        // Make the command replayable before releasing it to the plugin.
        publish.send_modify(|state| {
            state.approval = (!automatic).then_some(step);
            state.push(event);
        });
        if automatic {
            let _ = respond.send(true);
        } else {
            self.pending = Some(Pending {
                step,
                shell,
                respond,
            });
        }
    }

    pub(super) fn decide(
        &mut self,
        step: u32,
        decision: Decision,
        publish: &watch::Sender<Timeline>,
    ) {
        let (allow, grant) = match decision {
            Decision::Deny => (false, false),
            Decision::Once => (true, false),
            Decision::CommandsThisTurn => (true, true),
        };
        let Some(pending) = self
            .pending
            .take_if(|p| p.step == step && (!grant || p.shell))
        else {
            return;
        };
        publish.send_modify(|state| state.approval = None);
        if pending.respond.send(allow).is_ok() && grant {
            self.commands = true;
        }
    }
}
