//! Current saved guidance and immutable submitted captures have separate lives.
use assistant_protocol::Appearance;

use super::*;

#[tokio::test]
async fn failed_preference_save_does_not_erase_submitted_capture_or_restore_a_preference() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let exact = "  Guidance applied while saving is unavailable.\r\n";
        let path = profile.path().join("drafts.json");
        for pass in 0..2 {
            let server = Server::open(profile.path()).await.unwrap();
            let token = server.window_token();
            let origin = server.origin();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
            let (mut socket, ready) =
                rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["active"], json!([]));
            assert_eq!(ready["drafts"]["chatSettings"], json!([]));
            if pass == 0 {
                assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
                std::fs::create_dir(&path).unwrap();
                socket.send(Message::text(json!({"kind":"remember","drafts":{
                    "items":[],"selected":null,"appearance":Appearance::default(),
                    "chatSettings":[{"id":thread,"title":null,"pinned":false,"chatInstructions":exact}]
                }}).to_string())).await.unwrap();
                let storage = frame(&mut socket).await;
                assert_eq!(storage["kind"], "storage");
                assert_eq!(storage["unsaved"], true);
                let failed = round_trip(&mut socket, json!({"kind":"ask","thread":thread,
                    "id":"submitted","model":" ","prompt":"Keep my capture",
                    "chatInstructions":exact})).await;
                assert_eq!(failed["event"]["message"], "Choose a model first.");
            } else {
                let history = frame(&mut socket).await;
                assert_eq!(history["turn"]["input"]["chatInstructions"], exact);
                assert_eq!(history["turn"]["events"][0]["kind"], "failed");
                assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
            }
            socket.close(None).await.unwrap();
            stop.send(()).unwrap();
            let result = serving.await.unwrap();
            if pass == 0 {
                assert!(result.is_err(), "shutdown reports the failed preference save");
                std::fs::remove_dir(&path).unwrap();
            } else {
                result.unwrap();
            }
        }
    }).await.unwrap();
}

#[tokio::test]
async fn invalid_chat_instructions_reserve_no_identity_before_corrected_retry() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let key = json!({"thread":thread,"id":"correctable"});
        let directory = profile.path().join("chats").join(&thread);
        let exact = "  Keep explanations concise.\r\n用中文。\n";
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
                    "model":" ","prompt":"Inspect this project"});
                for invalid in [String::new(), " \t\r\n".into(), "é".repeat(32 * 1024 + 1)] {
                    ask["chatInstructions"] = invalid.into();
                    let rejected = round_trip(&mut socket, ask.clone()).await;
                    assert_eq!(rejected["key"], key);
                    assert_eq!(rejected["event"]["kind"], "failed");
                    assert_ne!(rejected["event"]["message"], "Choose a model first.");
                    assert!(!directory.exists());
                }
                socket.close(None).await.unwrap();
                let (mut recovered, ready) = rejoin(
                    address,
                    &origin,
                    json!({
                        "token":token,"recover":[{"key":key,"seen":0,"restore":true}]
                    }),
                )
                .await;
                assert_eq!(ready["active"], json!([]));
                let missing = resumed(&mut recovered).await;
                assert_eq!(missing["resume"], Value::Null);
                assert_eq!(missing["restore"], Value::Null);
                ask["chatInstructions"] = exact.into();
                let admitted = round_trip(&mut recovered, ask).await;
                assert_eq!(admitted["key"], key);
                assert_eq!(admitted["event"]["kind"], "failed");
                assert_eq!(admitted["event"]["message"], "Choose a model first.");
                assert!(directory.join("journal.sqlite").exists());
                recovered.close(None).await.unwrap();
            } else {
                assert_eq!(ready["drafts"]["chatSettings"], json!([]));
                let history = frame(&mut socket).await;
                assert_eq!(history["kind"], "history");
                assert_eq!(history["turn"]["input"]["chatInstructions"], exact);
                assert_eq!(history["turn"]["events"][0]["kind"], "failed");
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
async fn saved_current_guidance_can_change_and_clear_without_rewriting_turn_capture() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let captured = "  Captured when this turn started.\r\n";
        let replacement = "Use this for future turns.\n";
        for pass in 0..3 {
            let server = Server::open(profile.path()).await.unwrap();
            let token = server.window_token();
            let origin = server.origin();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
            let (mut socket, ready) =
                rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["active"], json!([]));
            if pass > 0 {
                let history = frame(&mut socket).await;
                assert_eq!(history["turn"]["input"]["chatInstructions"], captured);
                assert_eq!(history["turn"]["events"][0]["kind"], "failed");
            }
            assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
            if pass == 0 {
                let failed = round_trip(&mut socket, json!({"kind":"ask","thread":thread,
                    "id":"first","model":" ","prompt":"Keep this capture",
                    "chatInstructions":captured})).await;
                assert_eq!(failed["event"]["message"], "Choose a model first.");
            } else if pass == 1 {
                assert_eq!(ready["drafts"]["chatSettings"][0]["chatInstructions"], replacement);
            } else {
                // An absent current setting cannot be inferred from the old capture.
                assert_eq!(ready["drafts"]["chatSettings"], json!([]));
            }
            if pass < 2 {
                let preference = if pass == 0 { json!(replacement) } else { Value::Null };
                let snapshot = json!({"items":[],"selected":null,"appearance":Appearance::default(),
                    "chatSettings":[{"id":thread,"title":null,"pinned":false,"chatInstructions":preference}]});
                socket.send(Message::text(json!({"kind":"remember","drafts":snapshot}).to_string())).await.unwrap();
                // Order snapshot admission before shutdown flushes the writer.
                assert!(round_trip(&mut socket, json!({"kind":"setArchive","thread":thread,"archived":false})).await["error"].is_null());
            }
            socket.close(None).await.unwrap();
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    }).await.unwrap();
}

#[tokio::test]
async fn instruction_only_draft_survives_restart_and_invalid_updates_leave_it_intact() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let exact = "  Use small examples.\n";
        for pass in 0..2 {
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
            if pass == 0 {
                let mut snapshot = json!({"items":[{"id":thread,"text":"","model":"test",
                    "pinned":false,"chatInstructions":exact}],"selected":0,
                    "appearance":Appearance::default()});
                socket
                    .send(Message::text(
                        json!({"kind":"remember","drafts":snapshot}).to_string(),
                    ))
                    .await
                    .unwrap();
                assert!(
                    round_trip(
                        &mut socket,
                        json!({"kind":"setArchive","thread":thread,"archived":true})
                    )
                    .await["error"]
                        .is_string()
                );
                for invalid in [" \n".to_string(), "x".repeat(64 * 1024 + 1)] {
                    snapshot["items"][0]["chatInstructions"] = invalid.into();
                    socket
                        .send(Message::text(
                            json!({"kind":"remember","drafts":snapshot}).to_string(),
                        ))
                        .await
                        .unwrap();
                    assert!(
                        round_trip(
                            &mut socket,
                            json!({"kind":"setArchive","thread":thread,"archived":true})
                        )
                        .await["error"]
                            .is_string()
                    );
                }
            } else {
                assert_eq!(ready["drafts"]["items"][0]["id"], thread);
                assert_eq!(ready["drafts"]["items"][0]["text"], "");
                assert_eq!(ready["drafts"]["items"][0]["chatInstructions"], exact);
            }
            assert!(!profile.path().join("chats").join(&thread).exists());
            socket.close(None).await.unwrap();
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    })
    .await
    .unwrap();
}
