//! Parse CLI arguments for headless `rv-assistant exec` and `exec resume` runs.

use std::ffi::OsString;
use std::fmt;
use std::io::{self, IsTerminal as _, Read};
use std::path::PathBuf;

/// Parsed top-level action for an `exec` invocation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Action {
    /// Print usage text to `stdout` and exit with status 0.
    Help(HelpTopic),
    /// Execute one non-interactive turn.
    Run(ExecRequest),
}

/// Which help text to display.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HelpTopic {
    Exec,
    Resume,
}

/// Whether to start a new thread or continue an existing thread.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ThreadTarget {
    New,
    ResumeLast,
    ResumeId(String),
}

/// Where the user prompt text originates.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PromptSource {
    /// Inline UTF-8 prompt passed directly on the command line.
    Inline(String),
    /// Explicit `-` argument requesting prompt text from `stdin`.
    Stdin,
    /// Omitted prompt argument: read from `stdin` when piped, else fail fast.
    AutoStdin,
}

/// Validated arguments for a headless turn.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ExecRequest {
    pub(crate) target: ThreadTarget,
    pub(crate) cd: Option<PathBuf>,
    pub(crate) model: Option<String>,
    pub(crate) json: bool,
    pub(crate) output_last_message: Option<PathBuf>,
    pub(crate) prompt: PromptSource,
}

/// Argument parsing or boundary validation failure (exits with status 2).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ParseError(String);

impl ParseError {
    fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Concise help text for `rv-assistant exec` or `rv-assistant exec resume`.
#[must_use]
pub(crate) fn help_text(topic: HelpTopic) -> &'static str {
    match topic {
        HelpTopic::Exec => {
            "\
Usage:
  rv-assistant exec [OPTIONS] [PROMPT | -]
  rv-assistant exec resume [--last | <THREAD_ID>] [OPTIONS] [PROMPT | -]

Run a headless non-interactive coding turn.

Options:
  -C, --cd <DIR>                    Project directory for this turn
  -m, --model <SLUG>                Model selector (<provider>/<model>)
      --json                        Emit JSONL event stream on stdout
  -o, --output-last-message <FILE>  Write final assistant message atomically to FILE
  -h, --help                        Show this help message

Arguments:
  [PROMPT | -]                      Prompt text, or `-` to read UTF-8 prompt from stdin

Notes:
  Default mode writes only the final assistant message to stdout and sends
  status, tool progress, and errors to stderr.
  Interactive tool permission prompts are denied automatically in headless mode.
"
        }
        HelpTopic::Resume => {
            "\
Usage:
  rv-assistant exec resume --last [OPTIONS] [PROMPT | -]
  rv-assistant exec resume <THREAD_ID> [OPTIONS] [PROMPT | -]

Continue a previously persisted Runvil Assistant thread non-interactively.

Options:
      --last                        Resume the most recently updated thread
  -C, --cd <DIR>                    Override project directory for this turn
  -m, --model <SLUG>                Override model selector (<provider>/<model>)
      --json                        Emit JSONL event stream on stdout
  -o, --output-last-message <FILE>  Write final assistant message atomically to FILE
  -h, --help                        Show this help message

Arguments:
  <THREAD_ID>                       Specific thread identifier to resume
  [PROMPT | -]                      Follow-up prompt text, or `-` to read from stdin
"
        }
    }
}

#[derive(Default)]
struct Options {
    cd: Option<PathBuf>,
    model: Option<String>,
    json: bool,
    output_last_message: Option<PathBuf>,
    last: bool,
}

#[derive(Debug)]
struct Positional {
    value: String,
    after_separator: bool,
}

enum FlagAction {
    Continue,
    Help(HelpTopic),
    NotAFlag,
}

