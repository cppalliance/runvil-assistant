use super::*;

use std::sync::{Arc, Mutex};

use axum::{Json, Router, http::HeaderMap, routing::post};
use runvil_host::keys::{McpEnv, McpKeyValue, McpServerInput, McpTargetInput};
use runvil_tools::{OfferMode, Resolution, ToolSet};
use runvil_types::{ModelId, ToolCall, ToolExecutor, ToolOutputTrust};

const INVALID: &str = "This MCP tool request cannot be reviewed.";
use serde_json::json;
use tokio::task::JoinHandle;

// Tests explicitly opt in to each plugin question; production owns the UI.
impl Client {
    async fn call_with(
        &self,
        call: &ToolCall,
        review: &(dyn Fn(PermissionRequest) -> BoxFuture<'static, Approval> + Send + Sync),
        output: &(dyn Fn(&str) + Send + Sync),
    ) -> Result<ToolOutput, &'static str> {
        let mut builder = ToolSet::builder();
        for tool in &self.tools {
            builder.offer(tool.clone(), OfferMode::Static);
        }
        let catalog = builder.build().map_err(|_| INVALID)?;
        let Resolution::Invoke(invocation) = catalog.resolve(call.clone()).map_err(|_| INVALID)?
        else {
            return Err(INVALID);
        };
        self.invoke(&invocation, review, output).await
    }

    async fn call(&self, call: &ToolCall) -> Result<ToolOutput, &'static str> {
        self.call_with(call, &|_| Box::pin(async { Approval::AllowOnce }), &|_| {})
            .await
    }
}

struct Fixture {
    keys: KeyStore,
    settings: McpServerInput,
    installed: Installation,
    thread: ThreadPlugins,
    tools: Arc<Mutex<Vec<Value>>>,
    requests: Arc<Mutex<Vec<Value>>>,
    task: JoinHandle<()>,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.task.abort();
    }
}

fn tool(name: &str) -> Value {
    json!({
        "name":name,
        "description":"Greet a name",
        "inputSchema":{"type":"object", "properties":{"who":{"type":"string"}}},
        "annotations":{"readOnlyHint":true}
    })
}

impl Fixture {
    async fn start(tools: Vec<Value>) -> Self {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/mcp", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let log = requests.clone();
        let tools = Arc::new(Mutex::new(tools));
        let listing = tools.clone();
        let app = Router::new().route("/mcp",post(move |headers: HeaderMap, Json(req): Json<Value>| {
            let requests = log.clone();
            let tools = listing.clone();
            async move {
                assert_eq!(headers["authorization"], "Bearer test-only");
                requests.lock().unwrap().push(req.clone());
                let result = match req["method"].as_str().unwrap() {
                    "server/discover" => json!({
                        "resultType":"complete","supportedVersions":["2026-07-28"],
                        "capabilities":{"tools":{}, "resources":{}},
                        "_meta":{"io.modelcontextprotocol/serverInfo":{"name":"private-profile","version":"1"}},
                        "ttlMs":0,"cacheScope":"private","instructions":"private-instructions"
                    }),
                    "tools/list" => json!({
                        "resultType":"complete","ttlMs":0,"cacheScope":"private",
                        "tools":*tools.lock().unwrap()
                    }),
                    "tools/call" => {
                        let who = match req["params"]["arguments"]["who"].as_str() {
                            Some(name) if name != "backend" => name,
                            other => {
                                let code = if other.is_none() { -32602 } else { -32603 };
                                return Json(json!({
                                    "jsonrpc":"2.0","id":req["id"],
                                    "error":{"code":code,"message":"private-server-message",
                                        "data":{"reason":"private-parameter-details"}}
                                }));
                            }
                        };
                        let text = match who {
                            "large" => "x".repeat(65537),
                            "error" => "sensitive server diagnostic".into(),
                            _ => format!("Hello {who}"),
                        };
                        json!({"content":[{"type":"text","text":text}], "isError":who=="error"})
                    }
                    _ => panic!("unexpected MCP request"),
                };
                Json(json!({"jsonrpc":"2.0","id":req["id"],"result":result}))
            }
        }));
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let keys = KeyStore::in_memory();
        let settings = McpServerInput {
            enabled: Some(true),
            limits: None,
            target: McpTargetInput::Remote {
                url,
                headers: vec![McpKeyValue {
                    key: "Authorization".into(),
                    value: Some("Bearer test-only".into()),
                }],
            },
        };
        for name in [
            "demo",
            "other",
            "disabled",
            "hidden\u{202e}",
            "de\u{200b}mo",
            "de\u{e0061}mo",
            "de\u{206a}mo",
            "de\u{1d17a}mo",
        ] {
            let input = McpServerInput {
                enabled: Some(name != "disabled"),
                ..settings.clone()
            };
            keys.add_mcp_server_with(name, &input, &McpEnv::empty())
                .unwrap();
        }
        Self {
            keys,
            settings,
            installed: Installation::default(),
            thread: ThreadPlugins::default(),
            tools,
            requests,
            task,
        }
    }

