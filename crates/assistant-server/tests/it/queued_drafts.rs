//! Saved queue receipts are separate from consumption and editor authority.
use assistant_protocol::Appearance;

use super::*;

async fn write(socket: &mut Socket, message: Value) {
    socket
        .send(Message::text(message.to_string()))
        .await
        .unwrap();
}

#[tokio::test]
async fn queued_admission_and_editor_handoff_keep_both_orders_explicit() {
    time::timeout(Duration::from_secs(20), async {
        for admitted_first in [false, true] {
            let profile = tempfile::tempdir().unwrap();
            let server = Server::open(profile.path()).await.unwrap();
            let origin = server.origin();
            let token = server.window_token();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
            let thread = uuid::Uuid::new_v4().to_string();
            let id = uuid::Uuid::new_v4().to_string();
            let row = json!({"message":{"id":id,"text":"Waiting text","plugins":null},"reference":true});
            let saved = json!([{"thread":thread,"rows":[row]}]);
            let mut old = authenticated_window(address, &origin, &token).await;
            write(&mut old, json!({"kind":"remember","drafts":{
                "items":[],"selected":null,"appearance":Appearance::default(),
                "chatSettings":[],"idleDrafts":[],"queuedDrafts":saved,
            }})).await;
            round_trip(&mut old, json!({"kind":"listFolder","id":"saved","project":"missing","path":"/project"})).await;
            let ask = json!({"kind":"askQueued","input":{"thread":thread,"id":id,"model":" ","prompt":"Waiting text"},
                "remaining":{"text":"Newer composer","queue":[]}});
            if admitted_first {
                let failed = round_trip(&mut old, ask.clone()).await;
                assert_eq!(failed["event"]["message"], "Choose a model first.");
            }
            let (mut current, ready) = rejoin(address, &origin, json!({"token":token})).await;
            assert_eq!(ready["drafts"]["queuedDrafts"], saved);
            assert_eq!(ready["queuedDraftRecovery"], json!([{
                "thread":thread,"submission":id,"state":if admitted_first {"used"} else {"unused"},
            }]));
            let rejected = round_trip(&mut old, ask).await;
            assert_eq!(rejected["event"]["message"], "Another window owns these queued messages. Reconnect before sending them.");
            let rejected = round_trip(&mut old, json!({"kind":"steer","key":{"thread":thread,"id":id},"request":"late","text":"Old instruction"})).await;
            assert_eq!(rejected["kind"], "steerRejected");
            assert_eq!(rejected["message"], "Another window owns these queued messages. Reconnect before steering.");
            old.close(None).await.unwrap();
            current.close(None).await.unwrap();
            stop.send(()).unwrap();
            task.await.unwrap().unwrap();

            let server = Server::open(profile.path()).await.unwrap();
            let origin = server.origin();
            let token = server.window_token();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
            let (mut window, ready) = rejoin(address, &origin, json!({"token":token})).await;
            assert_eq!(ready["drafts"]["queuedDrafts"], saved);
            assert_eq!(ready["queuedDraftRecovery"][0]["state"], if admitted_first {"used"} else {"unused"});
            window.close(None).await.unwrap();
            stop.send(()).unwrap();
            task.await.unwrap().unwrap();
        }
    }).await.unwrap();
}
