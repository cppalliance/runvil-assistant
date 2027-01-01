//! Reopen the actual listener from one conversation journal per chat.
use super::*;

#[tokio::test]
async fn generation_limit_survives_saved_draft_and_failed_turn_restart_without_resubmission() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let draft_id = uuid::Uuid::new_v4().to_string();
        let draft = json!({"id":draft_id,"text":"Keep unsent","model":"local/chat","effort":null,
            "maxTokens":2048,"maxToolCalls":null,"chatInstructions":null,"plugins":null,"title":null,"project":null,"pinned":false});
        for launch in 0..2 {
            let server = Server::open(profile.path()).await.unwrap();
            let token = server.window_token();
            let origin = server.origin();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
            let (mut socket, ready) = rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["active"], json!([]));
            if launch == 0 {
                assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
                let failed = round_trip(&mut socket, json!({"kind":"ask","thread":thread,
                    "id":"submitted","model":" ","maxTokens":1024,"prompt":"Keep failed prompt"})).await;
                assert_eq!(failed["event"]["kind"], "failed");
                socket.send(Message::text(json!({"kind":"remember","drafts":{
                    "items":[draft.clone()],"selected":0,"appearance":assistant_protocol::Appearance::default()
                }}).to_string())).await.unwrap();
                // A subsequent command confirms receipt of the snapshot before closing.
                let folder = round_trip(&mut socket, json!({"kind":"listFolder",
                    "id":"receipt","project":"missing","path":"/project"})).await;
                assert_eq!(folder["kind"], "folder");
            } else {
                assert_eq!(ready["drafts"]["items"], json!([draft]));
                let history = frame(&mut socket).await;
                assert_eq!(history["kind"], "history");
                assert_eq!(history["turn"]["input"]["maxTokens"], 1024);
                assert_eq!(history["turn"]["input"]["prompt"], "Keep failed prompt");
                assert_eq!(history["turn"]["events"].as_array().unwrap().len(), 1);
                assert_eq!(history["turn"]["events"][0]["kind"], "failed");
                assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
            }
            socket.close(None).await.unwrap();
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    }).await.unwrap();
}

#[tokio::test]
async fn answer_reasons_survive_listener_restart_and_keyed_replay() {
    use assistant_journal::Journal;
    use assistant_protocol::{TurnEvent, TurnInput};

    time::timeout(Duration::from_secs(15), async {
        let discovery = EmptyCatalog::start().await;
        let profile = tempfile::tempdir().unwrap();
        let mut expected = std::collections::BTreeMap::new();
        for (id, partial, reason) in [("complete", false, Value::Null), ("limit", true, json!("tokenLimit")), ("filter", true, json!("contentFilter")), ("unspecified", true, Value::Null)] {
            let thread = uuid::Uuid::new_v4().to_string();
            let directory = profile.path().join("chats").join(&thread);
            std::fs::create_dir_all(&directory).unwrap();
            let journal = Journal::open_or_create(directory.join("journal.sqlite")).await.unwrap();
            let input = TurnInput { thread: thread.clone(), id: id.into(), prompt: "First".into(), model: "unavailable/model".into(), ..TurnInput::default() };
            let event = json!({"kind":"answer","id":id,"text":"Retained","partial":partial,"incompleteReason":reason,"elapsedMs":17,"tokens":null,"window":null});
            let mut recording = journal.admit(&input).await.unwrap();
            recording.event(&serde_json::from_value::<TurnEvent>(event.clone()).unwrap()).await.unwrap();
            drop(recording);
            journal.close().await.unwrap();
            expected.insert(thread, event);
        }
        for _ in 0..2 {
            let server = discovery.open_server(profile.path()).await;
            let origin = server.origin();
            let address = origin.strip_prefix("http://").unwrap();
            let token = server.window_token();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
            let (mut socket, ready) = rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["active"], json!([]));
            let mut histories = expected.clone();
            for _ in 0..expected.len() {
                let history = frame(&mut socket).await;
                assert_eq!(history["kind"], "history");
                let thread = history["turn"]["input"]["thread"].as_str().unwrap();
                let event = histories.remove(thread).unwrap();
                assert_eq!(history["turn"]["events"], json!([event]));
            }
            assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
            socket.close(None).await.unwrap();
            for (thread, event) in &expected {
                let key = json!({"thread":thread,"id":event["id"]});
                let (mut socket, _) = rejoin(address, &origin, json!({"token":token,"recover":[{"key":key,"seen":0,"restore":true}]})).await;
                assert_eq!(resumed(&mut socket).await["resume"]["through"], 1);
                assert_eq!(frame(&mut socket).await, json!({"kind":"turn","key":key,"event":event}));
                socket.close(None).await.unwrap();
            }
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    }).await.unwrap();
}