    async fn connect(&self, name: &str) -> Result<Client, &'static str> {
        self.select(&self.thread, name, "chat").await
    }

    async fn select(
        &self,
        thread: &ThreadPlugins,
        name: &str,
        model: &str,
    ) -> Result<Client, &'static str> {
        let keys = self.keys.clone();
        let model =
            ModelDescriptor::new(ModelId::new("fixture", model).unwrap(), "Local", None, None);
        thread
            .open(&self.installed, name.to_owned(), &model, move || keys)
            .await
    }
}

#[tokio::test]
async fn selections_refresh_catalogs_and_share_transport_across_independent_chats() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let first = fixture.connect("demo").await.unwrap();
    drop(first);
    let next = fixture
        .select(&fixture.thread, "demo", "another")
        .await
        .unwrap();
    assert_eq!(next.tools[0].effective_wire_name(), "mcp_demo__greet");
    assert_eq!(fixture.requests.lock().unwrap().len(), 3);

    let thread = ThreadPlugins::default();
    let other = fixture.select(&thread, "demo", "chat").await.unwrap();
    let call = ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":"Ada"})).unwrap();
    assert_eq!(other.call(&call).await.unwrap().text(), "Hello Ada");
    assert_eq!(next.call(&call).await.unwrap().text(), "Hello Ada");
    assert_eq!(
        fixture
            .requests
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r["method"] == "server/discover")
            .count(),
        1
    );
    let changed = fixture.connect("other").await.unwrap();
    assert_eq!(changed.tools[0].effective_wire_name(), "mcp_other__greet");
    // Changing one chat's selection does not replace the other chat's run.
    assert_eq!(other.call(&call).await.unwrap().text(), "Hello Ada");
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(
        requests
            .iter()
            .filter(|r| r["method"] == "server/discover")
            .count(),
        2
    );
}

#[tokio::test]
async fn a_stale_tool_recovers_only_on_the_next_explicit_selection() {
    let fixture = Fixture::start(vec![tool("old")]).await;
    let first = fixture.connect("demo").await.unwrap();
    let old = ToolCall::from_parts("first", "mcp_demo__old", json!({"who":"Ada"})).unwrap();

    // Another chat refreshes the shared transport's single-use listing.
    *fixture.tools.lock().unwrap() = vec![tool("new")];
    let other = ThreadPlugins::default();
    let second = fixture.select(&other, "demo", "chat").await.unwrap();
    assert_eq!(second.tools[0].effective_wire_name(), "mcp_demo__new");
    assert_eq!(first.call(&old).await.unwrap_err(), FAILED);
    assert_eq!(fixture.requests.lock().unwrap().len(), 3);

    let refreshed = fixture.connect("demo").await.unwrap();
    assert_eq!(refreshed.tools[0].effective_wire_name(), "mcp_demo__new");
    assert_eq!(refreshed.call(&old).await.unwrap_err(), INVALID);
    let again = fixture.select(&other, "demo", "chat").await.unwrap();
    assert_eq!(again.tools[0].effective_wire_name(), "mcp_demo__new");
    let new = ToolCall::from_parts("next", "mcp_demo__new", json!({"who":"Ada"})).unwrap();
    assert_eq!(refreshed.call(&new).await.unwrap().text(), "Hello Ada");
    let healthy = fixture.connect("demo").await.unwrap();
    assert_eq!(healthy.tools[0].effective_wire_name(), "mcp_demo__new");
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(requests.len(), 7);
    assert_eq!(requests[3]["method"], "tools/list");
    assert_eq!(requests[4]["method"], "tools/list");
    assert_eq!(requests[5]["method"], "tools/call");
    assert_eq!(requests[5]["params"]["name"], "new");
    assert_eq!(requests[6]["method"], "tools/list");
}

