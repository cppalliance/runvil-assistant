//! Cold recovery reconstructs records; it never reacquires model or tool work.

use std::num::NonZeroU32;
use std::sync::Arc;

use assistant_protocol::{TurnEvent, TurnInput};
use runvil_journal::{Admission, StreamJournal};
use tokio::sync::Mutex;

use crate::{
    INITIALIZATION, Record, Recording, Replay, STORAGE, STREAM, SavedTurn,
    recording::{batch, commit},
};

pub(crate) fn initialized(journal: &dyn StreamJournal) -> runvil_journal::Result<bool> {
    Ok(journal
        .status(&STREAM.parse()?, &INITIALIZATION.parse()?)?
        .is_some_and(|status| status.terminal.is_some()))
}

pub(crate) fn initialize(journal: &dyn StreamJournal) -> Result<(), &'static str> {
    let writer = match journal
        .admit(
            &STREAM.parse().map_err(|_| STORAGE)?,
            &INITIALIZATION.parse().map_err(|_| STORAGE)?,
            "",
        )
        .map_err(|_| STORAGE)?
    {
        Admission::New(writer) => writer,
        Admission::Existing(run) => {
            if journal
                .snapshot(run)
                .map_err(|_| STORAGE)?
                .head()
                .terminal
                .is_some()
            {
                return Ok(());
            }
            journal.resume(run).map_err(|_| STORAGE)?
        }
    };
    commit(journal, writer, &batch(&Record::Checkpoint, None, true)?).1?;
    Ok(())
}

pub(crate) fn admit(
    journal: &dyn StreamJournal,
    input: TurnInput,
    backend: Arc<dyn StreamJournal>,
    gate: Arc<Mutex<()>>,
) -> Result<Recording, &'static str> {
    initialize(journal)?;
    settle(journal)?;
    let prior = saved(journal)?
        .last()
        .map(|saved| {
            journal
                .snapshot(saved.replay.run)
                .map(|view| view.head().state.clone())
                .map_err(|_| STORAGE)
        })
        .transpose()?
        .flatten();
    let encoded = serde_json::to_string(&input).map_err(|_| STORAGE)?;
    let writer = match journal
        .admit(
            &STREAM.parse().map_err(|_| STORAGE)?,
            &input
                .id
                .parse()
                .map_err(|_| "Invalid request identifier.")?,
            &encoded,
        )
        .map_err(|_| STORAGE)?
    {
        Admission::New(writer) => writer,
        Admission::Existing(_) => return Err("This request has already been submitted."),
    };
    let run = writer.id();
    let (writer, after) = commit(
        journal,
        writer,
        &batch(&Record::Input(input), prior.clone(), false)?,
    );
    Ok(Recording {
        writer,
        backend,
        gate,
        replay: Replay { run, after: after? },
        prior,
    })
}

pub(crate) fn saved(journal: &dyn StreamJournal) -> Result<Vec<SavedTurn>, &'static str> {
    let reader = journal
        .reader(&STREAM.parse().map_err(|_| STORAGE)?)
        .map_err(|_| STORAGE)?;
    let mut turns: Vec<SavedTurn> = Vec::new();
    let mut after = None;
    loop {
        let page = reader
            .read(after.as_ref(), NonZeroU32::new(128).expect("nonzero page"))
            .map_err(|_| STORAGE)?;
        for fact in page.facts {
            match serde_json::from_str(&fact.value).map_err(|_| STORAGE)? {
                Record::Input(input) => turns.push(SavedTurn {
                    input,
                    replay: Replay {
                        run: fact.run,
                        after: fact.cursor,
                    },
                    count: 0,
                    terminal: false,
                    elapsed_ms: 0,
                }),
                Record::Event(event) => {
                    let turn = turns
                        .last_mut()
                        .filter(|turn| turn.replay.run == fact.run)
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

pub(crate) fn settle(journal: &dyn StreamJournal) -> Result<(), &'static str> {
    for run in journal
        .unfinished(&STREAM.parse().map_err(|_| STORAGE)?)
        .map_err(|_| STORAGE)?
    {
        // Ownership is acquired before observing recovery state.
        let mut writer = journal.resume(run).map_err(|_| STORAGE)?;
        let head = journal.snapshot(run).map_err(|_| STORAGE)?.head().clone();
        let input: TurnInput = serde_json::from_str(&head.input).map_err(|_| STORAGE)?;
        let records = saved(journal)?;
        if !records.iter().any(|saved| saved.replay.run == run) {
            let prior = records
                .last()
                .map(|saved| {
                    journal
                        .snapshot(saved.replay.run)
                        .map(|view| view.head().state.clone())
                        .map_err(|_| STORAGE)
                })
                .transpose()?
                .flatten();
            let (next, result) = commit(
                journal,
                writer,
                &batch(&Record::Input(input.clone()), head.state.or(prior), false)?,
            );
            result?;
            writer = next.ok_or(STORAGE)?;
        }
        let event = TurnEvent::Failed { id: input.id, message: "Interrupted when the application stopped. An unfinished tool may have completed; its outcome is unknown. No work was retried.".into() };
        commit(journal, writer, &batch(&Record::Event(event), None, true)?).1?;
    }
    Ok(())
}
