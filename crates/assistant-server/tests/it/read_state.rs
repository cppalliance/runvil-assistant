//! Real sockets share confirmed receipts; terminal snapshots precede live results.
use super::*;
use assistant_journal::Journal;
use assistant_protocol::{TurnEvent, TurnInput};

async fn seed(profile: &std::path::Path, thread: &str) {
    let folder = profile
        .join("chats")
        .join(uuid::Uuid::parse_str(thread).unwrap().to_string());
    std::fs::create_dir_all(&folder).unwrap();
    let journal = Journal::open_or_create(folder.join("journal.sqlite"))
        .await
        .unwrap();
    let mut recording = journal
        .admit(&TurnInput {
            thread: thread.into(),
            id: "old".into(),
            ..TurnInput::default()
        })
        .await
        .unwrap();
    recording
        .event(&TurnEvent::Stopped { id: "old".into() })
        .await
        .unwrap();
    drop(recording);
    journal.close().await.unwrap();
}

fn state(snapshot: &Value, thread: &str) -> Value {
    snapshot["states"]
        .as_array()
        .unwrap()
        .iter()
        .find(|state| state["thread"] == thread)
        .unwrap()
        .clone()
}

async fn change(socket: &mut Socket, thread: &str, revision: &Value, operation: &str) -> Value {
    let request = uuid::Uuid::new_v4().to_string();
    socket
        .send(Message::text(
            json!({"kind":"setReadState", "request":request, "thread":thread,
        "expected":revision, "operation":operation})
            .to_string(),
        ))
        .await
        .unwrap();
    let mut projected = false;
    loop {
        let event = raw_frame(socket).await;
        if event["kind"] == "readStates" {
            projected = true;
        }
        if event["kind"] == "readStateResult" && event["request"] == request {
            assert!(
                projected,
                "authoritative state must precede operation feedback"
            );
            return event["result"].clone();
        }
    }
}

#[tokio::test]
async fn reminders_restart_share_windows_and_preserve_accepted_thread_spelling() {
    time::timeout(Duration::from_secs(15), async {
        let profile = tempfile::tempdir().unwrap();
        // Threads already accepts this spelling. Saving a receipt must not
        // produce profile data its own next startup rejects.
        let thread = uuid::Uuid::new_v4().simple().to_string();
        seed(profile.path(), &thread).await;
        for pass in 0..2 {
            let server = Server::open(profile.path()).await.unwrap();
            let origin = server.origin(); let token = server.window_token();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
            let (mut a, ready) = rejoin(address, &origin, json!({"token":token})).await;
            let first = state(&ready["readStates"], &thread);
            assert_eq!(first["attention"], if pass == 0 { "result" } else { "reminder" });
            if pass == 0 {
                let (mut b, _) = rejoin(address, &origin, json!({"token":token})).await;
                // A still may mark read state after B claims the draft editor lease.
                let saved = change(&mut a, &thread, &first["revision"], "unread").await;
                assert_eq!(saved["kind"], "saved");
                assert_eq!(saved["state"]["attention"], "reminder");
                loop {
                    let update = raw_frame(&mut b).await;
                    if update["kind"] == "readStates" {
                        assert_eq!(state(&update["snapshot"], &thread)["revision"], saved["state"]["revision"]);
                        break;
                    }
                }
                let stale = change(&mut b, &thread, &first["revision"], "read").await;
                assert_eq!(stale["kind"], "changed");
                assert_eq!(stale["state"]["attention"], "reminder");
                b.close(None).await.unwrap();
            } else {
                let saved = change(&mut a, &thread, &first["revision"], "read").await;
                assert_eq!(saved["kind"], "saved");
                assert_eq!(saved["state"]["attention"], "read");
                let old_revision = saved["state"]["revision"].clone();
                a.send(Message::text(json!({"kind":"ask", "thread":thread, "id":"new", "prompt":"local failure", "model":""}).to_string())).await.unwrap();
                let mut terminal_projected = false;
                loop {
                    let event = raw_frame(&mut a).await;
                    if event["kind"] == "readStates" {
                        let current = state(&event["snapshot"], &thread);
                        if current["revision"]["terminal"] == "new" {
                            terminal_projected = true;
                            assert_eq!(current["attention"], "result");
                        }
                    }
                    if event["kind"] == "turn" && event["event"]["kind"] == "failed" {
                        assert!(terminal_projected); break;
                    }
                }
                let stale = change(&mut a, &thread, &old_revision, "read").await;
                assert_eq!(stale["kind"], "changed");
                assert_eq!(stale["state"]["revision"]["terminal"], "new");
                assert_eq!(round_trip(&mut a, json!({"kind":"delete","thread":thread})).await["removed"], true);
            }
            a.close(None).await.unwrap(); stop.send(()).unwrap(); serving.await.unwrap().unwrap();
        }
        let server = Server::open(profile.path()).await.unwrap();
        drop(server);
    }).await.unwrap();
}