fn parse_flag(
    flag: &str,
    iter: &mut impl Iterator<Item = OsString>,
    options: &mut Options,
    is_resume: bool,
) -> Result<FlagAction, ParseError> {
    if flag == "-h" || flag == "--help" {
        let topic = if is_resume {
            HelpTopic::Resume
        } else {
            HelpTopic::Exec
        };
        return Ok(FlagAction::Help(topic));
    }
    if flag == "--json" {
        options.json = true;
        return Ok(FlagAction::Continue);
    }
    if flag == "--last" {
        if !is_resume {
            return Err(ParseError::new("`--last` is only valid with `exec resume`"));
        }
        options.last = true;
        return Ok(FlagAction::Continue);
    }
    if flag == "-C" || flag == "--cd" {
        let val = iter
            .next()
            .ok_or_else(|| ParseError::new(format!("missing directory after `{flag}`")))?;
        options.cd = Some(parse_non_empty_path(flag, val)?);
        return Ok(FlagAction::Continue);
    }
    if let Some(rest) = flag.strip_prefix("--cd=") {
        options.cd = Some(parse_non_empty_path("--cd", OsString::from(rest))?);
        return Ok(FlagAction::Continue);
    }
    if flag == "-m" || flag == "--model" {
        let val = iter
            .next()
            .ok_or_else(|| ParseError::new(format!("missing model after `{flag}`")))?;
        options.model = Some(parse_non_empty_text(flag, val)?);
        return Ok(FlagAction::Continue);
    }
    if let Some(rest) = flag.strip_prefix("--model=") {
        options.model = Some(parse_non_empty_text("--model", OsString::from(rest))?);
        return Ok(FlagAction::Continue);
    }
    if flag == "-o" || flag == "--output-last-message" {
        let val = iter
            .next()
            .ok_or_else(|| ParseError::new(format!("missing file path after `{flag}`")))?;
        options.output_last_message = Some(parse_non_empty_path(flag, val)?);
        return Ok(FlagAction::Continue);
    }
    if let Some(rest) = flag.strip_prefix("--output-last-message=") {
        options.output_last_message = Some(parse_non_empty_path(
            "--output-last-message",
            OsString::from(rest),
        )?);
        return Ok(FlagAction::Continue);
    }
    if flag.starts_with('-') && flag != "-" {
        return Err(ParseError::new(format!("unknown option `{flag}`")));
    }
    Ok(FlagAction::NotAFlag)
}

/// Parse arguments that follow the leading `exec` subcommand token.
///
/// # Errors
/// Returns [`ParseError`] for unknown flags, missing or empty option values,
/// conflicting `resume` targets, or unexpected positional arguments.
pub(crate) fn parse_exec_args(
    args: impl IntoIterator<Item = OsString>,
) -> Result<Action, ParseError> {
    let mut iter = args.into_iter();
    let mut options = Options::default();
    let mut is_resume = false;
    let mut positionals: Vec<Positional> = Vec::new();
    let mut after_separator = false;

    while let Some(raw) = iter.next() {
        if !after_separator {
            if let Some(flag) = raw.to_str() {
                if flag == "--" {
                    after_separator = true;
                    continue;
                }
                match parse_flag(flag, &mut iter, &mut options, is_resume)? {
                    FlagAction::Continue => continue,
                    FlagAction::Help(topic) => return Ok(Action::Help(topic)),
                    FlagAction::NotAFlag => {}
                }
                if !is_resume && positionals.is_empty() && flag == "resume" {
                    is_resume = true;
                    continue;
                }
            } else {
                // Non-UTF-8 `--cd=<path>` or `--output-last-message=<path>` on Unix,
                // or an invalid non-UTF-8 positional argument.
                if let Some(path) = strip_os_prefix(&raw, "--cd=") {
                    options.cd = Some(parse_non_empty_path("--cd", path)?);
                    continue;
                }
                if let Some(path) = strip_os_prefix(&raw, "--output-last-message=") {
                    options.output_last_message =
                        Some(parse_non_empty_path("--output-last-message", path)?);
                    continue;
                }
                return Err(ParseError::new("arguments must be valid UTF-8"));
            }
        }

        let value = raw
            .into_string()
            .map_err(|_| ParseError::new("positional arguments must be valid UTF-8"))?;
        positionals.push(Positional {
            value,
            after_separator,
        });
    }

    let (target, prompt) = if is_resume {
        resolve_resume_positionals(options.last, positionals)?
    } else {
        resolve_new_positionals(positionals)?
    };

    Ok(Action::Run(ExecRequest {
        target,
        cd: options.cd,
        model: options.model,
        json: options.json,
        output_last_message: options.output_last_message,
        prompt,
    }))
}

