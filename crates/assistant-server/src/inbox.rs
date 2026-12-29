//! Window requests independent of the active turn. A slow model list must
//! never delay a stop, an approval decision, or saving a draft.

use axum::extract::ws::{Message, WebSocket};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use tokio::task::JoinSet;

use crate::drafts::Updates;
use assistant_protocol::{Command, McpServer, PreviewContent, ProjectEntry, ServerEvent as Event};

pub(super) enum Incoming {
    Command(Command),
    Notify(Event),
}

pub(super) struct Inbox {
    pub(super) updates: Updates,
    pub(super) catalog: assistant_chat::Catalog,
    listing: JoinSet<(String, Option<assistant_chat::ProviderModels>)>,
    inspection: JoinSet<Event>,
    plugin_details: JoinSet<Event>,
    plugin_request: Option<String>,
    servers: JoinSet<Event>,
    file_search: JoinSet<Event>,
    files: JoinSet<Event>,
    picking: JoinSet<std::io::Result<Option<std::path::PathBuf>>>,
}

const MAX_PANEL_REQUESTS: usize = 8;

fn folder_event(id: String, result: Result<Vec<ProjectEntry>, &'static str>) -> Event {
    Event::Folder {
        id,
        error: result.as_ref().err().map(ToString::to_string),
        entries: result.ok(),
    }
}

fn preview_event(id: String, result: Result<assistant_chat::Preview, &'static str>) -> Event {
    Event::FilePreview {
        id,
        error: result.as_ref().err().map(ToString::to_string),
        content: result.ok().map(|preview| match preview {
            assistant_chat::Preview::Text(text) => PreviewContent::Text { text },
            assistant_chat::Preview::Image { mime, bytes } => PreviewContent::Image {
                data: format!("data:{mime};base64,{}", STANDARD.encode(bytes)),
            },
        }),
    }
}

fn plugin_event(
    id: String,
    name: String,
    details: Result<assistant_chat::PluginDetails, assistant_chat::PluginDetailsError>,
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
                assistant_chat::PluginDetailsError::NotFound => Error::NotFound,
                assistant_chat::PluginDetailsError::Unavailable => Error::Unavailable,
                assistant_chat::PluginDetailsError::TooLarge => Error::TooLarge,
            },
        },
    };
    Event::PluginDetails { id, name, result }
}

impl Inbox {
    pub(super) fn new(updates: Updates, catalog: assistant_chat::Catalog) -> Self {
        Self {
            updates,
            catalog,
            listing: JoinSet::new(),
            inspection: JoinSet::new(),
            plugin_details: JoinSet::new(),
            plugin_request: None,
            servers: JoinSet::new(),
            file_search: JoinSet::new(),
            files: JoinSet::new(),
            picking: JoinSet::new(),
        }
    }

    // Cap pending responses as well as the underlying filesystem workers.
    fn panel_project(&self, project: &str) -> Result<assistant_chat::Project, &'static str> {
        if self.files.len() >= MAX_PANEL_REQUESTS {
            return Err("Too many requests. Try again.");
        }
        self.updates
            .project(project)
            .ok_or("Project unavailable. Reopen it and try again.")
    }

    fn find_files(&mut self, id: String, project: &str, query: String) {
        self.file_search = JoinSet::new();
        let folder = self.updates.project(project);
        self.file_search.spawn(async move {
            let paths = match folder {
                Some(folder) => folder.mention_files(&query).await.ok(),
                None => None,
            };
            Event::FileMatches { id, paths }
        });
    }

    fn browse(&mut self, id: String, provider: String) {
        self.listing = JoinSet::new();
        let catalog = self.catalog.clone();
        self.listing.spawn(async move {
            let models = catalog.list_models(provider).await.ok();
            (id, models)
        });
    }

    fn inspect_plugin(&mut self, id: String, name: String) {
        self.plugin_details = JoinSet::new();
        self.plugin_request = Some(id.clone());
        self.plugin_details.spawn(async move {
            let details = assistant_chat::inspect_plugin(name.clone()).await;
            plugin_event(id, name, details)
        });
    }

    fn list_servers(&mut self, id: String) {
        self.servers = JoinSet::new();
        self.servers.spawn(async move {
            let servers = assistant_chat::mcp_servers().await.ok().map(|entries| {
                entries
                    .into_iter()
                    .map(|server| McpServer {
                        name: server.name,
                        configuration_error: server.configuration_error,
                    })
                    .collect()
            });
            Event::McpServers { id, servers }
        });
    }

    fn inspect(&mut self, model: String) {
        self.inspection = JoinSet::new();
        let settings = self.catalog.settings(model.clone(), None);
        self.inspection.spawn(async move {
            let levels =
                tokio::time::timeout(std::time::Duration::from_secs(3), settings.effort_levels())
                    .await
                    .unwrap_or_default();
            Event::Levels { model, levels }
        });
    }

    fn list_folder(&mut self, id: String, project: &str, path: String) -> Option<Event> {
        let folder = match self.panel_project(project) {
            Ok(folder) => folder,
            Err(error) => return Some(folder_event(id, Err(error))),
        };
        self.files.spawn(async move {
            let entries = folder.list_folder(&path).await.map(|entries| {
                entries
                    .into_iter()
                    .map(|entry| ProjectEntry {
                        name: entry.name,
                        directory: entry.directory,
                    })
                    .collect()
            });
            folder_event(id, entries)
        });
        None
    }

    fn preview_file(&mut self, id: String, project: &str, path: String) -> Option<Event> {
        let folder = match self.panel_project(project) {
            Ok(folder) => folder,
            Err(error) => return Some(preview_event(id, Err(error))),
        };
        self.files
            .spawn(async move { preview_event(id, folder.preview(&path).await) });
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
                Some(result) = self.listing.join_next() => {
                    let (id, loaded) = result.ok()?;
                    let models = loaded.map(|list| {
                        // An inspection owns a snapshot of its deployment. No
                        // result from that snapshot may follow the new catalog.
                        self.inspection = JoinSet::new();
                        self.catalog.update(list)
                    });
                    return Some(Incoming::Notify(Event::Catalog { id, models }));
                }
                Some(result) = self.plugin_details.join_next() => {
                    self.plugin_request = None;
                    return Some(Incoming::Notify(result.ok()?));
                }
                Some(result) = self.inspection.join_next() => return Some(Incoming::Notify(result.ok()?)),
                Some(result) = self.servers.join_next() => return Some(Incoming::Notify(result.ok()?)),
                Some(result) = self.file_search.join_next() => return Some(Incoming::Notify(result.ok()?)),
                Some(result) = self.files.join_next() => return Some(Incoming::Notify(result.ok()?)),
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
                    self.plugin_details = JoinSet::new();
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
            Command::CancelFindFiles => self.file_search = JoinSet::new(),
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
            Command::CancelFiles => self.files = JoinSet::new(),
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
            Command::CancelBrowse => self.listing = JoinSet::new(),
            command => return Ok(Some(Incoming::Command(command))),
        }
        Ok(None)
    }
}
