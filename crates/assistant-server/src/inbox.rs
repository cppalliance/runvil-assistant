//! Window requests independent of the active turn. A slow model list must
//! never delay a stop, an approval decision, or saving a draft.

use axum::extract::ws::{Message, WebSocket};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use runvil_scheduler::{Lane, Scheduler};
use std::{
    future::{Future, poll_fn},
    num::NonZeroUsize,
};
use tokio::task::JoinSet;

use crate::drafts::Updates;
use assistant_protocol::{Command, McpServer, PreviewContent, ProjectEntry, ServerEvent as Event};

pub(super) enum Incoming {
    Command(Command),
    Notify(Event),
}

pub(super) struct Inbox {
    pub(super) updates: Updates,
    pub(super) catalog: assistant_inference::Catalog,
    jobs: Scheduler<Job, Reply>,
    panel_slots: [bool; MAX_PANEL_REQUESTS],
    plugin_request: Option<String>,
    picking: JoinSet<std::io::Result<Option<std::path::PathBuf>>>,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Job {
    Listing,
    Inspection,
    Plugin,
    Servers,
    Search,
    File(usize),
}
enum Reply {
    Catalog(String, Option<assistant_inference::ProviderModels>),
    Event(Box<Event>),
}

const MAX_PANEL_REQUESTS: usize = 8;

fn folder_event(id: String, result: Result<Vec<ProjectEntry>, &'static str>) -> Event {
    Event::Folder {
        id,
        error: result.as_ref().err().map(ToString::to_string),
        entries: result.ok(),
    }
}

fn preview_event(id: String, result: Result<assistant_project::Preview, &'static str>) -> Event {
    Event::FilePreview {
        id,
        error: result.as_ref().err().map(ToString::to_string),
        content: result.ok().map(|preview| match preview {
            assistant_project::Preview::Text(text) => PreviewContent::Text { text },
            assistant_project::Preview::Image { mime, bytes } => PreviewContent::Image {
                data: format!("data:{mime};base64,{}", STANDARD.encode(bytes)),
            },
        }),
    }
}

fn plugin_event(
    id: String,
    name: String,
    details: Result<assistant_plugins::PluginDetails, assistant_plugins::PluginDetailsError>,
) -> Event {
    use assistant_protocol::{PluginDetailsError as Error, PluginDetailsResult as Result};
    let result = match details {
        Ok(plugin) => Result::Ready {
            plugin: assistant_protocol::PluginDetails {
                name: plugin.name,
                version: plugin.version,
                packs: plugin
                    .packs
                    .into_iter()
                    .map(|pack| assistant_protocol::PluginPackSummary {
                        name: pack.name,
                        description: pack.description,
                        tools: pack
                            .tools
                            .into_iter()
                            .map(|tool| assistant_protocol::PluginToolSummary {
                                name: tool.name,
                                title: tool.title,
                                description: tool.description,
                            })
                            .collect(),
                    })
                    .collect(),
            },
        },
        Err(error) => Result::Failed {
            error: match error {
                assistant_plugins::PluginDetailsError::NotFound => Error::NotFound,
                assistant_plugins::PluginDetailsError::Unavailable => Error::Unavailable,
                assistant_plugins::PluginDetailsError::TooLarge => Error::TooLarge,
            },
        },
    };
    Event::PluginDetails { id, name, result }
}

impl Inbox {
    pub(super) fn new(updates: Updates, catalog: assistant_inference::Catalog) -> Self {
        Self {
            updates,
            catalog,
            jobs: Scheduler::new(NonZeroUsize::MIN),
            panel_slots: [false; MAX_PANEL_REQUESTS],
            plugin_request: None,
            picking: JoinSet::new(),
        }
    }

    fn replace(&mut self, key: Job, future: impl Future<Output = Reply> + Send + 'static) {
        self.jobs.cancel(&[key]);
        self.jobs
            .submit(key, Lane::Immediate, future)
            .expect("withdrawn key");
    }

    fn panel(&mut self, future: impl Future<Output = Reply> + Send + 'static) {
        let slot = self
            .panel_slots
            .iter()
            .position(|used| !used)
            .expect("panel admission checked");
        self.panel_slots[slot] = true;
        self.replace(Job::File(slot), future);
    }

    // Cap pending responses as well as the underlying filesystem workers.
    fn panel_project(&self, project: &str) -> Result<assistant_project::Project, &'static str> {
        if self.panel_slots.iter().all(|used| *used) {
            return Err("Too many requests. Try again.");
        }
        self.updates
            .project(project)
            .ok_or("Project unavailable. Reopen it and try again.")
    }

    fn find_files(&mut self, id: String, project: &str, query: String) {
        let folder = self.updates.project(project);
        self.replace(Job::Search, async move {
            let paths = match folder {
                Some(folder) => assistant_plugins::mention_files(&folder, &query).await.ok(),
                None => None,
            };
            Reply::Event(Box::new(Event::FileMatches { id, paths }))
        });
    }

