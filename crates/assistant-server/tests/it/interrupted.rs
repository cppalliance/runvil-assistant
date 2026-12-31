//! Display-only interrupted answers survive listener restart and keyed recovery.
use assistant_journal::Journal;
use assistant_protocol::{TurnEvent, TurnInput};

use super::*;

#[tokio::test]
async fn interrupted_text_is_replayed_without_model_or_tool_work() {
    replay(false).await;
}

#[tokio::test]
async fn stopped_text_is_replayed_without_model_or_tool_work() {
    replay(true).await;
}

async fn replay(stopped: bool) {
    time::timeout(Duration::from_secs(12), async {
        let profile = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let directory = profile.path().join("chats").join(&thread);
        std::fs::create_dir_all(&directory).unwrap();
        let journal = Journal::open_or_create(directory.join("journal.sqlite"))
            .await
            .unwrap();
        let input = TurnInput {
            thread: thread.clone(),
            id: "interrupted".into(),
            prompt: "Original request".into(),
            model: "unavailable/model".into(),
            ..TurnInput::default()
        };
        let mut recording = journal.admit(&input).await.unwrap();
        let interrupted = TurnEvent::InterruptedAnswer {
            id: input.id.clone(),
            text: "Public unfinished α".into(),
            truncated: true,
        };
        let terminal = if stopped {
            TurnEvent::Stopped {
                id: input.id.clone(),
            }
        } else {
            TurnEvent::Failed {
                id: input.id.clone(),
                message: "Provider failed.".into(),
            }
        };
        for event in [&interrupted, &terminal] {
            recording.event(event).await.unwrap();
        }
        drop(recording);
        journal.close().await.unwrap();
        let expected = json!([interrupted, terminal]);
        for _ in 0..2 {
            let server = Server::open(profile.path()).await.unwrap();
            let origin = server.origin();
            let address = origin.strip_prefix("http://").unwrap();
            let token = server.window_token();
            let (stop, stopped) = oneshot::channel();
            let serving = tokio::spawn(server.serve(async move {
                let _ = stopped.await;
            }));
            let (mut socket, ready) =
                rejoin(address, &origin, json!({"token":token,"history":true})).await;
            assert_eq!(ready["active"], json!([]));
            let history = frame(&mut socket).await;
            assert_eq!(history["kind"], "history");
            assert_eq!(history["turn"]["events"], expected);
            assert_eq!(frame(&mut socket).await["kind"], "historyComplete");
            socket.close(None).await.unwrap();
            let key = json!({"thread":thread,"id":input.id});
            let (mut socket, _) = rejoin(
                address,
                &origin,
                json!({"token":token,"recover":[{"key":key,"seen":0,"restore":true}]}),
            )
            .await;
            let restored = resumed(&mut socket).await;
            assert_eq!(restored["resume"]["through"], 2);
            assert_eq!(restored["restore"]["input"]["prompt"], input.prompt);
            for event in expected.as_array().unwrap() {
                assert_eq!(
                    frame(&mut socket).await,
                    json!({"kind":"turn","key":key,"event":event})
                );
            }
            socket.close(None).await.unwrap();
            stop.send(()).unwrap();
            serving.await.unwrap().unwrap();
        }
    })
    .await
    .unwrap();
}
