//! A rejected queued submission keeps its saved text and unused identity.
use super::*;

#[tokio::test]
async fn invalid_queued_tool_limit_preserves_saved_rows_until_explicit_corrected_retry() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let id = uuid::Uuid::new_v4().to_string();
        let next = json!({"id":uuid::Uuid::new_v4().to_string(),"text":"Next queued instruction","plugins":null});
        let saved = json!([{"thread":thread,"rows":[
            {"message":{"id":id,"text":"Queued head","plugins":null},"reference":true},
            {"message":next,"reference":false}
        ]}]);
        let idle = json!([{"thread":thread,"submission":uuid::Uuid::new_v4().to_string(),"text":"Separate composer"}]);
        let key = json!({"thread":thread,"id":id});
        let server = Server::open(profile.path()).await.unwrap();
        let token = server.window_token();
        let origin = server.origin();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
        let (mut socket, _) = rejoin(address, &origin, json!({"token":token})).await;
        socket.send(Message::text(json!({"kind":"remember","drafts":{
            "items":[],"selected":null,"appearance":assistant_protocol::Appearance::default(),
            "idleDrafts":idle,"queuedDrafts":saved
        }}).to_string())).await.unwrap();
        assert_eq!(round_trip(&mut socket, json!({"kind":"listFolder","id":"fence",
            "project":"missing","path":"/project"})).await["kind"], "folder");
        let mut ask = json!({"kind":"askQueued","input":{"thread":thread,"id":id,
            "model":" ","prompt":"Queued head","maxToolCalls":65},
            "remaining":{"text":"Separate composer","queue":[next]}});
        let rejected = round_trip(&mut socket, ask.clone()).await;
        assert_eq!(rejected["key"], key);
        assert_eq!(rejected["event"]["message"], "Choose a tool-call limit from 1 to 64.");
        assert!(!profile.path().join("chats").join(&thread).exists());
        socket.close(None).await.unwrap();

        let (mut socket, ready) = rejoin(address, &origin, json!({"token":token,
            "recover":[{"key":key,"seen":0,"restore":true}]})).await;
        assert_eq!(ready["drafts"]["queuedDrafts"], saved);
        assert_eq!(ready["drafts"]["idleDrafts"], idle);
        assert_eq!(ready["queuedDraftRecovery"], json!([
            {"thread":thread,"submission":id,"state":"unused"},
            {"thread":thread,"submission":next["id"],"state":"unused"}
        ]));
        let missing = resumed(&mut socket).await;
        assert_eq!(missing["resume"], Value::Null);
        assert_eq!(missing["restore"], Value::Null);
        ask["input"]["maxToolCalls"] = json!(4);
        let admitted = round_trip(&mut socket, ask).await;
        assert_eq!(admitted["key"], key);
        assert_eq!(admitted["event"]["message"], "Choose a model first.");
        socket.close(None).await.unwrap();
        let (mut socket, _) = rejoin(address, &origin, json!({"token":token,
            "recover":[{"key":key,"seen":0,"restore":true}]})).await;
        let restored = resumed(&mut socket).await;
        assert_eq!(restored["restore"]["followUp"], "Separate composer");
        assert_eq!(restored["restore"]["queue"], json!([next]));
        assert_eq!(frame(&mut socket).await, admitted);
        socket.close(None).await.unwrap();
        stop.send(()).unwrap();
        serving.await.unwrap().unwrap();

        // Restart only replays the explicitly corrected submission; the later
        // row remains unused and recovery does not automatically submit it.
        let server = Server::open(profile.path()).await.unwrap();
        let token = server.window_token();
        let origin = server.origin();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
        let (mut socket, ready) = rejoin(address, &origin, json!({"token":token,"history":true,
            "recover":[{"key":key,"seen":0,"restore":true}]})).await;
        assert_eq!(ready["active"], json!([]));
        assert_eq!(ready["drafts"]["queuedDrafts"], saved);
        assert_eq!(ready["drafts"]["idleDrafts"], idle);
        assert_eq!(ready["queuedDraftRecovery"], json!([
            {"thread":thread,"submission":id,"state":"used"},
            {"thread":thread,"submission":next["id"],"state":"unused"}
        ]));
        assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
        let restored = resumed(&mut socket).await;
        assert_eq!(restored["resume"]["through"], 1);
        assert_eq!(restored["restore"]["input"]["maxToolCalls"], 4);
        // Cold recovery gets unsent text from the durable draft snapshots
        // checked above, rather than the expired live FollowUp snapshot.
        assert_eq!(restored["restore"]["followUp"], "");
        assert_eq!(restored["restore"]["queue"], json!([]));
        assert_eq!(frame(&mut socket).await, admitted);
        socket.close(None).await.unwrap();
        stop.send(()).unwrap();
        serving.await.unwrap().unwrap();
    }).await.unwrap();
}
