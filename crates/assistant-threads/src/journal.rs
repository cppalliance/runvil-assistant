//! One Runvil journal per conversation; the directory is the conversation index.

use std::num::NonZeroU32;
use std::sync::Arc;

use assistant_protocol::{HistoricalTurn, TurnEvent, TurnInput};
use runvil_journal::{Batch, Cursor, Journal, Reader, RunId, Writer};
use serde::{Deserialize, Serialize};

pub(super) const STORAGE: &str = "Could not save this conversation. No further work was started.";
pub(super) const STREAM: &str = "chat";

#[derive(Serialize, Deserialize)]
#[serde(tag = "record", content = "value")]
pub(super) enum Record {
    Input(TurnInput),
    Event(TurnEvent),
    Checkpoint,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Terminal {
    pub elapsed_ms: u32,
}

pub(super) struct Recording {
    pub writer: Writer,
    pub journal: Arc<Journal>,
}
impl Recording {
    pub(super) async fn append(
        &mut self,
        record: &Record,
        private: Option<String>,
        terminal: Option<u32>,
    ) -> Result<Cursor, &'static str> {
        let id: runvil_journal::BatchId = uuid::Uuid::new_v4()
            .to_string()
            .parse()
            .map_err(|_| STORAGE)?;
        let mut batch = Batch::new(
            id.clone(),
            serde_json::to_string(record).map_err(|_| STORAGE)?,
        );
        batch.private = private;
        batch.terminal = terminal
            .map(|elapsed_ms| serde_json::to_string(&Terminal { elapsed_ms }))
            .transpose()
            .map_err(|_| STORAGE)?;
        match self.writer.commit(batch).await {
            Ok(receipt) => Ok(receipt.last),
            Err(_) => self
                .journal
                .receipt(self.writer.run(), id)
                .await
                .map_err(|_| STORAGE)?
                .map(|receipt| receipt.last)
                .ok_or(STORAGE),
        }
    }
}

pub(super) struct Saved {
    pub run: RunId,
    pub input: TurnInput,
    pub base: Cursor,
    pub count: u32,
    pub terminal: bool,
    pub elapsed_ms: u32,
}

pub(super) async fn saved(journal: &Journal) -> Result<Vec<Saved>, &'static str> {
    let mut turns: Vec<Saved> = Vec::new();
    let mut after = None;
    loop {
        let page = journal
            .read(
                STREAM.parse().map_err(|_| STORAGE)?,
                after,
                NonZeroU32::new(128).expect("nonzero page"),
            )
            .await
            .map_err(|_| STORAGE)?;
        for fact in page.facts {
            match serde_json::from_str(&fact.value).map_err(|_| STORAGE)? {
                Record::Input(input) => turns.push(Saved {
                    run: fact.run,
                    input,
                    base: fact.cursor,
                    count: 0,
                    terminal: false,
                    elapsed_ms: 0,
                }),
                Record::Event(event) => {
                    let turn = turns
                        .last_mut()
                        .filter(|turn| turn.run == fact.run)
                        .ok_or(STORAGE)?;
                    turn.count = turn.count.checked_add(1).ok_or(STORAGE)?;
                    turn.terminal = event.is_terminal();
                    if let TurnEvent::Answer(reply) = event {
                        turn.elapsed_ms = reply.elapsed_ms;
                    }
                }
                Record::Checkpoint => (),
            }
        }
        if page.next == page.high_water {
            break;
        }
        after = Some(page.next);
    }
    Ok(turns)
}

pub(super) async fn events(reader: &Reader, saved: &Saved) -> Result<HistoricalTurn, &'static str> {
    let mut after = Some(saved.base.clone());
    let mut events = Vec::new();
    while events.len() < saved.count as usize {
        let page = reader
            .read(
                STREAM.parse().map_err(|_| STORAGE)?,
                after,
                NonZeroU32::new(128).expect("nonzero page"),
            )
            .await
            .map_err(|_| STORAGE)?;
        for fact in page.facts {
            if fact.run != saved.run {
                break;
            }
            if let Record::Event(event) = serde_json::from_str(&fact.value).map_err(|_| STORAGE)? {
                events.push(event);
            }
        }
        if page.next == page.high_water {
            break;
        }
        after = Some(page.next);
    }
    if events.len() != saved.count as usize {
        return Err(STORAGE);
    }
    Ok(HistoricalTurn {
        input: saved.input.clone(),
        events,
        elapsed_ms: saved.elapsed_ms,
    })
}

// Initialization commits before any user turn can be admitted.
pub(super) const INITIALIZATION: &str = "assistant.initialize";
pub(super) async fn initialize(journal: &Arc<Journal>) -> Result<(), &'static str> {
    let writer = match journal
        .begin(
            STREAM.parse().map_err(|_| STORAGE)?,
            INITIALIZATION.parse().map_err(|_| STORAGE)?,
            "",
        )
        .await
        .map_err(|_| STORAGE)?
    {
        runvil_journal::Begin::New(writer) => writer,
        runvil_journal::Begin::Existing(run) => {
            if journal
                .recover(run)
                .await
                .map_err(|_| STORAGE)?
                .status
                .terminal
                .is_some()
            {
                return Ok(());
            }
            journal.resume(run).await.map_err(|_| STORAGE)?
        }
    };
    Recording {
        writer,
        journal: Arc::clone(journal),
    }
    .append(&Record::Checkpoint, None, Some(0))
    .await?;
    Ok(())
}

pub(super) async fn settle(journal: &Arc<Journal>) -> Result<bool, &'static str> {
    let runs = journal.unfinished().await.map_err(|_| STORAGE)?;
    let changed = !runs.is_empty();
    for run in runs {
        let writer = journal.resume(run).await.map_err(|_| STORAGE)?;
        let recovery = journal.recover(run).await.map_err(|_| STORAGE)?;
        let input: TurnInput = serde_json::from_str(&recovery.input).map_err(|_| STORAGE)?;
        let mut recording = Recording {
            writer,
            journal: Arc::clone(journal),
        };
        let records = saved(journal).await?;
        if !records.iter().any(|saved| saved.run == run) {
            let prior = if let Some(previous) = records.last() {
                journal
                    .recover(previous.run)
                    .await
                    .map_err(|_| STORAGE)?
                    .private
            } else {
                None
            };
            recording
                .append(
                    &Record::Input(input.clone()),
                    recovery.private.or(prior),
                    None,
                )
                .await?;
        }
        recording.append(&Record::Event(TurnEvent::Failed { id: input.id, message: "Interrupted when the application stopped. An unfinished tool may have completed; its outcome is unknown. No work was retried.".into() }), None, Some(0)).await?;
    }
    Ok(changed)
}
