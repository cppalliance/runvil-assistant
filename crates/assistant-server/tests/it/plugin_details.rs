//! Metadata browsing uses the existing listener without changing chat authority.
use super::*;

async fn write(socket: &mut Socket, value: Value) {
    socket.send(Message::text(value.to_string())).await.unwrap();
}

#[tokio::test]
async fn inspected_metadata_matches_its_bounded_domain_projection_and_keeps_selection() {
    time::timeout(Duration::from_secs(20), async {
        let server = Server::bind().await.unwrap();
        let origin = server.origin();
        let token = server.window_token();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
        let (mut socket, ready) = rejoin(address, &origin, json!({"token":token})).await;
        let thread = uuid::Uuid::new_v4().to_string();
        let draft = json!({"id":thread,"model":" ","text":"Keep draft","pinned":false,"plugins":[],"title":null,"effort":null,"maxTokens":null,"maxToolCalls":null,"chatInstructions":null,"project":null});
        write(&mut socket, json!({"kind":"remember","drafts":{"items":[draft.clone()],"selected":0,"appearance":assistant_protocol::Appearance::default()}})).await;
        for installed in ready["plugins"].as_array().unwrap() {
            let name = installed["name"].as_str().unwrap();
            let id = uuid::Uuid::new_v4().to_string();
            let event = round_trip(&mut socket, json!({"kind":"inspectPlugin","id":id,"name":name})).await;
            assert_eq!(event["kind"], "pluginDetails");
            assert_eq!(event["id"], id);
            assert_eq!(event["name"], name);
            assert_eq!(event["result"]["kind"], "ready");
            let expected = assistant_plugins::inspect_plugin(name.to_owned()).await.unwrap();
            let serialized = serde_json::to_value(expected).unwrap();
            assert_eq!(event["result"]["plugin"], serialized);
            assert!(serde_json::to_vec(&serialized).unwrap().len() <= 256 * 1024);
            assert_eq!(event["result"]["plugin"]["version"], installed["version"]);
        }
        let missing = round_trip(&mut socket, json!({"kind":"inspectPlugin","id":uuid::Uuid::new_v4().to_string(),"name":"not-installed"})).await;
        assert_eq!(missing["result"], json!({"kind":"failed","error":"notFound"}));
        let (mut peer, after) = rejoin(address,&origin,json!({"token":token})).await;
        assert_eq!(after["drafts"]["items"][0], draft);
        assert_eq!(after["approvalsDisabled"], false);
        assert_eq!(after["active"], json!([]));
        assert_eq!(after["plugins"], ready["plugins"]);
        peer.close(None).await.unwrap();
        socket.close(None).await.unwrap();
        stop.send(()).unwrap(); task.await.unwrap().unwrap();
    }).await.unwrap();
}

#[tokio::test]
async fn superseded_cancel_does_not_cancel_new_details_or_other_window_commands() {
    time::timeout(Duration::from_secs(20), async {
        let server = Server::bind().await.unwrap();
        let origin = server.origin();
        let token = server.window_token();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move {
            let _ = stopped.await;
        }));
        let (mut socket, ready) = rejoin(address, &origin, json!({"token":token})).await;
        let name = ready["plugins"][0]["name"].as_str().unwrap();
        let old = uuid::Uuid::new_v4().to_string();
        let current = uuid::Uuid::new_v4().to_string();
        write(
            &mut socket,
            json!({"kind":"inspectPlugin","id":old,"name":name}),
        )
        .await;
        write(
            &mut socket,
            json!({"kind":"inspectPlugin","id":current,"name":name}),
        )
        .await;
        write(
            &mut socket,
            json!({"kind":"cancelPluginInspection","id":old}),
        )
        .await;
        write(
            &mut socket,
            json!({"kind":"listFolder","id":"folder","project":"missing","path":"/project"}),
        )
        .await;
        let mut details = false;
        let mut folder = false;
        while !details || !folder {
            let event = frame(&mut socket).await;
            if event["kind"] == "folder" {
                folder = true;
            } else {
                assert_eq!(event["kind"], "pluginDetails");
                if event["id"] == current {
                    assert_eq!(event["name"], name);
                    assert_eq!(event["result"]["kind"], "ready");
                    details = true;
                } else {
                    assert_eq!(event["id"], old);
                }
            }
        }
        // Cancellation may race an already delivered result; it never grants consent or admits a turn.
        let canceled = uuid::Uuid::new_v4().to_string();
        write(
            &mut socket,
            json!({"kind":"inspectPlugin","id":canceled,"name":name}),
        )
        .await;
        write(
            &mut socket,
            json!({"kind":"cancelPluginInspection","id":canceled}),
        )
        .await;
        write(
            &mut socket,
            json!({"kind":"ask","thread":"independent","id":"rejected","model":" ","prompt":""}),
        )
        .await;
        loop {
            let event = frame(&mut socket).await;
            if event["kind"] == "turn" {
                assert_eq!(
                    event["key"],
                    json!({"thread":"independent","id":"rejected"})
                );
                assert_eq!(event["event"]["kind"], "failed");
                break;
            }
            assert_eq!(event["kind"], "pluginDetails");
            assert_eq!(event["id"], canceled);
        }
        let (mut peer, after) = rejoin(address, &origin, json!({"token":token})).await;
        assert_eq!(after["approvalsDisabled"], false);
        peer.close(None).await.unwrap();
        socket.close(None).await.unwrap();
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}