/// Resolve the prompt source into non-empty UTF-8 prompt text.
///
/// # Errors
/// Returns [`ParseError`] if no prompt was supplied on an interactive terminal,
/// reading `stdin` fails, or the resulting prompt is empty or whitespace-only.
pub(crate) fn resolve_prompt(source: PromptSource) -> Result<String, ParseError> {
    let mut stdin = io::stdin();
    let is_tty = stdin.is_terminal();
    resolve_prompt_with(source, is_tty, &mut stdin)
}

pub(crate) fn resolve_prompt_with(
    source: PromptSource,
    stdin_is_tty: bool,
    stdin: &mut dyn Read,
) -> Result<String, ParseError> {
    let text = match source {
        PromptSource::Inline(text) => text,
        PromptSource::Stdin => read_stdin_prompt(stdin)?,
        PromptSource::AutoStdin => {
            if stdin_is_tty {
                return Err(ParseError::new(
                    "missing prompt; pass a prompt argument or `-` to read from stdin",
                ));
            }
            read_stdin_prompt(stdin)?
        }
    };
    if text.trim().is_empty() {
        return Err(ParseError::new("prompt must not be empty"));
    }
    Ok(text)
}

fn read_stdin_prompt(stdin: &mut dyn Read) -> Result<String, ParseError> {
    let mut text = String::new();
    stdin
        .read_to_string(&mut text)
        .map_err(|err| ParseError::new(format!("could not read UTF-8 prompt from stdin: {err}")))?;
    Ok(text)
}

fn resolve_new_positionals(
    mut positionals: Vec<Positional>,
) -> Result<(ThreadTarget, PromptSource), ParseError> {
    match positionals.len() {
        0 => Ok((ThreadTarget::New, PromptSource::AutoStdin)),
        1 => {
            let item = positionals.remove(0);
            Ok((ThreadTarget::New, into_prompt_source(item)?))
        }
        _ => Err(ParseError::new("unexpected extra positional argument")),
    }
}

fn resolve_resume_positionals(
    last: bool,
    mut positionals: Vec<Positional>,
) -> Result<(ThreadTarget, PromptSource), ParseError> {
    if last {
        match positionals.len() {
            0 => Ok((ThreadTarget::ResumeLast, PromptSource::AutoStdin)),
            1 => {
                let item = positionals.remove(0);
                Ok((ThreadTarget::ResumeLast, into_prompt_source(item)?))
            }
            _ => Err(ParseError::new(
                "cannot combine `--last` with a thread ID or extra positional arguments",
            )),
        }
    } else {
        match positionals.len() {
            0 => Err(ParseError::new(
                "`exec resume` requires either `--last` or `<THREAD_ID>`",
            )),
            1 => {
                let id = positionals.remove(0);
                let thread_id = parse_thread_id(&id)?;
                Ok((ThreadTarget::ResumeId(thread_id), PromptSource::AutoStdin))
            }
            2 => {
                let mut drain = positionals.into_iter();
                let id = drain.next().expect("checked length 2");
                let prompt = drain.next().expect("checked length 2");
                let thread_id = parse_thread_id(&id)?;
                Ok((
                    ThreadTarget::ResumeId(thread_id),
                    into_prompt_source(prompt)?,
                ))
            }
            _ => Err(ParseError::new("unexpected extra positional argument")),
        }
    }
}

fn parse_thread_id(item: &Positional) -> Result<String, ParseError> {
    if !item.after_separator && item.value == "-" {
        return Err(ParseError::new(
            "`exec resume` requires `--last` or `<THREAD_ID>` before `-`",
        ));
    }
    let trimmed = item.value.trim();
    if trimmed.is_empty() {
        return Err(ParseError::new("thread ID must not be empty"));
    }
    Ok(trimmed.to_owned())
}

