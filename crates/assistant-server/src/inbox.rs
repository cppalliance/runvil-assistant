//! Window requests independent of the active turn. A slow model list must
//! never delay a stop, an approval decision, or saving a draft.

use axum::extract::ws::{Message, WebSocket};
use tokio::task::JoinSet;

use crate::drafts::Updates;
use crate::protocol::{Command, Event};

pub(super) enum Incoming {
    Command(Command),
    Notify(Event),
}

pub(super) struct Inbox {
    updates: Updates,
    pub(super) catalog: assistant_chat::Catalog,
    listing: JoinSet<(String, Option<assistant_chat::ProviderModels>)>,
    inspection: JoinSet<Event>,
}

impl Inbox {
    pub(super) fn new(updates: Updates) -> Self {
        Self {
            updates,
            catalog: assistant_chat::Catalog::default(),
            listing: JoinSet::new(),
            inspection: JoinSet::new(),
        }
    }

    pub(super) async fn next(&mut self, socket: &mut WebSocket) -> Option<Incoming> {
        loop {
            let frame = tokio::select! {
                Ok(()) = self.updates.failure.changed() => {
                    let unsaved = *self.updates.failure.borrow_and_update();
                    return Some(Incoming::Notify(Event::Storage { unsaved }));
                }
                Some(result) = self.listing.join_next() => {
                    let (id, loaded) = result.ok()?;
                    let models = loaded.map(|list| self.catalog.update(list));
                    return Some(Incoming::Notify(Event::Catalog { id, models }));
                }
                Some(result) = self.inspection.join_next() => return Some(Incoming::Notify(result.ok()?)),
                message = socket.recv() => message?.ok()?,
            };
            let text = match frame {
                Message::Text(text) => text,
                Message::Ping(_) | Message::Pong(_) => continue,
                _ => return None,
            };
            match serde_json::from_str(&text).ok()? {
                Command::Inspect { model } => {
                    if model.len() > 1024 {
                        return None;
                    }
                    self.inspection = JoinSet::new();
                    let settings = self.catalog.settings(model.clone(), None);
                    self.inspection.spawn(async move {
                        let levels = tokio::time::timeout(
                            std::time::Duration::from_secs(3),
                            settings.effort_levels(),
                        )
                        .await
                        .unwrap_or_default();
                        Event::Levels { model, levels }
                    });
                }
                Command::Remember { drafts } => {
                    let updates = &self.updates.snapshots;
                    if text.len() <= 768 * 1024 && updates.borrow().is_some() {
                        updates.send_replace(Some(drafts));
                    }
                }
                Command::Browse { id, provider } => {
                    if id.is_empty() || id.len() > 64 || provider.len() > 256 {
                        return None;
                    }
                    self.listing = JoinSet::new();
                    self.listing.spawn(async move {
                        let models = assistant_chat::list_models(provider).await.ok();
                        (id, models)
                    });
                }
                Command::CancelBrowse => self.listing = JoinSet::new(),
                command => return Some(Incoming::Command(command)),
            }
        }
    }
}
