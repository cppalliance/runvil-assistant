//! Explicit approval-mode confirmation uses the real authenticated listener.
use super::*;

#[tokio::test]
async fn turn_scope_history_is_inert_and_old_decisions_cannot_change_global_mode() {
    use assistant_journal::Journal;
    use assistant_protocol::{TurnEvent, TurnInput};
    time::timeout(Duration::from_secs(10), async {
        let directory = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let path = directory.path().join("chats").join(&thread);
        std::fs::create_dir_all(&path).unwrap();
        let journal = Journal::open_or_create(path.join("journal.sqlite"))
            .await
            .unwrap();
        let mut recording = journal
            .admit(&TurnInput {
                thread: thread.clone(),
                id: "old".into(),
                ..TurnInput::default()
            })
            .await
            .unwrap();
        recording
            .event(&TurnEvent::ApprovalsForTurn {
                id: "old".into(),
                step: 1,
                request: 1,
            })
            .await
            .unwrap();
        recording
            .event(&TurnEvent::Stopped { id: "old".into() })
            .await
            .unwrap();
        drop(recording);
        journal.close().await.unwrap();
        let server = Server::open(directory.path()).await.unwrap();
        let origin = server.origin();
        let token = server.window_token();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let serving = tokio::spawn(server.serve(async move {
            let _ = stopped.await;
        }));
        let key = json!({"thread":thread,"id":"old"});
        let (mut socket, ready) = rejoin(
            address,
            &origin,
            json!({"token":token,"recover":[{"key":key,"seen":0,"restore":true}]}),
        )
        .await;
        assert_eq!(ready["approvalsDisabled"], false);
        let restored = resumed(&mut socket).await;
        assert_eq!(restored["resume"]["approvalsForTurn"], false);
        assert_eq!(
            frame(&mut socket).await["event"]["kind"],
            "approvalsForTurn"
        );
        assert_eq!(frame(&mut socket).await["event"]["kind"], "stopped");
        socket
            .send(Message::text(
                json!({"kind":"decide","key":key,"step":1,"request":1,"decision":"turn"})
                    .to_string(),
            ))
            .await
            .unwrap();
        assert_eq!(
            round_trip(&mut socket, json!({"kind":"enableApprovals"})).await,
            json!({"kind":"approvalMode","disabled":false})
        );
        assert_eq!(frame(&mut socket).await["kind"], "enableApprovalsResult");
        socket.close(None).await.unwrap();
        stop.send(()).unwrap();
        serving.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn enable_confirmation_is_idempotent_and_reconnect_reconciles_an_unread_reply() {
    time::timeout(Duration::from_secs(12), async {
        let server = Server::bind().await.unwrap();
        let origin = server.origin();
        let token = server.window_token();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let serving = tokio::spawn(server.serve(async move {
            let _ = stopped.await;
        }));
        let (mut socket, ready) = rejoin(address, &origin, json!({"token":token})).await;
        assert_eq!(ready["approvalsDisabled"], false);
        let request = json!({"kind":"enableApprovals"});
        for _ in 0..2 {
            assert_eq!(
                round_trip(&mut socket, request.clone()).await,
                json!({"kind":"approvalMode","disabled":false})
            );
            assert_eq!(
                frame(&mut socket).await,
                json!({"kind":"enableApprovalsResult","error":null})
            );
        }

        // A real completed local turn remains available across the mode request.
        let key = json!({"thread":"retained","id":"original"});
        let original = round_trip(
            &mut socket,
            json!({"kind":"ask",
            "thread":"retained","id":"original","prompt":"Keep this history","model":" "}),
        )
        .await;
        assert_eq!(original["event"]["kind"], "failed");
        socket
            .send(Message::text(request.to_string()))
            .await
            .unwrap();
        assert_eq!(
            frame(&mut socket).await,
            json!({"kind":"approvalMode","disabled":false})
        );
        // Do not consume the operation result. Reconnection reads current mode;
        // it does not replay the request or create another turn.
        socket.close(None).await.unwrap();
        let (mut current, ready) = rejoin(
            address,
            &origin,
            json!({"token":token,
            "recover":[{"key":key,"seen":0,"restore":true}]}),
        )
        .await;
        assert_eq!(ready["approvalsDisabled"], false);
        assert_eq!(resumed(&mut current).await["key"], key);
        assert_eq!(frame(&mut current).await, original);
        assert_eq!(
            round_trip(&mut current, request).await,
            json!({"kind":"approvalMode","disabled":false})
        );
        assert_eq!(
            frame(&mut current).await,
            json!({"kind":"enableApprovalsResult","error":null})
        );
        current.close(None).await.unwrap();
        stop.send(()).unwrap();
        serving.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}