fn into_prompt_source(item: Positional) -> Result<PromptSource, ParseError> {
    if !item.after_separator && item.value == "-" {
        return Ok(PromptSource::Stdin);
    }
    if item.value.trim().is_empty() {
        return Err(ParseError::new("prompt must not be empty"));
    }
    Ok(PromptSource::Inline(item.value))
}

fn parse_non_empty_path(flag: &str, value: OsString) -> Result<PathBuf, ParseError> {
    if value.is_empty() || value.to_str().is_some_and(|s| s.trim().is_empty()) {
        return Err(ParseError::new(format!(
            "value for `{flag}` must not be empty"
        )));
    }
    Ok(PathBuf::from(value))
}

fn parse_non_empty_text(flag: &str, value: OsString) -> Result<String, ParseError> {
    let text = value
        .into_string()
        .map_err(|_| ParseError::new(format!("value for `{flag}` must be valid UTF-8")))?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err(ParseError::new(format!(
            "value for `{flag}` must not be empty"
        )));
    }
    Ok(trimmed.to_owned())
}

fn strip_os_prefix(raw: &OsString, prefix: &str) -> Option<OsString> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::{OsStrExt as _, OsStringExt as _};
        let bytes = raw.as_bytes();
        bytes
            .strip_prefix(prefix.as_bytes())
            .map(|rest| OsString::from_vec(rest.to_vec()))
    }
    #[cfg(not(unix))]
    {
        raw.to_str()
            .and_then(|s| s.strip_prefix(prefix))
            .map(OsString::from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Action, ParseError> {
        parse_exec_args(args.iter().map(OsString::from))
    }

    #[test]
    fn parses_inline_prompt_and_stdin_marker() {
        assert_eq!(
            parse(&["Hello world"]).unwrap(),
            Action::Run(ExecRequest {
                target: ThreadTarget::New,
                cd: None,
                model: None,
                json: false,
                output_last_message: None,
                prompt: PromptSource::Inline("Hello world".into()),
            })
        );
        assert_eq!(
            parse(&["-"]).unwrap(),
            Action::Run(ExecRequest {
                target: ThreadTarget::New,
                cd: None,
                model: None,
                json: false,
                output_last_message: None,
                prompt: PromptSource::Stdin,
            })
        );
        assert_eq!(
            parse(&[]).unwrap(),
            Action::Run(ExecRequest {
                target: ThreadTarget::New,
                cd: None,
                model: None,
                json: false,
                output_last_message: None,
                prompt: PromptSource::AutoStdin,
            })
        );
    }

    #[test]
    fn parses_all_options_in_short_long_and_equals_forms() {
        let req = parse(&[
            "-C",
            "repo",
            "-m",
            "openai/gpt-5",
            "--json",
            "-o",
            "out.txt",
            "Fix tests",
        ])
        .unwrap();
        assert_eq!(
            req,
            Action::Run(ExecRequest {
                target: ThreadTarget::New,
                cd: Some(PathBuf::from("repo")),
                model: Some("openai/gpt-5".into()),
                json: true,
                output_last_message: Some(PathBuf::from("out.txt")),
                prompt: PromptSource::Inline("Fix tests".into()),
            })
        );

        let eq = parse(&[
            "--cd=work",
            "--model=anthropic/claude-sonnet-4-6",
            "--output-last-message=last.md",
            "-",
        ])
        .unwrap();
        assert_eq!(
            eq,
            Action::Run(ExecRequest {
                target: ThreadTarget::New,
                cd: Some(PathBuf::from("work")),
                model: Some("anthropic/claude-sonnet-4-6".into()),
                json: false,
                output_last_message: Some(PathBuf::from("last.md")),
                prompt: PromptSource::Stdin,
            })
        );
    }

    #[test]
    fn parses_resume_with_last_or_explicit_thread_id() {
        assert_eq!(
            parse(&["resume", "--last", "Follow up"]).unwrap(),
            Action::Run(ExecRequest {
                target: ThreadTarget::ResumeLast,
                cd: None,
                model: None,
                json: false,
                output_last_message: None,
                prompt: PromptSource::Inline("Follow up".into()),
            })
        );
        assert_eq!(
            parse(&[
                "--json",
                "resume",
                "01984de2-8f74-7c91-a3b2-5c5e937cf318",
                "-m",
                "openai/gpt-5",
                "Third turn"
            ])
            .unwrap(),
            Action::Run(ExecRequest {
                target: ThreadTarget::ResumeId("01984de2-8f74-7c91-a3b2-5c5e937cf318".into()),
                cd: None,
                model: Some("openai/gpt-5".into()),
                json: true,
                output_last_message: None,
                prompt: PromptSource::Inline("Third turn".into()),
            })
        );
        assert_eq!(
            parse(&["resume", "thread-1", "-"]).unwrap(),
            Action::Run(ExecRequest {
                target: ThreadTarget::ResumeId("thread-1".into()),
                cd: None,
                model: None,
                json: false,
                output_last_message: None,
                prompt: PromptSource::Stdin,
            })
        );
        assert_eq!(
            parse(&["resume", "--last"]).unwrap(),
            Action::Run(ExecRequest {
                target: ThreadTarget::ResumeLast,
                cd: None,
                model: None,
                json: false,
                output_last_message: None,
                prompt: PromptSource::AutoStdin,
            })
        );
    }

    #[test]
    fn supports_help_and_double_dash_separator() {
        assert_eq!(parse(&["-h"]).unwrap(), Action::Help(HelpTopic::Exec));
        assert_eq!(parse(&["--help"]).unwrap(), Action::Help(HelpTopic::Exec));
        assert_eq!(
            parse(&["resume", "--help"]).unwrap(),
            Action::Help(HelpTopic::Resume)
        );
        assert_eq!(
            parse(&["--", "resume"]).unwrap(),
            Action::Run(ExecRequest {
                target: ThreadTarget::New,
                cd: None,
                model: None,
                json: false,
                output_last_message: None,
                prompt: PromptSource::Inline("resume".into()),
            })
        );
        assert_eq!(
            parse(&["--", "--not-a-flag"]).unwrap(),
            Action::Run(ExecRequest {
                target: ThreadTarget::New,
                cd: None,
                model: None,
                json: false,
                output_last_message: None,
                prompt: PromptSource::Inline("--not-a-flag".into()),
            })
        );
    }

    #[test]
    fn rejects_invalid_flag_and_argument_combinations() {
        for bad in [
            &["resume"][..],
            &["resume", "--last", "thread-1", "prompt"][..],
            &["resume", "-"][..],
            &["--last", "prompt"][..],
            &["--unknown", "prompt"][..],
            &["-x", "prompt"][..],
            &["-o"][..],
            &["-o", "", "prompt"][..],
            &["--output-last-message=", "prompt"][..],
            &["-m"][..],
            &["-m", "   ", "prompt"][..],
            &["-C"][..],
            &["-C", "", "prompt"][..],
            &[""][..],
            &["   \n\t "][..],
            &["one", "two"][..],
            &["resume", "id", "one", "two"][..],
        ] {
            assert!(parse(bad).is_err(), "expected error for {bad:?}");
        }
    }

    #[test]
    fn resolves_prompt_from_stdin_and_rejects_empty_or_tty_missing() {
        let mut cursor = io::Cursor::new(b"From pipe\n");
        assert_eq!(
            resolve_prompt_with(PromptSource::Stdin, true, &mut cursor).unwrap(),
            "From pipe\n"
        );

        let mut cursor = io::Cursor::new(b"Piped auto");
        assert_eq!(
            resolve_prompt_with(PromptSource::AutoStdin, false, &mut cursor).unwrap(),
            "Piped auto"
        );

        let mut empty = io::Cursor::new(b"   \n");
        assert!(resolve_prompt_with(PromptSource::Stdin, false, &mut empty).is_err());

        let mut ignored = io::Cursor::new(b"unused");
        assert!(resolve_prompt_with(PromptSource::AutoStdin, true, &mut ignored).is_err());
    }
}
