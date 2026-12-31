//! Receipt recovery retains text until the window can reconcile visible input.
use assistant_protocol::Appearance;

use super::*;

async fn history(socket: &mut Socket) -> Vec<Value> {
    let mut turns = Vec::new();
    loop {
        let event = frame(socket).await;
        if event["kind"] == "historyComplete" {
            return turns;
        }
        assert_eq!(event["kind"], "history");
        turns.push(event["turn"].clone());
    }
}

#[tokio::test]
async fn idle_text_receipts_survive_lost_editor_update_and_never_dispatch_on_reconnect() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let submission = uuid::Uuid::new_v4().to_string();
        let draft = json!({"thread":thread,"submission":submission,"text":"Follow-up preserved exactly"});
        let snapshot = json!({"items":[],"selected":null,"appearance":Appearance::default(),"chatSettings":[],"idleDrafts":[draft]});
        for pass in 0..3 {
            let server = Server::open(profile.path()).await.unwrap();
            let origin = server.origin();
            let token = server.window_token();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
            let hello = json!({"token":token,"history":true});
            let (mut socket, ready) = rejoin(address, &origin, hello.clone()).await;
            let turns = history(&mut socket).await;
            if pass == 0 {
                assert_eq!(turns, [] as [Value; 0]);
                assert_eq!(ready["idleDraftRecovery"], json!([]));
                // Whitespace selector fails locally after admission, with no provider call.
                assert_eq!(round_trip(&mut socket, json!({"kind":"ask","thread":thread,"id":"first","model":" ","prompt":"Original prompt"})).await["event"]["kind"], "failed");
                socket.send(Message::text(json!({"kind":"remember","drafts":snapshot}).to_string())).await.unwrap();
                assert!(round_trip(&mut socket, json!({"kind":"setArchive","thread":thread,"archived":false})).await["error"].is_null());
                let (mut restored, ready) = rejoin(address, &origin, hello.clone()).await;
                assert_eq!(ready["drafts"]["idleDrafts"], json!([draft]));
                assert_eq!(ready["idleDraftRecovery"], json!([{"thread":thread,"submission":submission,"state":"unused"}]));
                assert_eq!(history(&mut restored).await.len(), 1);
                assert_eq!(round_trip(&mut restored, json!({"kind":"ask","thread":thread,"id":submission,"model":" ","prompt":draft["text"]})).await["event"]["kind"], "failed");
                // Simulate losing the post-Send editor update: the old text stays on disk.
                let mut stale = snapshot.clone();
                stale["idleDrafts"][0]["text"] = "Old editor must not replace recovery text".into();
                socket.send(Message::text(json!({"kind":"remember","drafts":stale}).to_string())).await.unwrap();
                let (mut replay, ready) = rejoin(address, &origin, hello).await;
                assert_eq!(ready["drafts"]["idleDrafts"], json!([draft]));
                assert_eq!(ready["idleDraftRecovery"][0]["state"], "used");
                let replayed = history(&mut replay).await;
                assert_eq!(replayed.len(), 2);
                assert_eq!(replayed[1]["input"]["id"], submission);
                assert_eq!(replayed[1]["input"]["prompt"], draft["text"]);
                restored.close(None).await.unwrap();
                replay.close(None).await.unwrap();
            } else if pass == 1 {
                assert_eq!(turns.len(), 2, "reconnect and restart cannot admit additional turns");
                assert_eq!(ready["drafts"]["idleDrafts"], json!([draft]));
                assert_eq!(ready["idleDraftRecovery"][0]["state"], "used");
                assert_eq!(round_trip(&mut socket, json!({"kind":"delete","thread":thread})).await["removed"], true);
                socket.send(Message::text(json!({"kind":"remember","drafts":snapshot}).to_string())).await.unwrap();
                assert!(round_trip(&mut socket, json!({"kind":"setArchive","thread":thread,"archived":true})).await["error"].is_string());
            } else {
                assert_eq!(turns, [] as [Value; 0]);
                assert_eq!(ready["drafts"]["idleDrafts"], json!([]));
                assert_eq!(ready["idleDraftRecovery"], json!([]));
            }
            socket.close(None).await.unwrap();
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    }).await.unwrap();
}
