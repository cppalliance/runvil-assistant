use super::*;

use std::sync::{Arc, Mutex};

use axum::{Json, Router, http::HeaderMap, routing::post};
use runvil_host::keys::{McpEnv, McpKeyValue, McpServerInput, McpTargetInput};
use runvil_types::{ModelId, ToolOutputTrust};
use serde_json::json;
use tokio::task::JoinHandle;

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
async fn only_the_same_chat_reuses_its_run_across_selected_turns() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let first = fixture.connect("demo").await.unwrap();
    let run = Arc::downgrade(&first.run);
    drop(first);
    let next = fixture
        .select(&fixture.thread, "demo", "another")
        .await
        .unwrap();
    assert!(Arc::ptr_eq(&run.upgrade().unwrap(), &next.run));
    assert_eq!(next.offers()[0].name, "mcp_demo__greet");
    assert_eq!(fixture.requests.lock().unwrap().len(), 2);

    let thread = ThreadPlugins::default();
    let other = fixture.select(&thread, "demo", "chat").await.unwrap();
    assert!(!Arc::ptr_eq(&next.run, &other.run));
    let call = ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":"Ada"})).unwrap();
    assert_eq!(other.call(&call).await.unwrap().text(), "Hello Ada");
    assert_eq!(next.call(&call).await.unwrap().text(), "Hello Ada");
    let changed = fixture.connect("other").await.unwrap();
    assert_eq!(changed.describe(&call).err(), Some(INVALID));
    assert_eq!(changed.offers()[0].name, "mcp_other__greet");
    drop(next);
    assert!(run.upgrade().is_none());
}

#[tokio::test]
async fn a_stale_tool_recovers_only_on_the_next_explicit_selection() {
    let fixture = Fixture::start(vec![tool("old")]).await;
    let first = fixture.connect("demo").await.unwrap();
    let old = ToolCall::from_parts("first", "mcp_demo__old", json!({"who":"Ada"})).unwrap();
    assert_eq!(first.describe(&old).unwrap().tool, "old");

    // Another chat refreshes the shared transport's single-use listing.
    *fixture.tools.lock().unwrap() = vec![tool("new")];
    let other = ThreadPlugins::default();
    let second = fixture.select(&other, "demo", "chat").await.unwrap();
    assert_eq!(second.offers()[0].name, "mcp_demo__new");
    assert_eq!(first.call(&old).await.unwrap_err(), FAILED);
    assert_eq!(fixture.requests.lock().unwrap().len(), 3);

    let refreshed = fixture.connect("demo").await.unwrap();
    assert!(Arc::ptr_eq(&first.run.handle, &refreshed.run.handle));
    assert_eq!(refreshed.offers()[0].name, "mcp_demo__new");
    assert_eq!(refreshed.describe(&old).err(), Some(INVALID));
    assert_eq!(refreshed.call(&old).await.unwrap_err(), INVALID);
    let again = fixture.select(&other, "demo", "chat").await.unwrap();
    assert!(Arc::ptr_eq(&second.run, &again.run));
    let new = ToolCall::from_parts("next", "mcp_demo__new", json!({"who":"Ada"})).unwrap();
    assert_eq!(refreshed.describe(&new).unwrap().tool, "new");
    assert_eq!(refreshed.call(&new).await.unwrap().text(), "Hello Ada");
    let healthy = fixture.connect("demo").await.unwrap();
    assert!(Arc::ptr_eq(&refreshed.run, &healthy.run));
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(requests.len(), 5);
    assert_eq!(requests[3]["method"], "tools/list");
    assert_eq!(requests[4]["method"], "tools/call");
    assert_eq!(requests[4]["params"]["name"], "new");
}

#[tokio::test]
async fn a_failed_lookup_resets_only_the_requesting_chat() {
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
    assert!(Arc::ptr_eq(&first.run, &resumed.run));
    assert_eq!(fixture.requests.lock().unwrap().len(), before);
    let retry = fixture.select(&other, "demo", "chat").await.unwrap();
    assert!(!Arc::ptr_eq(&second.run, &retry.run));
}