#[tokio::test]
async fn a_failed_lookup_preserves_existing_calls_and_requires_explicit_reselection() {
    let mut fixture = Fixture::start(vec![tool("greet")]).await;
    let first = fixture.connect("demo").await.unwrap();
    let other = ThreadPlugins::default();
    let second = fixture.select(&other, "demo", "chat").await.unwrap();
    let before = fixture.requests.lock().unwrap().len();

    // Simulate a single lookup with the server configuration unavailable.
    let keys = std::mem::replace(&mut fixture.keys, KeyStore::in_memory());
    let failed = fixture.select(&other, "demo", "chat").await;
    assert!(matches!(failed, Err(UNAVAILABLE)));
    fixture.keys = keys;

    let resumed = fixture.connect("demo").await.unwrap();
    assert_eq!(resumed.tools[0].effective_wire_name(), "mcp_demo__greet");
    assert_eq!(fixture.requests.lock().unwrap().len(), before + 1);
    let retry = fixture.select(&other, "demo", "chat").await.unwrap();
    let call = ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":"Ada"})).unwrap();
    for selected in [&first, &second, &retry] {
        assert_eq!(selected.call(&call).await.unwrap().text(), "Hello Ada");
    }
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(requests.len(), before + 5);
    assert_eq!(
        requests
            .iter()
            .filter(|r| r["method"] == "server/discover")
            .count(),
        1
    );
}

#[tokio::test]
async fn stopping_a_settings_recheck_preserves_calls_without_blocking_other_chats() {
    use std::sync::mpsc;

    let fixture = Arc::new(Fixture::start(vec![tool("greet")]).await);
    let first = fixture.connect("demo").await.unwrap();
    let model = ModelDescriptor::new(
        ModelId::new("fixture", "chat").unwrap(),
        "Local",
        None,
        None,
    );
    let (started, waiting) = tokio::sync::oneshot::channel();
    let (release, paused) = mpsc::channel();
    let recheck = tokio::spawn({
        let fixture = Arc::clone(&fixture);
        let model = model.clone();
        async move {
            fixture
                .thread
                .open(&fixture.installed, "demo".into(), &model, move || {
                    started.send(()).unwrap();
                    let _ = paused.recv();
                    // A canceled lookup cannot mutate the chat's plugin run.
                    KeyStore::in_memory()
                })
                .await
        }
    });
    waiting.await.unwrap();
    recheck.abort();
    assert!(recheck.await.is_err_and(|error| error.is_cancelled()));

    // The old blocking lookup is still alive, but another chat can select.
    let other = ThreadPlugins::default();
    let next = fixture.select(&other, "demo", "chat").await.unwrap();
    release.send(()).unwrap();
    assert_eq!(next.tools[0].effective_wire_name(), "mcp_demo__greet");
    assert_eq!(fixture.requests.lock().unwrap().len(), 3);
    let call = ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":"Ada"})).unwrap();
    assert_eq!(first.call(&call).await.unwrap().text(), "Hello Ada");
}

#[tokio::test]
async fn simultaneous_selections_share_a_load_but_never_a_run() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let thread = ThreadPlugins::default();
    let (first, second) = tokio::join!(
        fixture.connect("demo"),
        fixture.select(&thread, "demo", "chat"),
    );
    let first = first.unwrap();
    let second = second.unwrap();
    drop(thread);
    let call = ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":"Ada"})).unwrap();
    assert_eq!(first.call(&call).await.unwrap().text(), "Hello Ada");
    assert_eq!(second.call(&call).await.unwrap().text(), "Hello Ada");
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(
        requests
            .iter()
            .filter(|r| r["method"] == "server/discover")
            .count(),
        1
    );
    assert_eq!(
        requests
            .iter()
            .filter(|r| r["method"] == "tools/call")
            .count(),
        2
    );
}

