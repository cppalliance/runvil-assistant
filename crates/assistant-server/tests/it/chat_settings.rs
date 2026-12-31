//! Cosmetic settings survive restart without becoming history or authority.
use assistant_journal::Journal;
use assistant_protocol::{Appearance, TurnEvent, TurnInput};

use super::*;

#[tokio::test]
async fn chat_settings_preserve_names_pins_and_unseen_entries_without_creating_history() {
    time::timeout(Duration::from_secs(15), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let unseen = uuid::Uuid::new_v4().to_string();
        let draft = uuid::Uuid::new_v4().to_string();
        let directory = profile.path().join("chats").join(&thread);
        std::fs::create_dir_all(&directory).unwrap();
        let journal = Journal::open_or_create(directory.join("journal.sqlite")).await.unwrap();
        let input = TurnInput { thread: thread.clone(), id: "first".into(),
            prompt: "Original first prompt".into(), ..TurnInput::default() };
        let mut recording = journal.admit(&input).await.unwrap();
        recording.event(&TurnEvent::Stopped { id: input.id.clone() }).await.unwrap();
        drop(recording);
        journal.close().await.unwrap();
        let settings = json!([
            {"id":thread,"title":"Build notes","pinned":true},
            {"id":unseen,"title":"Unseen cosmetic entry","pinned":false}
        ]);
        let snapshot = json!({"items":[{"id":draft,"text":"Unsent new chat","model":"test","pinned":false}],
            "selected":0,"appearance":Appearance::default(),"chatSettings":settings});

        for pass in 0..4 {
            let server = Server::open(profile.path()).await.unwrap();
            let origin = server.origin();
            let token = server.window_token();
            let address = origin.strip_prefix("http://").unwrap();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move { let _ = stopped.await; }));
            let (mut socket, ready) = rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["drafts"]["chatSettings"], match pass {
                1 => settings.clone(), 2 => json!([settings[1]]), _ => json!([])
            });
            if pass > 0 {
                assert_eq!(ready["drafts"]["items"][0]["id"], draft);
                assert_eq!(ready["drafts"]["selected"], 0);
            }
            if pass < 2 {
                let history = frame(&mut socket).await;
                assert_eq!(history["turn"]["input"]["thread"], thread);
                assert_eq!(history["turn"]["input"]["prompt"], "Original first prompt");
            }
            assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
            if pass == 0 {
                socket.send(Message::text(json!({"kind":"remember","drafts":snapshot}).to_string())).await.unwrap();
                let archive = round_trip(&mut socket, json!({"kind":"setArchive","thread":thread,"archived":true})).await;
                assert!(archive["error"].is_null());
                let mut too_large = snapshot.clone();
                too_large["chatSettings"][0]["title"] = "x".repeat(800 * 1024).into();
                socket.send(Message::text(json!({"kind":"remember","drafts":too_large}).to_string())).await.unwrap();
                // A refused oversized editor snapshot cannot replace accepted settings.
                let missing = round_trip(&mut socket, json!({"kind":"setArchive","thread":unseen,"archived":true})).await;
                assert!(missing["error"].is_string(), "cosmetic metadata cannot establish archive authority");
            } else if pass == 1 {
                assert_eq!(ready["archivedThreads"], json!([thread]));
                assert!(round_trip(&mut socket, json!({"kind":"setArchive","thread":thread,"archived":false})).await["error"].is_null());
                assert_eq!(round_trip(&mut socket, json!({"kind":"delete","thread":thread})).await["removed"], true);
                socket.send(Message::text(json!({"kind":"remember","drafts":snapshot}).to_string())).await.unwrap();
                // The following command is an ordered barrier after the late snapshot.
                assert!(round_trip(&mut socket, json!({"kind":"setArchive","thread":unseen,"archived":true})).await["error"].is_string());
            } else if pass == 2 {
                // An inert setting is deletable even when no journal ever existed.
                assert_eq!(round_trip(&mut socket, json!({"kind":"delete","thread":unseen})).await["removed"], true);
                socket.send(Message::text(json!({"kind":"remember","drafts":ready["drafts"]}).to_string())).await.unwrap();
                assert!(round_trip(&mut socket, json!({"kind":"setArchive","thread":unseen,"archived":true})).await["error"].is_string());
            }
            socket.close(None).await.unwrap();
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    }).await.unwrap();
}
