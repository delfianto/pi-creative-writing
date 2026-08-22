# Workflow

## Setup

Run `/writer init`, set a sealed spec with `/writer spec <path>`, then inspect `/writer status`.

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
- `/writer preset list|use <name>|status|clear` manages loadouts.