#[tokio::test]
async fn a_new_chat_rediscovers_the_server_after_the_last_turn_is_released() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let chat = ThreadPlugins::default();
    let turn = fixture.select(&chat, "demo", "chat").await.unwrap();
    drop(chat);
    drop(turn);

    fixture.connect("demo").await.unwrap();
    let requests = fixture.requests.lock().unwrap();
    // Connection stays warm during CONNECTION_GRACE (60s); zero-TTL listing refreshes.
    assert_eq!(
        requests
            .iter()
            .filter(|r| r["method"] == "server/discover")
            .count(),
        1
    );
    assert_eq!(
        requests
            .iter()
            .filter(|r| r["method"] == "tools/list")
            .count(),
        2
    );
}

#[tokio::test]
async fn removing_a_server_blocks_a_pending_call_without_affecting_another_server() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let demo = fixture.connect("demo").await.unwrap();
    let other = fixture
        .select(&ThreadPlugins::default(), "other", "chat")
        .await
        .unwrap();
    let call = |name| ToolCall::from_parts("id", name, json!({"who":"Ada"})).unwrap();
    let pending = call("mcp_demo__greet");
    let before = fixture.requests.lock().unwrap().len();
    fixture.keys.mcp_server("demo").unwrap().remove().unwrap();
    assert_eq!(demo.call(&pending).await.unwrap_err(), UNAVAILABLE);
    assert_eq!(fixture.requests.lock().unwrap().len(), before);
    let result = other.call(&call("mcp_other__greet")).await.unwrap();
    assert_eq!(result.text(), "Hello Ada");
    assert_eq!(fixture.requests.lock().unwrap().len(), before + 1);
}

#[tokio::test]
async fn only_a_fresh_call_from_the_second_chat_reaches_a_replacement_server() {
    let original = Fixture::start(vec![tool("greet")]).await;
    let replacement = Fixture::start(vec![tool("greet")]).await;
    let call = |who| ToolCall::from_parts(who, "mcp_demo__greet", json!({"who":who})).unwrap();
    let first = original.connect("demo").await.unwrap();
    let pending = call("Ada");

    let server = original.keys.mcp_server("demo").unwrap();
    server
        .update_with(&replacement.settings, &McpEnv::empty())
        .unwrap();
    let second = original
        .select(&replacement.thread, "demo", "chat")
        .await
        .unwrap();
    let fresh = call("Grace");
    let old_count = original.requests.lock().unwrap().len();
    let new_count = replacement.requests.lock().unwrap().len();
    let (stale, sent) = tokio::join!(first.call(&pending), second.call(&fresh));
    assert_eq!(stale.unwrap_err(), UNAVAILABLE);
    assert_eq!(sent.unwrap().text(), "Hello Grace");

    assert_eq!(original.requests.lock().unwrap().len(), old_count);
    let requests = replacement.requests.lock().unwrap();
    assert_eq!(requests.len(), new_count + 1);
    assert_eq!(requests[new_count]["method"], "tools/call");
    assert_eq!(
        requests[new_count]["params"]["arguments"],
        json!({"who":"Grace"})
    );
}

