//! Archive is application metadata. Serialize its idle check with admission;
//! never stop work, move a journal, or interpret history to hide a conversation.

use assistant_threads::Threads;
use tokio::sync::Mutex;

use crate::drafts::Updates;

pub(super) async fn result(
    chats: &Mutex<Threads>,
    updates: &Updates,
    thread: String,
    archived: bool,
) -> assistant_protocol::ServerEvent {
    let error = set(chats, updates, &thread, archived)
        .await
        .err()
        .map(str::to_owned);
    assistant_protocol::ServerEvent::ArchiveResult {
        thread,
        archived,
        error,
    }
}

pub(super) async fn set(
    chats: &Mutex<Threads>,
    updates: &Updates,
    thread: &str,
    archived: bool,
) -> Result<(), &'static str> {
    let threads = chats.lock().await;
    if !threads.contains(thread) {
        return Err("This conversation is unavailable. Reopen the chat list and try again.");
    }
    if threads.active().iter().any(|key| key.thread == thread) {
        return Err("Wait for this reply or stop it before changing archived chats.");
    }
    updates.set_archived(thread, archived)
}

#[cfg(test)]
mod tests {
    use super::*;
    use assistant_protocol::{PendingMessages, TurnInput};
    use std::sync::Arc;

    #[tokio::test]
    async fn archive_rejects_missing_aliases_and_live_work_without_stopping() {
        let (updates, writer) = crate::drafts::Profile::memory().start(Arc::new(|| None));
        let thread = "a3d9e227-37a1-4bed-84cf-16f982bce231".to_owned();
        let mut threads = Threads::memory();
        let mut turn = threads
            .start(
                TurnInput {
                    thread: thread.clone(),
                    id: "first".into(),
                    ..TurnInput::default()
                },
                assistant_inference::Catalog::default().settings(String::new(), None),
                assistant_input::Question::new(String::new()),
                PendingMessages::default(),
            )
            .await
            .unwrap();
        let chats = Mutex::new(threads);
        assert!(
            set(&chats, &updates, &thread, true)
                .await
                .unwrap_err()
                .contains("Wait")
        );
        assert_eq!(updates.archived_threads(), [] as [String; 0]);
        assert!(turn.next().await.unwrap().is_terminal());
        assert!(
            set(&chats, &updates, &thread.to_uppercase(), true)
                .await
                .is_err()
        );
        assert!(
            set(&chats, &updates, &uuid::Uuid::new_v4().to_string(), true)
                .await
                .is_err()
        );
        set(&chats, &updates, &thread, true).await.unwrap();
        set(&chats, &updates, &thread, true).await.unwrap();
        assert_eq!(updates.archived_threads(), std::slice::from_ref(&thread));
        set(&chats, &updates, &thread, false).await.unwrap();
        assert_eq!(updates.archived_threads(), [] as [String; 0]);
        chats.lock().await.shutdown().await;
        drop(updates);
        writer.await.unwrap().unwrap();
    }
}
