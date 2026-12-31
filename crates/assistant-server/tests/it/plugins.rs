//! Installed metadata and selections cross the real listener without discovery.
use super::*;

#[tokio::test]
async fn installed_catalog_and_explicit_selection_survive_drafts_reconnect_and_restart() {
    time::timeout(Duration::from_secs(20), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        for launch in 0..2 {
            let server = Server::open(profile.path()).await.unwrap();
            let token = server.window_token();
            let origin = server.origin();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
            let (mut socket, ready) = rejoin(address, &origin, json!({"token":token,"history":launch==1})).await;
            let expected: Vec<_> = assistant_plugins::installed_plugins().into_iter().map(|plugin|
                json!({"name":plugin.name(),"version":plugin.version()})).collect();
            assert_eq!(ready["plugins"], json!(expected));
            assert_ne!(expected.len(), 0);
            if launch == 0 {
                let key = json!({"thread":thread,"id":"captured"});
                let queue = json!([{"id":"next","text":"Next","plugins":[expected[0]["name"]]}]);
                // Blank input rejects locally, so this needs no model, network or approval.
                let result = round_trip(&mut socket,json!({"kind":"askQueued","input":{"thread":thread,"id":"captured","model":" ","prompt":"","plugins":[]},"remaining":{"text":"draft","queue":queue}})).await;
                assert_eq!(result["event"]["kind"], "failed");
                let draft = json!({"id":thread,"model":" ","text":"draft","pinned":false,"plugins":[],"title":null,"effort":null,"project":null});
                socket.send(Message::text(json!({"kind":"remember","drafts":{"items":[draft],"selected":0,"appearance":assistant_protocol::Appearance::default()}}).to_string())).await.unwrap();
                assert_eq!(round_trip(&mut socket,json!({"kind":"listFolder","id":"fence","project":"missing","path":"/project"})).await["kind"],"folder");
                let (mut restored, ready) = rejoin(address,&origin,json!({"token":token,"recover":[{"key":key,"seen":0,"restore":true}]})).await;
                assert_eq!(ready["drafts"]["items"][0]["plugins"],json!([]));
                let replay = resumed(&mut restored).await;
                assert_eq!(replay["restore"]["input"]["plugins"],json!([]));
                assert_eq!(replay["restore"]["queue"],queue);
                assert_eq!(frame(&mut restored).await,result);
                restored.close(None).await.unwrap();
            } else {
                assert_eq!(ready["drafts"]["items"][0]["plugins"],json!([]));
                let history = frame(&mut socket).await;
                assert_eq!(history["kind"],"history");
                assert_eq!(history["turn"]["input"]["plugins"],json!([]));
                assert_eq!(frame(&mut socket).await["kind"],"historyComplete");
            }
            socket.close(None).await.unwrap();
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    }).await.unwrap();
}