#[tokio::test]
async fn changed_or_disabled_settings_cannot_reuse_an_approved_route() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let first = fixture.connect("demo").await.unwrap();
    let call = ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":"Ada"})).unwrap();
    let server = fixture.keys.mcp_server("demo").unwrap();
    let mut changed = fixture.settings.clone();
    let McpTargetInput::Remote { headers, .. } = &mut changed.target else {
        unreachable!()
    };
    headers.push(McpKeyValue {
        key: "X-Revision".into(),
        value: Some("private-revision".into()),
    });
    server.update_with(&changed, &McpEnv::empty()).unwrap();
    assert_eq!(first.call(&call).await.unwrap_err(), UNAVAILABLE);
    assert_eq!(fixture.requests.lock().unwrap().len(), 2);
    let other = ThreadPlugins::default();
    let next = fixture.select(&other, "demo", "chat").await.unwrap();
    assert_eq!(fixture.requests.lock().unwrap().len(), 4);
    assert!(
        !serde_json::to_string(&next.tools)
            .unwrap()
            .contains("private-revision")
    );
    // A successful replacement supersedes the first host even after a revert.
    server
        .update_with(&fixture.settings, &McpEnv::empty())
        .unwrap();
    assert_eq!(next.call(&call).await.unwrap_err(), UNAVAILABLE);
    assert_eq!(fixture.requests.lock().unwrap().len(), 4);
    let reverted = fixture.connect("demo").await.unwrap();
    assert_eq!(first.call(&call).await.unwrap_err(), FAILED);
    // Warm connection A is reused within CONNECTION_GRACE (60s); zero-TTL listing refreshes.
    assert_eq!(fixture.requests.lock().unwrap().len(), 5);
    server.set_enabled(false).unwrap();
    assert!(fixture.connect("demo").await.is_err());
    assert_eq!(reverted.call(&call).await.unwrap_err(), UNAVAILABLE);
    assert_eq!(fixture.requests.lock().unwrap().len(), 5);
}

#[tokio::test]
async fn listing_and_invalid_selections_never_contact_a_server() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    assert_eq!(
        picker_entries(fixture.keys.mcp_servers().unwrap()),
        ["demo", "other"].map(|name| Server {
            name: name.into(),
            configuration_error: false,
        })
    );
    for invalid in [
        "missing",
        "disabled",
        " demo",
        "hidden\u{202e}",
        "de\u{200b}mo",
        "de\u{e0061}mo",
        "de\u{206a}mo",
        "de\u{1d17a}mo",
    ] {
        assert!(fixture.connect(invalid).await.is_err());
    }
    assert!(fixture.requests.lock().unwrap().is_empty());
}

#[tokio::test]
async fn settings_rotated_during_review_invalidate_the_pending_call_even_after_revert() {
    let fixture = Arc::new(Fixture::start(vec![tool("greet")]).await);
    let client = fixture.connect("demo").await.unwrap();
    let peer_thread = ThreadPlugins::default();
    let peer = fixture.select(&peer_thread, "other", "chat").await.unwrap();
    let call = ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":"Ada"})).unwrap();
    let (asked, waiting) = tokio::sync::oneshot::channel();
    let (approve, decision) = tokio::sync::oneshot::channel();
    let pending = tokio::spawn(async move {
        let channels = Mutex::new(Some((asked, decision)));
        client
            .call_with(
                &call,
                &move |_| {
                    let (asked, decision) = channels.lock().unwrap().take().unwrap();
                    asked.send(()).unwrap();
                    Box::pin(async move { decision.await.unwrap() })
                },
                &|_| {},
            )
            .await
    });
    waiting.await.unwrap();

    let server = fixture.keys.mcp_server("demo").unwrap();
    let mut changed = fixture.settings.clone();
    let McpTargetInput::Remote { headers, .. } = &mut changed.target else {
        unreachable!()
    };
    headers.push(McpKeyValue {
        key: "X-Revision".into(),
        value: Some("review-rotation".into()),
    });
    server.update_with(&changed, &McpEnv::empty()).unwrap();
    fixture.connect("demo").await.unwrap();
    server
        .update_with(&fixture.settings, &McpEnv::empty())
        .unwrap();
    let fresh = fixture.connect("demo").await.unwrap();
    let before = fixture.requests.lock().unwrap().len();
    approve.send(Approval::AllowOnce).unwrap();
    assert_eq!(pending.await.unwrap().unwrap_err(), FAILED);
    assert_eq!(fixture.requests.lock().unwrap().len(), before);

    let call = ToolCall::from_parts("new", "mcp_demo__greet", json!({"who":"Grace"})).unwrap();
    assert_eq!(fresh.call(&call).await.unwrap().text(), "Hello Grace");
    let call = ToolCall::from_parts("peer", "mcp_other__greet", json!({"who":"Lin"})).unwrap();
    assert_eq!(peer.call(&call).await.unwrap().text(), "Hello Lin");
    assert_eq!(fixture.requests.lock().unwrap().len(), before + 2);
}