    fn browse(&mut self, id: String, provider: String) {
        let catalog = self.catalog.clone();
        self.replace(Job::Listing, async move {
            let models = catalog.list_models(provider).await.ok();
            Reply::Catalog(id, models)
        });
    }

    fn inspect_plugin(&mut self, id: String, name: String) {
        self.plugin_request = Some(id.clone());
        self.replace(Job::Plugin, async move {
            let details = assistant_plugins::inspect_plugin(name.clone()).await;
            Reply::Event(Box::new(plugin_event(id, name, details)))
        });
    }

    fn list_servers(&mut self, id: String) {
        self.replace(Job::Servers, async move {
            let servers = assistant_plugins::mcp_servers().await.ok().map(|entries| {
                entries
                    .into_iter()
                    .map(|server| McpServer {
                        name: server.name,
                        configuration_error: server.configuration_error,
                    })
                    .collect()
            });
            Reply::Event(Box::new(Event::McpServers { id, servers }))
        });
    }

    fn inspect(&mut self, model: String) {
        let settings = self.catalog.settings(model.clone(), None);
        self.replace(Job::Inspection, async move {
            let levels =
                tokio::time::timeout(std::time::Duration::from_secs(3), settings.effort_levels())
                    .await
                    .unwrap_or_default();
            Reply::Event(Box::new(Event::Levels { model, levels }))
        });
    }

    fn list_folder(&mut self, id: String, project: &str, path: String) -> Option<Event> {
        let folder = match self.panel_project(project) {
            Ok(folder) => folder,
            Err(error) => return Some(folder_event(id, Err(error))),
        };
        self.panel(async move {
            let entries = folder.list_folder(&path).await.map(|entries| {
                entries
                    .into_iter()
                    .map(|entry| ProjectEntry {
                        name: entry.name,
                        directory: entry.directory,
                    })
                    .collect()
            });
            Reply::Event(Box::new(folder_event(id, entries)))
        });
        None
    }

    fn preview_file(&mut self, id: String, project: &str, path: String) -> Option<Event> {
        let folder = match self.panel_project(project) {
            Ok(folder) => folder,
            Err(error) => return Some(preview_event(id, Err(error))),
        };
        self.panel(async move {
            Reply::Event(Box::new(preview_event(id, folder.preview(&path).await)))
        });
        None
    }

    pub(super) async fn next(&mut self, socket: &mut WebSocket) -> Option<Incoming> {
        loop {
            let frame = tokio::select! {
                Ok(()) = self.updates.failure.changed() => {
                    let unsaved = *self.updates.failure.borrow_and_update();
                    return Some(Incoming::Notify(Event::Storage { unsaved }));
                }
                Some(result) = self.picking.join_next() => {
                    let picked = result.ok()?.and_then(|path| {
                        path.map(|path| self.updates.register(path)).transpose()
                    });
                    return Some(Incoming::Notify(Event::ProjectPicked {
                        failed: picked.is_err(), project: picked.unwrap_or_default(),
                    }));
                }
                Some((key, result)) = poll_fn(|cx| self.jobs.poll_next(cx)) => {
                    if let Job::File(slot) = key { self.panel_slots[slot] = false; }
                    if key == Job::Plugin { self.plugin_request = None; }
                    let event = match result.ok()? {
                        Reply::Event(event) => *event,
                        Reply::Catalog(id, loaded) => {
                            let models = loaded.map(|list| {
                                self.jobs.cancel(&[Job::Inspection]);
                                self.catalog.update(list)
                            });
                            Event::Catalog { id, models }
                        }
                    };
                    return Some(Incoming::Notify(event));
                }
                message = socket.recv() => message?.ok()?,
            };
            let text = match frame {
                Message::Text(text) => text,
                Message::Ping(_) | Message::Pong(_) => continue,
                _ => return None,
            };
            if let Some(incoming) = self
                .dispatch(serde_json::from_str(&text).ok()?, text.len())
                .ok()?
            {
                return Some(incoming);
            }
        }
    }

