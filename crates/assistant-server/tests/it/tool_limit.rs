//! Tool-call choices cross the listener before admission and survive restoration.
use super::*;

#[tokio::test]
async fn rejected_tool_limit_reserves_no_journal_or_identity_before_corrected_retry() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let key = json!({"thread":thread,"id":"correctable"});
        let directory = profile.path().join("chats").join(&thread);
        let mut admitted = Value::Null;
        for launch in 0..2 {
            let server = Server::open(profile.path()).await.unwrap();
            let token = server.window_token();
            let origin = server.origin();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move {
                let _ = stopped.await;
            }));
            let (mut socket, ready) =
                rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["active"], json!([]));
            if launch == 0 {
                assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
                let mut ask = json!({"kind":"ask","thread":thread,"id":"correctable",
                    "model":" ","prompt":"Inspect this project","maxToolCalls":65});
                let rejected = round_trip(&mut socket, ask.clone()).await;
                assert_eq!(rejected["kind"], "turn");
                assert_eq!(rejected["key"], key);
                assert_eq!(rejected["event"]["kind"], "failed");
                assert_eq!(
                    rejected["event"]["message"],
                    "Choose a tool-call limit from 1 to 64."
                );
                assert!(!directory.exists());
                socket.close(None).await.unwrap();

                // Recovery has no admitted input or event to replay for this ID.
                let (mut recovered, ready) = rejoin(
                    address,
                    &origin,
                    json!({
                        "token":token,"history":true,
                        "recover":[{"key":key,"seen":0,"restore":true}]
                    }),
                )
                .await;
                assert_eq!(ready["active"], json!([]));
                assert_eq!(frame(&mut recovered).await["kind"], "historyComplete");
                let missing = resumed(&mut recovered).await;
                assert_eq!(missing["resume"], Value::Null);
                assert_eq!(missing["restore"], Value::Null);

                // Reuse the exact ID explicitly after correcting the override.
                // A blank model then fails after admission, without inference.
                ask["maxToolCalls"] = json!(4);
                admitted = round_trip(&mut recovered, ask).await;
                assert_eq!(admitted["key"], key);
                assert_eq!(admitted["event"]["kind"], "failed");
                assert_eq!(admitted["event"]["message"], "Choose a model first.");
                assert!(directory.join("journal.sqlite").exists());
                recovered.close(None).await.unwrap();
            } else {
                let history = frame(&mut socket).await;
                assert_eq!(history["kind"], "history");
                assert_eq!(history["turn"]["input"]["thread"], thread);
                assert_eq!(history["turn"]["input"]["id"], "correctable");
                assert_eq!(history["turn"]["input"]["maxToolCalls"], 4);
                assert_eq!(history["turn"]["events"], json!([admitted["event"]]));
                assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
                socket.close(None).await.unwrap();
            }
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn default_and_exact_tool_limits_survive_restart_and_keyed_recovery() {
    time::timeout(Duration::from_secs(20), async {
        let discovery = EmptyCatalog::start().await;
        let profile = tempfile::tempdir().unwrap();
        let cases: Vec<_> = [
            None,
            Some(Value::Null),
            Some(json!(1)),
            Some(json!(4)),
            Some(json!(64)),
        ]
        .into_iter()
        .map(|limit| (uuid::Uuid::new_v4().to_string(), limit))
        .collect();
        for launch in 0..2 {
            let server = discovery.open_server(profile.path()).await;
            let token = server.window_token();
            let origin = server.origin();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move {
                let _ = stopped.await;
            }));
            let (mut socket, ready) =
                rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["active"], json!([]));
            if launch == 0 {
                assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
                for (thread, limit) in &cases {
                    let mut ask = json!({"kind":"ask","thread":thread,"id":"submitted",
                        "model":" ","prompt":"Keep this input"});
                    if let Some(limit) = limit {
                        ask["maxToolCalls"] = limit.clone();
                    }
                    let result = round_trip(&mut socket, ask).await;
                    assert_eq!(result["event"]["kind"], "failed");
                    assert_eq!(result["event"]["message"], "Choose a model first.");
                }
            } else {
                let mut expected: std::collections::BTreeMap<_, _> = cases
                    .iter()
                    .map(|(thread, limit)| (thread.clone(), limit.clone().unwrap_or(Value::Null)))
                    .collect();
                for _ in &cases {
                    let history = frame(&mut socket).await;
                    assert_eq!(history["kind"], "history");
                    let input = &history["turn"]["input"];
                    let limit = expected.remove(input["thread"].as_str().unwrap()).unwrap();
                    assert_eq!(input["maxToolCalls"], limit);
                    assert_eq!(input["prompt"], "Keep this input");
                    assert_eq!(history["turn"]["events"].as_array().unwrap().len(), 1);
                    assert_eq!(
                        history["turn"]["events"][0]["message"],
                        "Choose a model first."
                    );
                }
                assert!(expected.is_empty());
                assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
            }
            socket.close(None).await.unwrap();
            for (thread, limit) in &cases {
                let key = json!({"thread":thread,"id":"submitted"});
                let (mut socket, ready) = rejoin(
                    address,
                    &origin,
                    json!({
                        "token":token,"recover":[{"key":key,"seen":0,"restore":true}]
                    }),
                )
                .await;
                assert_eq!(ready["active"], json!([]));
                let restored = resumed(&mut socket).await;
                assert_eq!(restored["resume"]["through"], 1);
                assert_eq!(
                    restored["restore"]["input"]["maxToolCalls"],
                    limit.clone().unwrap_or(Value::Null)
                );
                let terminal = frame(&mut socket).await;
                assert_eq!(terminal["key"], key);
                assert_eq!(terminal["event"]["kind"], "failed");
                assert_eq!(terminal["event"]["message"], "Choose a model first.");
                socket.close(None).await.unwrap();
            }
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn saved_unsent_drafts_preserve_default_and_explicit_tool_limits() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let drafts: Vec<_> = [Value::Null, json!(1), json!(4), json!(64)].into_iter()
            .map(|limit| json!({"id":uuid::Uuid::new_v4().to_string(),"text":"Keep unsent",
                "model":"local/chat","effort":null,"maxTokens":null,"maxToolCalls":limit,"chatInstructions":null,
                "plugins":null,"title":null,"project":null,"pinned":false}))
            .collect();
        for launch in 0..2 {
            let server = Server::open(profile.path()).await.unwrap();
            let token = server.window_token();
            let origin = server.origin();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move {
                let _ = stopped.await;
            }));
            let (mut socket, ready) =
                rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["active"], json!([]));
            assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
            if launch == 0 {
                socket.send(Message::text(json!({"kind":"remember","drafts":{
                    "items":drafts,"selected":2,"appearance":assistant_protocol::Appearance::default()
                }}).to_string())).await.unwrap();
                let fence = round_trip(&mut socket, json!({"kind":"listFolder",
                    "id":"saved","project":"missing","path":"/project"})).await;
                assert_eq!(fence["kind"], "folder");
            } else {
                assert_eq!(ready["drafts"]["items"], json!(drafts));
                assert_eq!(ready["drafts"]["selected"], 2);
            }
            socket.close(None).await.unwrap();
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
        let saved: Value = serde_json::from_slice(
            &std::fs::read(profile.path().join("drafts.json")).unwrap(),
        ).unwrap();
        assert_eq!(saved["items"], json!(drafts));
    })
    .await
    .unwrap();
}