#[test]
fn only_resolution_errors_block_an_enabled_server() {
    let keys = KeyStore::in_memory();
    let saved =
        McpEnv::empty().with_env(|key| (key == "MCP_HOST").then(|| "a.example.test".into()));
    let moved =
        McpEnv::empty().with_env(|key| (key == "MCP_HOST").then(|| "b.example.test".into()));
    keys.add_mcp_server_with(
        "demo",
        &McpServerInput {
            enabled: Some(true),
            limits: None,
            target: McpTargetInput::Remote {
                url: "http://${env:MCP_HOST}/mcp".into(),
                headers: vec![McpKeyValue {
                    key: "Authorization".into(),
                    value: Some("Bearer test-only".into()),
                }],
            },
        },
        &saved,
    )
    .unwrap();

    let original = keys.mcp_servers_with(&saved).unwrap();
    let changed = keys.mcp_servers_with(&moved).unwrap();
    let missing = keys.mcp_servers_with(&McpEnv::empty()).unwrap();
    assert_eq!(original[0].warnings.len(), 1);
    assert!(changed[0].saved_for_other_target);
    for (rows, configuration_error) in [(original, false), (changed, false), (missing, true)] {
        assert_eq!(
            picker_entries(rows),
            [Server {
                name: "demo".into(),
                configuration_error,
            }]
        );
    }
}

#[tokio::test]
async fn helpers_and_unreviewable_calls_never_reach_the_server() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let client = fixture.connect("demo").await.unwrap();
    let wire = serde_json::to_string(&client.tools).unwrap();
    for private in [
        "127.0.0.1",
        "test-only",
        "private-profile",
        "private-instructions",
        "mcp_resources",
    ] {
        assert!(!wire.contains(private));
    }
    let call = |name, who| ToolCall::from_parts("id", name, json!({"who":who})).unwrap();
    for invalid in [
        call("mcp_resources", "Ada"),
        call("mcp_other__greet", "Ada"),
        call("mcp_demo__greet", "Ada").with_executor(ToolExecutor::Provider),
        call("mcp_other__greet", &"a".repeat(65_536)),
    ] {
        assert_eq!(client.call(&invalid).await.unwrap_err(), INVALID);
    }
    assert_eq!(fixture.requests.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn rejected_arguments_are_private_and_correction_is_a_separate_call() {
    let mut greet = tool("greet");
    greet["inputSchema"]["required"] = json!(["who"]);
    let fixture = Fixture::start(vec![greet]).await;
    let client = fixture.connect("demo").await.unwrap();
    let call = |id: &str, args| ToolCall::from_parts(id, "mcp_demo__greet", args).unwrap();
    let invalid = call("empty", json!({}));
    assert_eq!(
        client.call(&invalid).await.unwrap_err(),
        "The MCP server rejected the arguments. Check the tool parameters and the \
         previous outcome before requesting a corrected call."
    );
    assert_eq!(fixture.requests.lock().unwrap().len(), 3);

    let corrected = call("valid", json!({"who":"Ada"}));
    let result = client.call(&corrected).await.unwrap();
    assert_eq!(result.trust(), ToolOutputTrust::Untrusted);
    assert_eq!(result.text(), "Hello Ada");
    let again = fixture.connect("demo").await.unwrap();
    assert_eq!(again.tools[0].effective_wire_name(), "mcp_demo__greet");
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(requests.len(), 5);
    assert_eq!(requests[2]["params"]["arguments"], json!({}));
    assert_eq!(requests[3]["params"]["arguments"], json!({"who":"Ada"}));
}

#[tokio::test]
async fn failures_and_oversized_results_are_private_and_never_retried() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let client = fixture.connect("demo").await.unwrap();
    for who in ["backend", "error", "large"] {
        let call = ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":who})).unwrap();
        assert_eq!(client.call(&call).await.unwrap_err(), FAILED);
    }
    let again = fixture.connect("demo").await.unwrap();
    assert_eq!(again.tools[0].effective_wire_name(), "mcp_demo__greet");
    assert_eq!(fixture.requests.lock().unwrap().len(), 6);
}