#[cfg(windows)]
#[tokio::test]
async fn slow_receipt_save_does_not_block_stop_or_replay_after_disconnect() {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    const MARKER: &str = "ASSISTANT_READ_STATE_CHILD";
    if std::env::var(MARKER).as_deref() == Ok("stop-during-save") {
        time::timeout(Duration::from_secs(15), stop_during_save())
            .await
            .unwrap();
        return;
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    // Hold a genuine accepted gateway inference stream open until Stop cancels it.
    let gateway = tokio::spawn(async move {
        use runvil_host::client::{InferWireEvent, ModelsListResponse, ROUTE_INFER, ROUTE_MODELS};
        use runvil_types::{ModelCatalog, StreamBlockPosition, StreamDelta, StreamEvent};

        let app = axum::Router::new()
            .route(
                ROUTE_MODELS,
                axum::routing::get(|| async {
                    axum::Json(ModelsListResponse::from_catalog(&ModelCatalog::empty()))
                }),
            )
            .route(
                ROUTE_INFER,
                axum::routing::post(|| async {
                    let event = InferWireEvent::Event(StreamEvent::BlockDelta {
                        at: StreamBlockPosition {
                            message: 0,
                            block: 0,
                        },
                        piece: StreamDelta::Text("pending fixture".into()),
                    });
                    let data = serde_json::to_string(&event).unwrap();
                    axum::response::Sse::new(
                        futures_util::stream::once(async move {
                            Ok::<_, std::convert::Infallible>(
                                axum::response::sse::Event::default()
                                    .event(event.event_name())
                                    .data(data),
                            )
                        })
                        .chain(futures_util::stream::pending()),
                    )
                }),
            );
        axum::serve(listener, app).await.unwrap();
    });
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "read_state::slow_receipt_save_does_not_block_stop_or_replay_after_disconnect",
            "--nocapture",
        ])
        .env(MARKER, "stop-during-save")
        .env("RUNVIL_GATEWAY_URL", format!("http://{address}"))
        .env("RUNVIL_GATEWAY_TOKEN", "test-gateway-token")
        .env("NO_PROXY", "127.0.0.1,localhost")
        .env_remove("RUNVIL_RUN_DIR")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(0x0800_0000)
        .spawn()
        .unwrap();
    let finished = time::timeout(Duration::from_secs(25), async {
        loop {
            if child.try_wait().unwrap().is_some() {
                break;
            }
            time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    if finished.is_err() {
        let _ = child.kill();
    }
    let output = child.wait_with_output().unwrap();
    gateway.abort();
    let _ = gateway.await;
    assert!(finished.is_ok(), "owned child exceeded 25 seconds");
    assert!(
        output.status.success(),
        "child failed:\n{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}

#[cfg(windows)]
async fn stop_during_save() {
    use std::fs::File;
    use std::os::windows::fs::OpenOptionsExt;
    let profile = tempfile::tempdir().unwrap();
    let reminder = uuid::Uuid::new_v4().to_string();
    let active = uuid::Uuid::new_v4().to_string();
    seed(profile.path(), &reminder).await;
    let server = Server::open(profile.path()).await.unwrap();
    let origin = server.origin();
    let token = server.window_token();
    let address = origin.strip_prefix("http://").unwrap();
    let (stop, stopped) = oneshot::channel();
    let serving = tokio::spawn(server.serve(async move {
        let _ = stopped.await;
    }));
    let (mut socket, ready) = rejoin(address, &origin, json!({"token":token})).await;
    let original = state(&ready["readStates"], &reminder);
    let marked = change(&mut socket, &reminder, &original["revision"], "unread").await;
    assert_eq!(marked["kind"], "saved");
    socket.send(Message::text(json!({"kind":"ask","thread":active,"id":"pending",
        "prompt":"Remain pending until stopped", "model":"openrouter/openai/gpt-5.4-mini", "plugins":[]}).to_string())).await.unwrap();
    loop {
        let event = raw_frame(&mut socket).await;
        if event["kind"] == "turn" && event["key"]["thread"] == active {
            assert_ne!(
                event["event"]["kind"], "failed",
                "fixture must establish active inference: {event}"
            );
            if ["update", "preview"].contains(&event["event"]["kind"].as_str().unwrap()) {
                break;
            }
        }
    }
    let (mut observer, _) = rejoin(address, &origin, json!({"token":token})).await;
    let locked = File::options()
        .read(true)
        .share_mode(1)
        .open(profile.path().join("drafts.json"))
        .unwrap();
    let files_before = std::fs::read_dir(profile.path()).unwrap().count();
    socket
        .send(Message::text(
            json!({"kind":"setReadState","request":uuid::Uuid::new_v4().to_string(),
        "thread":reminder,"expected":marked["state"]["revision"],"operation":"read"})
            .to_string(),
        ))
        .await
        .unwrap();
    time::timeout(Duration::from_secs(2), async {
        while std::fs::read_dir(profile.path()).unwrap().count() == files_before {
            time::sleep(Duration::from_millis(1)).await;
        }
    })
    .await
    .unwrap();
    socket
        .send(Message::text(
            json!({"kind":"stop","key":{"thread":active,"id":"pending"}}).to_string(),
        ))
        .await
        .unwrap();
    loop {
        let event = raw_frame(&mut socket).await;
        assert_ne!(
            event["kind"], "readStateResult",
            "Stop must complete while replacement is blocked"
        );
        if event["kind"] == "turn" && event["event"]["kind"] == "stopped" {
            assert_eq!(event["key"]["thread"], active);
            break;
        }
    }
    // The lock is still held here. Losing the socket aborts its JoinSet waiter,
    // while the admitted writer operation must finish after lock release.
    socket.close(None).await.unwrap();
    drop(socket);
    drop(locked);
    let saved = loop {
        let event = raw_frame(&mut observer).await;
        if event["kind"] == "readStates" {
            let current = state(&event["snapshot"], &reminder);
            if current["attention"] == "read" {
                break current;
            }
        }
    };
    assert_ne!(
        saved["revision"]["edit"],
        marked["state"]["revision"]["edit"]
    );
    let (mut reconnected, ready) = rejoin(address, &origin, json!({"token":token})).await;
    assert_eq!(state(&ready["readStates"], &reminder), saved);
    reconnected.close(None).await.unwrap();
    observer.close(None).await.unwrap();
    stop.send(()).unwrap();
    serving.await.unwrap().unwrap();
}
