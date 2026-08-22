# Workflow

## Setup

Run `/writer` or `/writer help` to show the available writer commands.

Run `/writer init`, set a sealed spec with `/writer spec <path>`, then inspect `/writer status`.
Run `/writer spec` without a path to select recursively from convention-named files under `Specs/`:
`1.01-v1-Spec.md` or `10-v1-Spec.md`. It also accepts a Pi `@` file-reference token or a plain
project-relative path. Run `/writer spec clear` to unselect the active spec without changing any
spec or ledger file.

Run `/writer config` to audit project readiness. It reports configuration errors, required
directories, configured style and preset asset files, and the configured validator path without
stopping at the first problem.

## Beat transaction

```text
/writer beat open
writer_replace_active_beat(prose)
/writer beat validate
/writer beat accept 1 <evidence>
/writer beat commit
```

`validate` invokes the configured `story-spec` validator and records its result. A failed result
leaves the beat validating for repair. `commit` rejects missing validation or acceptance evidence.

## Supporting commands

- `/writer mode <name>` selects the default behavior profile.
- `/writer context` shows bounded active context.
- `/writer prompt` shows the resolved injected writer brief and source manifest.
- `/writer resume` states the safe next action for interrupted work.
- `/writer preset list|use [name]|status|clear` manages loadouts. Run `/writer preset use` without
  a name to select interactively.

The extension displays the active writer spec, mode, and preset in a compact widget above Pi's
editor. It refreshes when these settings change and when a session starts.
