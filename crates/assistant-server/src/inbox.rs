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
use assistant_protocol::{
    Command, Decision, McpServer, PendingMessages, PreviewContent, ProjectEntry, QueuedText,
    ServerEvent as Event, TurnInput, TurnKey,
};

pub(super) enum SessionCommand {
    EnableApprovals,
    Steer {
        key: TurnKey,
        request: String,
        text: String,
    },
    Stop {
        key: TurnKey,
    },
    Decide {
        key: TurnKey,
        step: u32,
        request: u32,
        decision: Decision,
    },
    RememberFollowUp {
        key: TurnKey,
        text: String,
        queue: Option<Vec<QueuedText>>,
    },
    RenameProject {
        id: String,
        name: String,
    },
    RemoveProject {
        id: String,
    },
    Delete {
        thread: String,
    },
    SetArchive {
        thread: String,
        archived: bool,
    },
    Ask(Box<TurnInput>),
    AskQueued {
        input: Box<TurnInput>,
        remaining: PendingMessages,
    },
}

pub(super) enum Incoming {
    Command(SessionCommand),
    Notify(Box<Event>),
}

pub(super) struct Inbox {
    pub(super) updates: Updates,
    pub(super) catalog: assistant_inference::Catalog,
    jobs: Scheduler<Job, Reply>,
    panel_slots: [bool; MAX_PANEL_REQUESTS],
    plugin_request: Option<String>,
    picking: JoinSet<std::io::Result<std::path::PathBuf>>,
    read_requests: JoinSet<Event>,
    read_closed: bool,
    heads_closed: bool,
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
            read_requests: JoinSet::new(),
            read_closed: false,
            heads_closed: false,
        }
    }

    fn replace(&mut self, key: Job, future: impl Future<Output = Reply> + Send + 'static) {
        self.jobs.cancel(&[key]);
        self.jobs
            .submit(key, Lane::Immediate, future)
            .expect("withdrawn key");
    }

    fn panel(&mut self, slot: usize, future: impl Future<Output = Reply> + Send + 'static) {
        self.panel_slots[slot] = true;
        self.replace(Job::File(slot), future);
    }

    // Cap pending responses as well as the underlying filesystem workers.
    fn panel_project(
        &self,
        project: &str,
    ) -> Result<(usize, assistant_project::Project), &'static str> {
        let slot = self
            .panel_slots
            .iter()
            .position(|used| !used)
            .ok_or("Too many requests. Try again.")?;
        let folder = self
            .updates
            .project(project)
            .ok_or("Project unavailable. Reopen it and try again.")?;
        Ok((slot, folder))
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
        let catalog = self.catalog.clone();
        self.replace(Job::Inspection, async move {
            let levels = tokio::time::timeout(
                std::time::Duration::from_secs(3),
                catalog.effort_levels(model.clone()),
            )
            .await
            .unwrap_or_default();
            Reply::Event(Box::new(Event::Levels { model, levels }))
        });
    }

    fn list_folder(&mut self, id: String, project: &str, path: String) -> Option<Event> {
        let (slot, folder) = match self.panel_project(project) {
            Ok(admitted) => admitted,
            Err(error) => return Some(folder_event(id, Err(error))),
        };
        self.panel(slot, async move {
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
        let (slot, folder) = match self.panel_project(project) {
            Ok(admitted) => admitted,
            Err(error) => return Some(preview_event(id, Err(error))),
        };
        self.panel(slot, async move {
            Reply::Event(Box::new(preview_event(id, folder.preview(&path).await)))
        });
        None
    }

    pub(super) async fn next(&mut self, socket: &mut WebSocket) -> Option<Incoming> {
        loop {
            let frame = tokio::select! {
                changed = self.updates.heads.changed(), if !self.heads_closed => {
                    self.heads_closed = changed.is_err();
                    self.updates.heads.borrow_and_update();
                    return Some(Incoming::Notify(Box::new(Event::ReadStates { snapshot: self.updates.read_snapshot() })));
                }
                changed = self.updates.reads.changed(), if !self.read_closed => {
                    self.read_closed = changed.is_err();
                    self.updates.reads.borrow_and_update();
                    return Some(Incoming::Notify(Box::new(Event::ReadStates { snapshot: self.updates.read_snapshot() })));
                }
                Some(result) = self.read_requests.join_next() => {
                    return Some(Incoming::Notify(Box::new(result.ok()?)));
                }

                Ok(()) = self.updates.failure.changed() => {
                    let unsaved = *self.updates.failure.borrow_and_update();
                    return Some(Incoming::Notify(Box::new(Event::Storage { unsaved })));
                }
                Some(result) = self.picking.join_next() => {
                    let picked = result.ok()?.and_then(|path| self.updates.register(path));
                    return Some(Incoming::Notify(Box::new(Event::ProjectPicked {
                        failed: picked.is_err(), project: picked.ok(),
                    })));
                }
                Some((key, result)) = poll_fn(|cx| self.jobs.poll_next(cx)) => {
                    if let Job::File(slot) = key { self.panel_slots[slot] = false; }
                    if key == Job::Plugin { self.plugin_request = None; }
                    let event = match result.ok()? {
                        Reply::Event(event) => event,
                        Reply::Catalog(id, loaded) => {
                            let models = loaded.map(|list| {
                                self.jobs.cancel(&[Job::Inspection]);
                                self.catalog.update(list)
                            });
                            Box::new(Event::Catalog { id, models })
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

    fn cancel_plugin(&mut self, id: &str) {
        if self
            .plugin_request
            .as_ref()
            .is_some_and(|active| active == id)
        {
            self.jobs.cancel(&[Job::Plugin]);
            self.plugin_request = None;
        }
    }

    fn cancel_files(&mut self) {
        self.jobs
            .cancel(&(0..MAX_PANEL_REQUESTS).map(Job::File).collect::<Vec<_>>());
        self.panel_slots.fill(false);
    }

    fn add_project(&mut self, path: String) -> Option<Event> {
        if self.picking.len() >= 4 {
            return Some(Event::ProjectPicked {
                failed: true,
                project: None,
            });
        }
        self.picking
            .spawn_blocking(move || crate::drafts::directory(std::path::Path::new(&path)));
        None
    }

    fn set_read_state(
        &mut self,
        request: String,
        thread: String,
        expected: assistant_protocol::ReadRevision,
        operation: assistant_protocol::ReadOperation,
    ) -> Result<Option<Incoming>, ()> {
        check(
            uuid::Uuid::parse_str(&request).is_ok()
                && !thread.is_empty()
                && thread.len() <= 64
                && expected.edit.len() <= 128
                && !expected.edit.is_empty()
                && expected
                    .terminal
                    .as_ref()
                    .is_none_or(|id| !id.is_empty() && id.len() <= 64),
        )?;
        if self.read_requests.len() >= 64 {
            return Ok(Some(Incoming::Notify(Box::new(Event::ReadStateResult {
                request,
                thread,
                result: assistant_protocol::ReadStateResult::Unavailable {
                    reason: assistant_protocol::ReadUnavailable::Busy,
                },
            }))));
        }
        let updates = self.updates.clone();
        self.read_requests.spawn(async move {
            let result = updates
                .set_read_state(thread.clone(), expected, operation)
                .await;
            Event::ReadStateResult {
                request,
                thread,
                result,
            }
        });
        Ok(None)
    }

    // Invalid commands close the socket; handled requests keep receiving independently.
    fn dispatch(&mut self, command: Command, bytes: usize) -> Result<Option<Incoming>, ()> {
        let forwarded = match command {
            Command::SetReadState {
                request,
                thread,
                expected,
                operation,
            } => {
                return self.set_read_state(request, thread, expected, operation);
            }

            Command::InspectPlugin { id, name } => {
                check(uuid::Uuid::parse_str(&id).is_ok() && !name.is_empty() && name.len() <= 256)?;
                self.inspect_plugin(id, name);
                return Ok(None);
            }
            Command::CancelPluginInspection { id } => {
                check(uuid::Uuid::parse_str(&id).is_ok())?;
                self.cancel_plugin(&id);
                return Ok(None);
            }
            Command::ListMcpServers { id } => {
                check(!id.is_empty() && id.len() <= 64)?;
                self.list_servers(id);
                return Ok(None);
            }
            Command::FindFiles { id, project, query } => {
                check(
                    !id.is_empty() && id.len() <= 64 && project.len() <= 128 && query.len() <= 1024,
                )?;
                self.find_files(id, &project, query);
                return Ok(None);
            }
            Command::CancelFindFiles => {
                self.jobs.cancel(&[Job::Search]);
                return Ok(None);
            }
            Command::ListFolder { id, project, path } => {
                check(!id.is_empty() && id.len() <= 64 && project.len() <= 128)?;
                return Ok(self
                    .list_folder(id, &project, path)
                    .map(|reply| Incoming::Notify(Box::new(reply))));
            }
            Command::PreviewFile { id, project, path } => {
                check(!id.is_empty() && id.len() <= 64 && project.len() <= 128)?;
                return Ok(self
                    .preview_file(id, &project, path)
                    .map(|reply| Incoming::Notify(Box::new(reply))));
            }
            Command::CancelFiles => {
                self.cancel_files();
                return Ok(None);
            }
            Command::Inspect { model } => {
                check(model.len() <= 1024)?;
                self.inspect(model);
                return Ok(None);
            }
            Command::AddProject { path } => {
                check(path.len() <= 4096)?;
                return Ok(self
                    .add_project(path)
                    .map(|reply| Incoming::Notify(Box::new(reply))));
            }
            Command::Remember { drafts } => {
                if bytes <= 768 * 1024 {
                    self.updates.remember(drafts);
                }
                return Ok(None);
            }
            Command::Browse { id, provider } => {
                check(!id.is_empty() && id.len() <= 64 && provider.len() <= 256)?;
                self.browse(id, provider);
                return Ok(None);
            }
            Command::CancelBrowse => {
                self.jobs.cancel(&[Job::Listing]);
                return Ok(None);
            }
            command => session_command(command)?,
        };
        Ok(Some(Incoming::Command(forwarded)))
    }
}

fn session_command(command: Command) -> Result<SessionCommand, ()> {
    Ok(match command {
        Command::Steer { key, request, text } => SessionCommand::Steer { key, request, text },
        Command::EnableApprovals => SessionCommand::EnableApprovals,
        Command::Stop { key } => SessionCommand::Stop { key },
        Command::Decide {
            key,
            step,
            request,
            decision,
        } => SessionCommand::Decide {
            key,
            step,
            request,
            decision,
        },
        Command::RememberFollowUp { key, text, queue } => {
            SessionCommand::RememberFollowUp { key, text, queue }
        }
        Command::RenameProject { id, name } => SessionCommand::RenameProject { id, name },
        Command::RemoveProject { id } => SessionCommand::RemoveProject { id },
        Command::Delete { thread } => SessionCommand::Delete { thread },
        Command::SetArchive { thread, archived } => {
            check(thread.len() == 36 && uuid::Uuid::parse_str(&thread).is_ok())?;
            SessionCommand::SetArchive { thread, archived }
        }
        Command::Ask(input) => SessionCommand::Ask(Box::new(input)),
        Command::AskQueued { input, remaining } => SessionCommand::AskQueued {
            input: Box::new(input),
            remaining,
        },
        _ => return Err(()),
    })
}

fn check(valid: bool) -> Result<(), ()> {
    valid.then_some(()).ok_or(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    };

    fn inbox() -> (Inbox, tokio::task::JoinHandle<std::io::Result<()>>) {
        let (updates, writer) = crate::drafts::Profile::memory().start();
        (
            Inbox::new(updates, assistant_inference::Catalog::default()),
            writer,
        )
    }

    fn reply() -> Reply {
        Reply::Event(Box::new(Event::Storage { unsaved: false }))
    }

    #[tokio::test]
    async fn replacement_and_cancel_discard_stale_results() {
        let (mut inbox, writer) = inbox();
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
        drop(inbox);
        writer.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn panel_limit_and_group_cancellation_preserve_other_jobs() {
        let (mut inbox, writer) = inbox();
        let dir = tempfile::tempdir().unwrap();
        let project = inbox
            .updates
            .register(dir.path().canonicalize().unwrap())
            .unwrap();
        let polled = Arc::new(AtomicBool::new(false));
        for expected_slot in 0..MAX_PANEL_REQUESTS {
            let (slot, _) = inbox.panel_project(&project.id).unwrap();
            assert_eq!(slot, expected_slot);
            let polled = Arc::clone(&polled);
            inbox.panel(slot, async move {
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
        assert!(matches!(
            inbox.panel_project("missing"),
            Err("Project unavailable. Reopen it and try again.")
        ));
        let (key, result) = poll_fn(|cx| inbox.jobs.poll_next(cx)).await.unwrap();
        assert!(key == Job::Search && result.is_ok());
        assert!(inbox.jobs.is_empty());
        let (slot, _) = inbox.panel_project(&project.id).unwrap();
        assert_eq!(slot, 0);
        inbox.panel(slot, async { reply() });
        assert_eq!(inbox.jobs.len(), 1);
        drop(inbox);
        writer.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn panic_is_reported_and_dropping_inbox_releases_pending_work() {
        let (mut inbox, writer) = inbox();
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
        writer.await.unwrap().unwrap();
    }
}
