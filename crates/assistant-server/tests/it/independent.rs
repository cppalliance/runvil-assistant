//! Exercise chat-local identities and independent recovery over the real listener.

use super::*;

async fn write(socket: &mut Socket, message: Value) {
    socket
        .send(Message::text(message.to_string()))
        .await
        .unwrap();
}

async fn remember(socket: &mut Socket, key: &Value, text: &str) {
    write(
        socket,
        json!({"kind":"rememberFollowUp", "key":key, "text":text, "queue":[]}),
    )
    .await;
}

fn recovery(thread: &str, seen: u32) -> Value {
    json!({"key":{"thread":thread,"id":"shared"},"seen":seen,"restore":true})
}

#[tokio::test]
async fn same_turn_id_in_two_chats_replays_and_edits_independently() {
    time::timeout(Duration::from_secs(12), async {
        let server = Server::bind().await.unwrap();
        let token = server.window_token();
        let origin = server.origin();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let (mut old, _) = rejoin(address, &origin, json!({"token":token})).await;
        // Both admissions precede reading either result. Blank models fail locally;
        // overlapping inference and approval waits are covered by desktop fixtures.
        for thread in ["a", "b"] {
            write(&mut old, json!({"kind":"askQueued",
                "input":{"thread":thread,"id":"shared","model":" ","prompt":thread},
                "remaining":{"text":format!("draft {thread}"),"queue":[]}
            })).await;
        }
        let mut originals = std::collections::BTreeMap::new();
        for _ in 0..2 {
            let event = frame(&mut old).await;
            assert_eq!(event["kind"], "turn");
            assert_eq!(event["key"]["id"], "shared");
            assert_eq!(event["event"]["id"], "shared");
            assert_eq!(event["event"]["kind"], "failed");
            originals.insert(event["key"]["thread"].as_str().unwrap().to_owned(), event);
        }
        assert_eq!(originals.len(), 2);
        let a = json!({"thread":"a","id":"shared"});
        let b = json!({"thread":"b","id":"shared"});
        remember(&mut old, &a, "edited a").await;
        remember(&mut old, &b, "edited b").await;
        let stale = json!({"thread":"a","id":"stale"});
        remember(&mut old, &stale, "must not overwrite").await;
        write(&mut old, json!({"kind":"stop","key":stale})).await;
        write(&mut old, json!({"kind":"decide","key":stale,"step":1,"request":1,"decision":"disableApprovals"})).await;
        let rejected = round_trip(&mut old, json!({
            "kind":"steer","key":stale,"request":"instruction","text":"Wait"
        })).await;
        assert_eq!(rejected["kind"], "steerRejected");
        assert_eq!(rejected["key"], stale);

        // An impossible cursor for A never consumes B's replay or closes it.
        let hello = json!({"token":token,"recover":[recovery("a",99), recovery("b",0)]});
        let (mut cursor_check, _) = rejoin(address, &origin, hello).await;
        assert!(resumed(&mut cursor_check).await["resume"].is_null());
        assert_eq!(resumed(&mut cursor_check).await["key"], b);
        assert_eq!(frame(&mut cursor_check).await, originals["b"]);
        cursor_check.close(None).await.unwrap();

        let hello = json!({"token":token,"recover":[recovery("b",0), recovery("missing",0), recovery("a",0)]});
        let (mut current, ready) = rejoin(address, &origin, hello).await;
        assert_eq!(ready["approvalsDisabled"], false);
        assert!(ready.get("resume").is_none());
        // All three explicit results must arrive before replay, including missing.
        for thread in ["b", "missing", "a"] {
            let event = resumed(&mut current).await;
            assert_eq!(event["key"], json!({"thread":thread,"id":"shared"}));
            if thread == "missing" {
                assert_eq!(event["resume"], Value::Null);
                assert_eq!(event["restore"], Value::Null);
            } else {
                assert_eq!(event["resume"]["through"], 1);
                assert_eq!(event["restore"]["input"]["thread"], thread);
                assert_eq!(event["restore"]["followUp"], format!("edited {thread}"));
            }
        }
        // Journal reads complete independently; only each chat's event order is fixed.
        let mut replays = originals.clone();
        for _ in 0..2 {
            let event = frame(&mut current).await;
            let thread = event["key"]["thread"].as_str().unwrap();
            assert_eq!(replays.remove(thread).as_ref(), Some(&event));
        }
        assert!(replays.is_empty());
        // Terminal delivery retains each independent writer; old window leases
        // cannot overwrite either one, and deleting A does not drop B's writer.
        remember(&mut current, &b, "new b").await;
        remember(&mut old, &b, "stale b").await;
        let fence = json!({"kind":"steer","key":stale,"request":"fence","text":"Wait"});
        assert_eq!(round_trip(&mut old, fence).await["kind"], "steerRejected");
        assert_eq!(round_trip(&mut current, json!({"kind":"delete","thread":"a"})).await["removed"], true);
        remember(&mut current, &b, "after deleting a").await;
        let fence = json!({"kind":"steer","key":stale,"request":"fence","text":"Wait"});
        assert_eq!(round_trip(&mut current, fence).await["kind"], "steerRejected");
        let hello = json!({"token":token,"recover":[recovery("a",0), recovery("b",0)]});
        let (mut last, _) = rejoin(address, &origin, hello).await;
        assert!(resumed(&mut last).await["resume"].is_null());
        let available = resumed(&mut last).await;
        assert_eq!(available["key"], b);
        assert_eq!(available["restore"]["followUp"], "after deleting a");
        assert_eq!(frame(&mut last).await, originals["b"]);

        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    }).await.unwrap();
}

#[tokio::test]
async fn recovery_is_bounded_and_rejects_ambiguous_chats_as_a_unit() {
    use assistant_protocol::MAX_RECOVERED_CHATS;
    time::timeout(Duration::from_secs(12), async {
        let server = Server::bind().await.unwrap();
        let token = server.window_token();
        let origin = server.origin();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let mut request = format!("ws://{address}/socket")
            .into_client_request()
            .unwrap();
        request
            .headers_mut()
            .insert("origin", origin.parse().unwrap());
        let maximum = (0..MAX_RECOVERED_CHATS)
            .map(|index| {
                // Even worst-case JSON escaping of valid64-byte IDs fits the handshake.
                let thread = format!("{}{index:02}", "\0".repeat(62));
                json!({"key":{"thread":thread,"id":"\0".repeat(64)},"seen":u32::MAX,"restore":true})
            })
            .collect::<Vec<_>>();
        let mut over = maximum.clone();
        over.push(recovery("extra", 0));
        for recover in [
            json!(over),
            json!([recovery("a", 0), recovery("a", 1)]),
            json!([{"key":{"thread":"","id":"turn"}}]),
            json!([{"key":{"thread":"a","id":"x".repeat(65)}}]),
        ] {
            let (mut socket, _) = tokio_tungstenite::connect_async(request.clone())
                .await
                .unwrap();
            write(&mut socket, json!({"token":token,"recover":recover})).await;
            assert!(matches!(socket.next().await, Some(Ok(Message::Close(_)))));
        }
        let (mut socket, _) =
            rejoin(address, &origin, json!({"token":token,"recover":maximum})).await;
        for item in &maximum {
            let event = resumed(&mut socket).await;
            assert_eq!(event["key"], item["key"]);
            assert!(event["resume"].is_null());
        }
        // The maximum-size valid request leaves the authenticated socket usable.
        let answer = round_trip(&mut socket, json!({"kind":"delete","thread":"absent"})).await;
        assert_eq!(answer["removed"], true);
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}