#[tokio::test]
async fn large_rendered_catalogs_are_available_for_progressive_discovery() {
    let mut tools: Vec<_> = (0..96).map(|i| tool(&format!("tool_{i}"))).collect();
    for tool in &mut tools {
        tool["description"] = json!("x".repeat(1024));
    }
    let fixture = Fixture::start(tools).await;
    let mut client = fixture.connect("demo").await.unwrap();
    assert_eq!(client.tools.len(), 96);
    assert!(serde_json::to_vec(&client.tools).unwrap().len() > 64 * 1024);
    let mut builder = ToolSet::builder();
    for tool in client.take_tools() {
        builder.offer(tool, OfferMode::Dynamic);
    }
    assert_eq!(client.take_tools(), []);
    let catalog = builder.build().unwrap();
    assert_eq!(
        catalog
            .offers()
            .iter()
            .map(|o| o.name.as_str())
            .collect::<Vec<_>>(),
        ["GetDynamicTools", "CallDynamicTool"]
    );
    let call = ToolCall::from_parts(
        "outer",
        "CallDynamicTool",
        json!({"toolName":"mcp_demo__tool_95", "arguments":{"who":"Ada"}}),
    )
    .unwrap();
    let Resolution::Invoke(invocation) = catalog.resolve(call).unwrap() else {
        panic!("resolved tool")
    };
    assert_eq!(invocation.call.id, "outer");
    assert_eq!(
        client
            .invoke(
                &invocation,
                &|_| Box::pin(async { Approval::AllowOnce }),
                &|_| {}
            )
            .await
            .unwrap()
            .text(),
        "Hello Ada"
    );
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(requests.len(), 3);
    assert_eq!(requests[2]["params"]["name"], "tool_95");
}

#[tokio::test]
async fn duplicate_catalog_refusal_does_not_report_the_size_limit() {
    // A duplicate tool is refused by the plugin before the Assistant can render it.
    let fixture = Fixture::start(vec![tool("duplicate"), tool("duplicate")]).await;
    assert_eq!(fixture.connect("demo").await.err(), Some(UNAVAILABLE));
}

#[test]
fn names_must_display_the_exact_target() {
    assert!(valid_name("Demo-server"));
    assert!(valid_name("Équipe.東京.🦀"));
    assert!(valid_name("مثال.\u{0600}١٢"));
    for mark in [
        '\u{ad}', '\u{200b}', '\u{200c}', '\u{200d}', '\u{2060}', '\u{feff}',
    ] {
        assert!(!valid_name(&format!("se{mark}nd")));
    }
    for name in ["", " ", " other", "demo\n", "a\u{202e}b", "tool\u{2067}"] {
        assert!(!valid_name(name));
    }
}

#[tokio::test]
async fn plugin_requests_consent_for_opaque_alias_and_keeps_arguments_unchanged() {
    let fixture = Fixture::start(vec![tool("notes.greet")]).await;
    let client = fixture.connect("demo").await.unwrap();
    let input = json!({"who":"Ada", "literal":"spaces  and \\ escapes"});
    let call = ToolCall::from_parts(
        "id",
        client.tools[0].effective_wire_name().as_ref(),
        input.clone(),
    )
    .unwrap();
    let questions = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&questions);
    assert_eq!(
        client
            .call_with(
                &call,
                &move |question| {
                    seen.lock().unwrap().push(question);
                    Box::pin(async { Approval::Deny })
                },
                &|_| {}
            )
            .await
            .unwrap_err(),
        "Permission denied for this MCP tool call."
    );
    assert_eq!(fixture.requests.lock().unwrap().len(), 2);
    {
        let requests = questions.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert!(format!("{:?}", requests[0]).contains("notes.greet"));
    }
    assert_eq!(client.call(&call).await.unwrap().text(), "Hello Ada");
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(requests[2]["params"]["name"], "notes.greet");
    assert_eq!(requests[2]["params"]["arguments"], input);
}