    // Invalid commands close the socket; handled requests keep receiving independently.
    fn dispatch(&mut self, command: Command, bytes: usize) -> Result<Option<Incoming>, ()> {
        match command {
            Command::InspectPlugin { id, name } => {
                if uuid::Uuid::parse_str(&id).is_err() || name.is_empty() || name.len() > 256 {
                    return Err(());
                }
                self.inspect_plugin(id, name);
            }
            Command::CancelPluginInspection { id } => {
                if uuid::Uuid::parse_str(&id).is_err() {
                    return Err(());
                }
                if self.plugin_request.as_ref() == Some(&id) {
                    self.jobs.cancel(&[Job::Plugin]);
                    self.plugin_request = None;
                }
            }
            Command::ListMcpServers { id } => {
                if id.is_empty() || id.len() > 64 {
                    return Err(());
                }
                self.list_servers(id);
            }
            Command::FindFiles { id, project, query } => {
                if id.is_empty() || id.len() > 64 || project.len() > 128 || query.len() > 1024 {
                    return Err(());
                }
                self.find_files(id, &project, query);
            }
            Command::CancelFindFiles => {
                self.jobs.cancel(&[Job::Search]);
            }
            Command::ListFolder { id, project, path } => {
                if id.is_empty() || id.len() > 64 || project.len() > 128 {
                    return Err(());
                }
                if let Some(reply) = self.list_folder(id, &project, path) {
                    return Ok(Some(Incoming::Notify(reply)));
                }
            }
            Command::PreviewFile { id, project, path } => {
                if id.is_empty() || id.len() > 64 || project.len() > 128 {
                    return Err(());
                }
                if let Some(reply) = self.preview_file(id, &project, path) {
                    return Ok(Some(Incoming::Notify(reply)));
                }
            }
            Command::CancelFiles => {
                self.jobs
                    .cancel(&(0..MAX_PANEL_REQUESTS).map(Job::File).collect::<Vec<_>>());
                self.panel_slots.fill(false);
            }
            Command::Inspect { model } => {
                if model.len() > 1024 {
                    return Err(());
                }
                self.inspect(model);
            }
            Command::AddProject => {
                if self.picking.is_empty() {
                    let pick = self.updates.pick.clone();
                    self.picking.spawn_blocking(move || {
                        pick().as_deref().map(crate::drafts::directory).transpose()
                    });
                }
            }
            Command::Remember { drafts } => {
                if bytes <= 768 * 1024 {
                    self.updates.remember(drafts);
                }
            }
            Command::Browse { id, provider } => {
                if id.is_empty() || id.len() > 64 || provider.len() > 256 {
                    return Err(());
                }
                self.browse(id, provider);
            }
            Command::CancelBrowse => {
                self.jobs.cancel(&[Job::Listing]);
            }
            command => return Ok(Some(Incoming::Command(command))),
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    };

    async fn inbox() -> Inbox {
        let (updates, writer) = crate::drafts::start(crate::drafts::Storage::Memory).await;
        writer.await.unwrap().unwrap();
        Inbox::new(updates, assistant_inference::Catalog::default())
    }

    fn reply() -> Reply {
        Reply::Event(Box::new(Event::Storage { unsaved: false }))
    }

    #[tokio::test]
    async fn replacement_and_cancel_discard_stale_results() {
        let mut inbox = inbox().await;
        let stale = Arc::new(AtomicBool::new(false));
        let polled = Arc::clone(&stale);
        inbox.replace(Job::Listing, async move {
            polled.store(true, Ordering::SeqCst);
            reply()
        });
        inbox.replace(Job::Listing, async { reply() });
        let (key, result) = poll_fn(|cx| inbox.jobs.poll_next(cx)).await.unwrap();
        assert!(key == Job::Listing && result.is_ok());
        assert!(!stale.load(Ordering::SeqCst));
        inbox.replace(Job::Listing, async { reply() });
        inbox.dispatch(Command::CancelBrowse, 0).unwrap();
        assert!(poll_fn(|cx| inbox.jobs.poll_next(cx)).await.is_none());
    }

    #[tokio::test]
    async fn panel_limit_and_group_cancellation_preserve_other_jobs() {
        let mut inbox = inbox().await;
        let polled = Arc::new(AtomicBool::new(false));
        for _ in 0..MAX_PANEL_REQUESTS {
            let polled = Arc::clone(&polled);
            inbox.panel(async move {
                polled.store(true, Ordering::SeqCst);
                reply()
            });
        }
        assert!(matches!(
            inbox.panel_project("missing"),
            Err("Too many requests. Try again.")
        ));
        inbox.replace(Job::Search, async { reply() });
        inbox.dispatch(Command::CancelFiles, 0).unwrap();
        assert!(!polled.load(Ordering::SeqCst));
        assert!(inbox.panel_slots.iter().all(|used| !used));
        let (key, result) = poll_fn(|cx| inbox.jobs.poll_next(cx)).await.unwrap();
        assert!(key == Job::Search && result.is_ok());
        assert!(inbox.jobs.is_empty());
        inbox.panel(async { reply() });
        assert_eq!(inbox.jobs.len(), 1);
    }

    #[tokio::test]
    async fn panic_is_reported_and_dropping_inbox_releases_pending_work() {
        let mut inbox = inbox().await;
        inbox.replace(Job::Inspection, async { panic!("fixture") });
        let (_, result) = poll_fn(|cx| inbox.jobs.poll_next(cx)).await.unwrap();
        assert!(result.is_err());
        let held = Arc::new(());
        let pending = Arc::clone(&held);
        inbox.replace(Job::Search, async move {
            let result = std::future::pending::<Reply>().await;
            drop(pending);
            result
        });
        assert_eq!(Arc::strong_count(&held), 2);
        drop(inbox);
        assert_eq!(Arc::strong_count(&held), 1);
    }
}