#[tokio::test]
async fn stopping_a_settings_recheck_preserves_the_live_run_and_serializes_selection() {
    use std::sync::mpsc;

    let fixture = Arc::new(Fixture::start(vec![tool("greet")]).await);
    let first = fixture.connect("demo").await.unwrap();
    let run = Arc::downgrade(&first.run);
    drop(first);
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
                    // This failed recheck must not evict the installed host after Stop.
                    KeyStore::in_memory()
                })
                .await
        }
    });
    waiting.await.unwrap();
    recheck.abort();
    assert!(recheck.await.is_err_and(|error| error.is_cancelled()));

    // Poll another chat's selection once, then cancel it. A waiting future
    // drops its sender immediately. A spawned worker either holds it or sent.
    let other = ThreadPlugins::default();
    let (entered, observed) = mpsc::channel();
    tokio::select! {
        biased;
        result = other.open(&fixture.installed, "demo".into(), &model, move || {
            let _ = entered.send(());
            KeyStore::in_memory()
        }) => panic!("unexpected completion: {:?}", result.err()),
        () = std::future::ready(()) => {}
    }
    assert_eq!(observed.try_recv(), Err(mpsc::TryRecvError::Disconnected));
    release.send(()).unwrap();
    let next = fixture.connect("demo").await.unwrap();
    assert!(Arc::ptr_eq(&run.upgrade().unwrap(), &next.run));
    assert_eq!(fixture.requests.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn simultaneous_selections_share_a_load_but_never_a_run() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let thread = ThreadPlugins::default();
    let (first, second) = tokio::join!(
        fixture.connect("demo"),
        fixture.select(&thread, "demo", "chat"),
    );
    assert!(!Arc::ptr_eq(&first.unwrap().run, &second.unwrap().run));
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(
        requests
            .iter()
            .filter(|r| r["method"] == "server/discover")
            .count(),
        1
    );
    assert!(!requests.iter().any(|r| r["method"] == "tools/call"));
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
    assert_eq!(demo.describe(&pending).unwrap().server, "demo");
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
    assert_eq!(first.describe(&pending).unwrap().server, "demo");

    let server = original.keys.mcp_server("demo").unwrap();
    server
        .update_with(&replacement.settings, &McpEnv::empty())
        .unwrap();
    let second = original
        .select(&replacement.thread, "demo", "chat")
        .await
        .unwrap();
    let fresh = call("Grace");
    assert_eq!(second.describe(&fresh).unwrap().server, "demo");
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
    assert!(!Arc::ptr_eq(&first.run, &next.run));
    assert_eq!(fixture.requests.lock().unwrap().len(), 4);
    assert!(
        !serde_json::to_string(next.offers())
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
    assert!(!Arc::ptr_eq(&first.run, &reverted.run));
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
async fn model_can_distinguish_the_original_names_before_requesting_a_tool() {
    let mut fallback = tool("contacts.fallback");
    fallback.as_object_mut().unwrap().remove("description");
    let fixture = Fixture::start(vec![
        tool("contacts.read"),
        tool("contacts.write"),
        tool("contacts_read"),
        fallback,
    ])
    .await;
    let client = fixture.connect("demo").await.unwrap();
    let offers = client.offers();
    let published = serde_json::to_string(offers).unwrap();
    for private in [
        "private-profile",
        "private-instructions",
        "127.0.0.1",
        "test-only",
    ] {
        assert!(!published.contains(private));
    }
    assert_eq!(offers.len(), 4);
    for (original, description) in [
        ("contacts.read", r#"MCP tool "contacts.read". Greet a name"#),
        (
            "contacts.write",
            r#"MCP tool "contacts.write". Greet a name"#,
        ),
        ("contacts_read", r#"MCP tool "contacts_read". Greet a name"#),
        ("contacts.fallback", "contacts.fallback"),
    ] {
        let offer = offers
            .iter()
            .find(|o| o.description == description)
            .unwrap();
        let call = ToolCall::from_parts("id", &offer.name, json!({"who":"Ada"})).unwrap();
        let review = client.describe(&call).unwrap();
        assert_eq!(review.tool, original);
        assert_eq!(review.server, "demo");
        if original == "contacts.read" {
            assert_eq!(client.call(&call).await.unwrap().text(), "Hello Ada");
        }
    }
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(requests.len(), 3);
    assert_eq!(requests[2]["params"]["name"], "contacts.read");
}

#[tokio::test]
async fn review_resolves_a_hashed_alias_and_preserves_the_exact_arguments() {
    let fixture = Fixture::start(vec![tool("notes.greet")]).await;
    let client = fixture.connect("demo").await.unwrap();
    let [offer] = client.offers() else {
        panic!("expected just the remote tool")
    };
    assert!(offer.name.starts_with("mcp_x_"));
    let input = json!({
        "who":"Ada", "wh\u{200b}o":"Zoë\u{2060}東京",
        "who\u{e0061}":"🦀\u{e0020}",
        "wh\u{206a}o":"Zoë\u{1d173}東京", "wh\\u206ao":"literal",
        "hidden\u{2067}":"x\u{202e}y\nz"
    });
    let call = ToolCall::from_parts("id", &offer.name, input.clone()).unwrap();
    let review = client.describe(&call).unwrap();
    assert_eq!(review.server, "demo");
    assert_eq!(review.tool, "notes.greet");
    assert!(review.arguments.contains("\\u202e"));
    assert!(review.arguments.contains("\\u2067"));
    assert!(review.arguments.contains(r#""wh\u200bo": "Zoë\u2060東京""#));
    assert!(
        review
            .arguments
            .contains(r#""wh\u206ao": "Zoë\ud834\udd73東京""#)
    );
    assert!(review.arguments.contains(r#""wh\\u206ao": "literal""#));
    assert!(
        review
            .arguments
            .contains(r#""who\udb40\udc61": "🦀\udb40\udc20""#)
    );
    assert_eq!(
        serde_json::from_str::<Value>(&review.arguments).unwrap(),
        input
    );
    assert_eq!(fixture.requests.lock().unwrap().len(), 2);
    let result = client.call(&call).await.unwrap();
    assert_eq!(result.trust(), ToolOutputTrust::Untrusted);
    assert_eq!(result.text(), "Hello Ada");
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(requests.len(), 3);
    assert_eq!(requests[0]["method"], "server/discover");
    assert_eq!(requests[1]["method"], "tools/list");
    assert_eq!(requests[2]["method"], "tools/call");
    assert_eq!(requests[2]["params"]["name"], "notes.greet");
    assert_eq!(requests[2]["params"]["arguments"], input);
}

#[tokio::test]
async fn helpers_and_unreviewable_calls_never_reach_the_server() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let client = fixture.connect("demo").await.unwrap();
    let wire = serde_json::to_string(client.offers()).unwrap();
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
        call("mcp_other__greet", &"a".repeat(MAX_ARGUMENTS)),
    ] {
        assert_eq!(client.describe(&invalid).err(), Some(INVALID));
        assert_eq!(client.call(&invalid).await.unwrap_err(), INVALID);
    }
    assert_eq!(fixture.requests.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn approval_limit_counts_pretty_json_and_escaped_controls() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let client = fixture.connect("demo").await.unwrap();
    let call =
        |who: &str| ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":who})).unwrap();
    let overhead = client.describe(&call("")).unwrap().arguments.len();
    let room = MAX_ARGUMENTS - overhead;
    for (prefix, bytes) in [
        (String::new(), 0),
        ("\u{202e}".repeat(100), 600),
        ("\u{200b}\u{ad}".repeat(50), 600),
        ("\u{206f}\u{1d17a}".repeat(50), 50 * (6 + 12)),
        ("🦀\u{e0061}".repeat(50), 50 * (4 + 12)),
    ] {
        let exact = format!("{prefix}{}", "a".repeat(room - bytes));
        let allowed = client.describe(&call(&exact)).unwrap();
        assert_eq!(allowed.arguments.len(), MAX_ARGUMENTS);
        let oversized = call(&format!("{exact}x"));
        assert_eq!(client.describe(&oversized).err(), Some(TOO_LARGE));
        assert_eq!(client.call(&oversized).await.unwrap_err(), TOO_LARGE);
    }
    assert_eq!(fixture.requests.lock().unwrap().len(), 2);
    let corrected = call("Ada");
    assert_eq!(client.describe(&corrected).unwrap().tool, "greet");
    assert_eq!(client.call(&corrected).await.unwrap().text(), "Hello Ada");
    assert_eq!(fixture.requests.lock().unwrap().len(), 3);
}

#[tokio::test]
async fn rejected_arguments_are_private_and_correction_is_a_separate_call() {
    let mut greet = tool("greet");
    greet["inputSchema"]["required"] = json!(["who"]);
    let fixture = Fixture::start(vec![greet]).await;
    let client = fixture.connect("demo").await.unwrap();
    let call = |id: &str, args| ToolCall::from_parts(id, "mcp_demo__greet", args).unwrap();
    let invalid = call("empty", json!({}));
    assert_eq!(client.describe(&invalid).unwrap().arguments, "{}");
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
    assert!(Arc::ptr_eq(&client.run, &again.run));
    let requests = fixture.requests.lock().unwrap();
    assert_eq!(requests.len(), 4);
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
    assert!(Arc::ptr_eq(&client.run, &again.run));
    assert_eq!(fixture.requests.lock().unwrap().len(), 5);
}

#[tokio::test]
async fn catalog_limits_apply_to_rendered_tools_before_dispatch() {
    let tools = |n| (0..n).map(|i| tool(&format!("tool_{i}"))).collect();
    let fixture = Fixture::start(tools(64)).await;
    assert_eq!(fixture.connect("demo").await.unwrap().offers().len(), 64);

    // Measure the actual serialized offer so the boundary includes its schema and alias.
    let mut large = tool("large");
    large["inputSchema"]["description"] = json!("");
    let size = |client: Client| serde_json::to_vec(client.offers()).unwrap().len();
    let fixture = Fixture::start(vec![large.clone()]).await;
    let padding = 64 * 1024 - size(fixture.connect("demo").await.unwrap());
    large["inputSchema"]["description"] = json!("x".repeat(padding));
    let fixture = Fixture::start(vec![large.clone()]).await;
    assert_eq!(size(fixture.connect("demo").await.unwrap()), 64 * 1024);

    large["inputSchema"]["description"] = json!("x".repeat(padding + 1));
    for catalog in [tools(65), vec![large]] {
        let fixture = Fixture::start(catalog).await;
        assert_eq!(
            fixture.connect("demo").await.err(),
            Some(
                "This MCP catalog exceeds 64 tools or 64 KiB. Discovery may have contacted the server. No tool call or model request was sent. Send again without MCP."
            )
        );
        let requests = fixture.requests.lock().unwrap();
        assert_eq!(requests.len(), 2);
        assert_eq!(requests[0]["method"], "server/discover");
        assert_eq!(requests[1]["method"], "tools/list");
    }
}

#[tokio::test]
async fn invalid_catalogs_and_connection_failures_do_not_report_the_size_limit() {
    for name in [
        "bad\u{202e}name",
        "se\u{200b}nd",
        "se\u{e0061}nd",
        "se\u{206f}nd",
        "se\u{1d173}nd",
    ] {
        let fixture = Fixture::start(vec![tool("send"), tool(name)]).await;
        assert_eq!(
            fixture.connect("demo").await.err(),
            Some("This MCP server has no usable tools or its catalog is invalid.")
        );
        assert_eq!(fixture.requests.lock().unwrap().len(), 2);
    }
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