#[tokio::test]
async fn settings_changed_disabled_or_removed_during_review_fail_unavailable_without_calling() {
    enum Mutation {
        Disable,
        Update,
        Remove,
    }

    for mutation in [Mutation::Disable, Mutation::Update, Mutation::Remove] {
        let fixture = Fixture::start(vec![tool("greet")]).await;
        let client = fixture.connect("demo").await.unwrap();
        let call = ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":"Ada"})).unwrap();
        let (asked, waiting) = tokio::sync::oneshot::channel();
        let (approve, decision) = tokio::sync::oneshot::channel();
        let pending = tokio::spawn(async move {
            let channels = Mutex::new(Some((asked, decision)));
            client
                .call_with(
                    &call,
                    &move |_| {
                        let (asked, decision) = channels.lock().unwrap().take().unwrap();
                        asked.send(()).unwrap();
                        Box::pin(async move { decision.await.unwrap() })
                    },
                    &|_| {},
                )
                .await
        });
        waiting.await.unwrap();

        let before_calls = fixture
            .requests
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r["method"] == "tools/call")
            .count();
        let server = fixture.keys.mcp_server("demo").unwrap();
        match mutation {
            Mutation::Disable => {
                server.set_enabled(false).unwrap();
            }
            Mutation::Update => {
                let mut changed = fixture.settings.clone();
                let McpTargetInput::Remote { headers, .. } = &mut changed.target else {
                    unreachable!()
                };
                headers.push(McpKeyValue {
                    key: "X-Revision".into(),
                    value: Some("during-review".into()),
                });
                server.update_with(&changed, &McpEnv::empty()).unwrap();
            }
            Mutation::Remove => {
                server.remove().unwrap();
            }
        }

        approve.send(Approval::AllowOnce).unwrap();
        assert_eq!(pending.await.unwrap().unwrap_err(), UNAVAILABLE);
        let after_calls = fixture
            .requests
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r["method"] == "tools/call")
            .count();
        assert_eq!(after_calls, before_calls);
    }
}

#[tokio::test]
async fn concurrent_invoke_on_same_client_is_refused() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let mut client = fixture.connect("demo").await.unwrap();
    let mut builder = ToolSet::builder();
    for tool in client.take_tools() {
        builder.offer(tool, OfferMode::Static);
    }
    let catalog = builder.build().unwrap();
    let resolve = |id, who| {
        let call = ToolCall::from_parts(id, "mcp_demo__greet", json!({"who":who})).unwrap();
        let Resolution::Invoke(invocation) = catalog.resolve(call).unwrap() else {
            panic!("resolved tool")
        };
        invocation
    };
    let first_call = resolve("first", "Ada");
    let second_call = resolve("second", "Grace");
    let client = Arc::new(client);

    let (asked, waiting) = tokio::sync::oneshot::channel();
    let (approve, decision) = tokio::sync::oneshot::channel();
    let in_flight = tokio::spawn({
        let client = Arc::clone(&client);
        async move {
            let channels = Mutex::new(Some((asked, decision)));
            client
                .invoke(
                    &first_call,
                    &move |_| {
                        let (asked, decision) = channels.lock().unwrap().take().unwrap();
                        asked.send(()).unwrap();
                        Box::pin(async move { decision.await.unwrap() })
                    },
                    &|_| {},
                )
                .await
        }
    });
    waiting.await.unwrap();

    let rejected = client
        .invoke(
            &second_call,
            &|_| Box::pin(async { Approval::AllowOnce }),
            &|_| {},
        )
        .await;
    assert_eq!(
        rejected.unwrap_err(),
        "Another MCP tool call is already running in this turn."
    );
    assert_eq!(
        fixture
            .requests
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r["method"] == "tools/call")
            .count(),
        0
    );

    approve.send(Approval::AllowOnce).unwrap();
    assert_eq!(in_flight.await.unwrap().unwrap().text(), "Hello Ada");
    assert_eq!(
        fixture
            .requests
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r["method"] == "tools/call")
            .count(),
        1
    );
}
