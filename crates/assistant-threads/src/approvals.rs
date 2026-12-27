//! Permission belongs to the running turn, independent of its subscribers.

use std::collections::HashSet;

use assistant_chat::Operation;
use assistant_protocol::Decision;
use tokio::sync::{oneshot, watch};

use super::{Timeline, events};

#[derive(Default)]
pub(super) struct Reviews {
    pending: Option<Pending>,
    grants: HashSet<Grant>,
}

#[derive(Hash, PartialEq, Eq)]
enum Grant {
    Commands,
    Read { project: String, path: String },
}

struct Pending {
    step: u32,
    grant: Option<Grant>,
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
        // The turn has one fixed project. Every dispatch still opens a fresh
        // read-only VFS grant for this exact path, regardless of line range.
        let grant = match &operation {
            Operation::Shell { .. } => Some(Grant::Commands),
            Operation::Read {
                project: Some(project),
                path,
                ..
            } => Some(Grant::Read {
                project: project.clone(),
                path: path.clone(),
            }),
            _ => None,
        };
        let automatic = grant.as_ref().is_some_and(|g| self.grants.contains(g));
        let event = events::approval_event(id.to_owned(), step, operation, automatic);
        // Make the operation replayable before releasing it to the plugin.
        publish.send_modify(|state| {
            state.approval = (!automatic).then_some(step);
            state.push(event);
        });
        if automatic {
            let _ = respond.send(true);
        } else {
            self.pending = Some(Pending {
                step,
                grant,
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
        let Some(pending) = self.pending.take_if(|p| {
            p.step == step
                && match decision {
                    Decision::Deny | Decision::Once => true,
                    Decision::CommandsThisTurn => matches!(p.grant, Some(Grant::Commands)),
                    Decision::ReadFileThisTurn => matches!(p.grant, Some(Grant::Read { .. })),
                }
        }) else {
            return;
        };
        publish.send_modify(|state| state.approval = None);
        if pending.respond.send(decision != Decision::Deny).is_ok()
            && matches!(
                decision,
                Decision::CommandsThisTurn | Decision::ReadFileThisTurn
            )
            && let Some(grant) = pending.grant
        {
            self.grants.insert(grant);
        }
    }
}