#[tokio::test]
async fn restart_discovers_completed_chats_without_browser_keys_and_deletes_independently() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let a = uuid::Uuid::new_v4().to_string();
        let b = uuid::Uuid::new_v4().to_string();
        for launch in 0..3 {
            let server = Server::open(profile.path()).await.unwrap();
            let token = server.window_token();
            let origin = server.origin();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
            let (mut socket, ready) = rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["approvalsDisabled"], false);
            let mut history = Vec::new();
            loop {
                let message = frame(&mut socket).await;
                if message["kind"] == "historyComplete" { break; }
                assert_eq!(message["kind"], "history");
                history.push(message["turn"]["input"]["thread"].as_str().unwrap().to_owned());
                assert_eq!(message["turn"]["events"][0]["kind"], "failed");
            }
            if launch == 0 {
                assert_eq!(history, [] as [String; 0]);
                for thread in [&a, &b] {
                    let reply=round_trip(&mut socket,json!({"kind":"ask","thread":thread,"id":"original","model":" ","prompt":"hello"})).await;
                    assert_eq!(reply["event"]["kind"],"failed");
                }
            } else {
                history.sort();
                let mut expected=if launch==1 {vec![a.clone(),b.clone()]} else {vec![b.clone()]};expected.sort();
                assert_eq!(history,expected);
                let duplicate=round_trip(&mut socket,json!({"kind":"ask","thread":b,"id":"original","model":" ","prompt":"hello"})).await;
                assert!(duplicate["event"]["message"].as_str().unwrap().contains("already"));
                if launch==1 {
                    assert_eq!(round_trip(&mut socket,json!({"kind":"delete","thread":a})).await["removed"],true);
                    assert_eq!(round_trip(&mut socket,json!({"kind":"delete","thread":a})).await["removed"],true);
                }
            }
            socket.close(None).await.unwrap();stop.send(()).unwrap();serving.await.unwrap().unwrap();
        }
    }).await.unwrap();
}

#[tokio::test]
async fn a_stale_recovery_key_does_not_hide_an_older_historical_turn() {
    time::timeout(Duration::from_secs(12), async {
        let server=Server::bind().await.unwrap();
        let origin=server.origin();let address=origin.strip_prefix("http://").unwrap();let token=server.window_token();
        let (stop,stopped)=oneshot::channel();let serving=tokio::spawn(server.serve(async move{let _=stopped.await;}));
        let (mut original,_)=rejoin(address,&origin,json!({"token":token})).await;
        for id in ["old","latest"] { let reply=round_trip(&mut original,json!({"kind":"ask","thread":"chat","id":id,"model":" ","prompt":"hello"})).await;assert_eq!(reply["event"]["kind"],"failed"); }
        let (mut restored,_)=rejoin(address,&origin,json!({"token":token,"history":true,"recover":[{"key":{"thread":"chat","id":"old"},"seen":0,"restore":true}]})).await;
        for id in ["old","latest"] {let event=frame(&mut restored).await;assert_eq!(event["kind"],"history");assert_eq!(event["turn"]["input"]["id"],id);}
        assert_eq!(frame(&mut restored).await["kind"],"historyComplete");
        let missing=frame(&mut restored).await;assert_eq!(missing["kind"],"resumed");assert!(missing["resume"].is_null());
        original.close(None).await.unwrap();restored.close(None).await.unwrap();stop.send(()).unwrap();serving.await.unwrap().unwrap();
    }).await.unwrap();
}
