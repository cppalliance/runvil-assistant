//! Archive membership is app metadata, independent of journal replay and drafts.
use assistant_journal::Journal;
use assistant_protocol::{Appearance, TurnEvent, TurnInput};

use super::*;

#[tokio::test]
async fn archive_retry_restart_restore_and_delete_keep_history_authoritative() {
    time::timeout(Duration::from_secs(15), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let directory = profile.path().join("chats").join(&thread);
        std::fs::create_dir_all(&directory).unwrap();
        let journal = Journal::open_or_create(directory.join("journal.sqlite")).await.unwrap();
        let input = TurnInput { thread: thread.clone(), id: "old".into(),
            prompt: "Retained request".into(), ..TurnInput::default() };
        let mut recording = journal.admit(&input).await.unwrap();
        recording.event(&TurnEvent::Stopped { id: input.id.clone() }).await.unwrap();
        drop(recording);
        journal.close().await.unwrap();

        for pass in 0..3 {
            let server = Server::open(profile.path()).await.unwrap();
            let origin = server.origin();
            let token = server.window_token();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
            let (mut socket, ready) = rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["archivedThreads"], if pass == 1 { json!([thread]) } else { json!([]) });
            if pass < 2 {
                let historical = frame(&mut socket).await;
                assert_eq!(historical["kind"], "history");
                assert_eq!(historical["turn"]["input"]["prompt"], "Retained request");
                assert_eq!(historical["turn"]["events"][0]["kind"], "stopped");
            }
            assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
            if pass == 0 {
                let request = json!({"kind":"setArchive","thread":thread,"archived":true});
                let expected = json!({"kind":"archiveResult","thread":thread,"archived":true,"error":null});
                assert_eq!(round_trip(&mut socket, request.clone()).await, expected);
                // A normal late snapshot cannot undo the independent membership.
                socket.send(Message::text(json!({"kind":"remember","drafts":{
                    "items":[],"selected":null,"appearance":Appearance::default()
                }}).to_string())).await.unwrap();
                assert_eq!(round_trip(&mut socket, request.clone()).await, expected);
                let rejected = round_trip(&mut socket, json!({"kind":"ask","thread":thread,
                    "id":"must-not-admit","model":"unavailable/model","prompt":"Do not dispatch"})).await;
                assert_eq!(rejected["event"]["message"], "Restore this chat before sending another message.");
                let (mut current, ready) = rejoin(address, &origin, json!({"token":token})).await;
                assert_eq!(ready["archivedThreads"], json!([thread]));
                let stale = round_trip(&mut socket, json!({"kind":"setArchive","thread":thread,"archived":false})).await;
                assert!(stale["error"].as_str().unwrap().contains("Reconnect"));
                assert_eq!(round_trip(&mut current, request).await, expected);
                current.close(None).await.unwrap();
            } else if pass == 1 {
                let restored = round_trip(&mut socket, json!({"kind":"setArchive","thread":thread,"archived":false})).await;
                assert!(restored["error"].is_null());
                let missing = round_trip(&mut socket, json!({"kind":"setArchive",
                    "thread":uuid::Uuid::new_v4().to_string(),"archived":true})).await;
                assert!(missing["error"].is_string());
                assert!(round_trip(&mut socket, json!({"kind":"setArchive","thread":thread,"archived":true})).await["error"].is_null());
                assert_eq!(round_trip(&mut socket, json!({"kind":"delete","thread":thread})).await["removed"], true);
            }
            socket.close(None).await.unwrap();
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    }).await.unwrap();
}
