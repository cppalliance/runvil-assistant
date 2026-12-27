use super::*;

use std::sync::{Arc, Mutex};

use axum::{Json, Router, http::HeaderMap, routing::post};
use runvil_keys::{McpEnv, McpKeyValue, McpServerInput, McpTargetInput};
use runvil_types::{ModelId, ToolOutputTrust};
use serde_json::json;
use tokio::task::JoinHandle;

struct Fixture {
    keys: KeyStore,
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
        let app = Router::new().route("/mcp",post(move |headers: HeaderMap, Json(req): Json<Value>| {
            let requests = log.clone();
            let tools = tools.clone();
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
                    "tools/list" => json!({"tools":tools}),
                    "tools/call" => {
                        let who = req["params"]["arguments"]["who"].as_str().unwrap();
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
        for name in ["demo", "other", "disabled", "hidden\u{202e}"] {
            let input = McpServerInput {
                enabled: Some(name != "disabled"),
                limits: None,
                target: McpTargetInput::Remote {
                    url: url.clone(),
                    headers: vec![McpKeyValue {
                        key: "Authorization".into(),
                        value: Some("Bearer test-only".into()),
                    }],
                },
            };
            keys.add_mcp_server_with(name, &input, &McpEnv::empty())
                .unwrap();
        }
        Self {
            keys,
            requests,
            task,
        }
    }

    async fn connect(&self, name: &str) -> Result<Client, &'static str> {
        let keys = self.keys.clone();
        let model = ModelDescriptor::new(
            ModelId::new("fixture", "chat").unwrap(),
            "Local",
            None,
            None,
        );
        Client::open(name.to_owned(), &model, move || keys).await
    }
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
    for invalid in ["missing", "disabled", " demo", "hidden\u{202e}"] {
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
async fn review_resolves_a_hashed_alias_and_preserves_the_exact_arguments() {
    let fixture = Fixture::start(vec![tool("notes.greet")]).await;
    let client = fixture.connect("demo").await.unwrap();
    let [offer] = client.offers() else {
        panic!("expected just the remote tool")
    };
    assert!(offer.name.starts_with("mcp_x_"));
    let input = json!({"who":"Ada", "hidden\u{2067}":"x\u{202e}y\nz"});
    let call = ToolCall::from_parts("id", &offer.name, input.clone()).unwrap();
    let review = client.describe(&call).unwrap();
    assert_eq!(review.server, "demo");
    assert_eq!(review.tool, "notes.greet");
    assert!(review.arguments.contains("\\u202e"));
    assert!(review.arguments.contains("\\u2067"));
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
        call("mcp_demo__greet", &"a".repeat(MAX_ARGUMENTS)),
    ] {
        assert!(client.describe(&invalid).is_none());
        assert_eq!(client.call(&invalid).await.unwrap_err(), INVALID);
    }
    assert_eq!(fixture.requests.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn failures_and_oversized_results_are_private_and_never_retried() {
    let fixture = Fixture::start(vec![tool("greet")]).await;
    let client = fixture.connect("demo").await.unwrap();
    for who in ["error", "large"] {
        let call = ToolCall::from_parts("id", "mcp_demo__greet", json!({"who":who})).unwrap();
        assert_eq!(client.call(&call).await.unwrap_err(), FAILED);
    }
    assert_eq!(fixture.requests.lock().unwrap().len(), 4);
}

#[tokio::test]
async fn reject_unsafe_or_oversized_catalogs_instead_of_silently_truncating() {
    let mut large = tool("large");
    large["inputSchema"]["description"] = Value::String("x".repeat(65536));
    for catalog in [
        vec![tool("bad\u{202e}name")],
        vec![large],
        (0..65).map(|i| tool(&format!("tool_{i}"))).collect(),
    ] {
        let fixture = Fixture::start(catalog).await;
        assert!(fixture.connect("demo").await.is_err());
        assert_eq!(fixture.requests.lock().unwrap().len(), 2);
    }
}

#[test]
fn names_must_display_the_exact_target() {
    assert!(valid_name("Demo-server"));
    for name in ["", " ", " other", "demo\n", "a\u{202e}b", "tool\u{2067}"] {
        assert!(!valid_name(name));
    }
}
