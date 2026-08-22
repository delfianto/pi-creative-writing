# pi-novel-writer

A lightweight, project-local [Pi](https://pi.dev/) harness for LLM-assisted fiction. Markdown
vault files and sealed `story-spec` contracts own story state; Pi supplies guarded workflow,
context composition, and model tools.

## Quick start

Run Pi from a writing vault with this repository's extension available at
`.pi/extensions/writer/`:

```text
pi
/writer init
/writer status
/writer mode draft
/writer spec Specs/26.08.22/Chapter-01-v1-Spec.md
/writer preset list
/writer context
/writer beat open
```

`/writer init` creates the configured `Lore`, `Scenes`, `Specs`, and `Memory` directories. It
does not create a story spec or overwrite existing files.

The active spec must be sealed and have a matching `-Run.md` ledger. `/writer status` then reports
the one legal active beat, or why the project is blocked.

The transaction workflow is explicit:

```text
/writer beat open
# let writer_replace_active_beat write the active beat prose
/writer beat validate
/writer beat accept 1 <evidence for criterion 1>
/writer beat accept 2 <evidence for criterion 2>
/writer beat commit
```

`validate` moves the beat to `validating`, checks the marker structure, then invokes the
configured `story-spec` validator. A failed validation leaves the beat validating for repair.
`writer_replace_active_beat` is the preferred model tool for prose: it owns the marker pair and
can replace only the active beat. `commit` requires a recorded passing mechanical validation and
evidence for every copied acceptance criterion before it marks a beat `passed`. `/writer resume`
shows the single safe next action after an interruption.

`/writer context` and the read-only `writer_get_context` tool show bounded source-cited context.
`/writer prompt` shows the operation-resolved writer brief and its manifest. Loadouts are managed
with `/writer preset list|use <name>|status|clear`.

See [docs](docs/README.md) for architecture, workflow, and complete configuration.

## Development

```text
bun install
bun test
bun run check
bun run lint
bun run format:check
bun run build
```

Use Pi's `/reload` after changing the extension in an interactive session.
