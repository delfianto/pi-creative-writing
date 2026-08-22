# pi-creative-writing

A [Pi](https://pi.dev/) package for structured, LLM-assisted fiction. Markdown vault files and
sealed `story-spec` contracts own story state; Pi supplies guarded workflow, context composition,
and model tools.

## Quick start

Install the package, add its project configuration, and run Pi from the project directory. The
project may be a subdirectory of a larger writing or Obsidian vault.

```text
pi install git:github.com/delfianto/pi-creative-writing@v0.1.0
/writer init
/writer status
/writer mode draft
/writer spec Specs/26.08.22/Chapter-01-v1-Spec.md
/writer preset list
/writer context
/writer beat open
```

## Install in a writing project

Install from a tagged GitHub release:

```bash
cd /path/to/my-obsidian-vault/my-novel-project
pi install -l git:github.com/delfianto/pi-creative-writing@v0.1.0
```

`-l` records the package in `.pi/settings.json`, so Pi installs it automatically for collaborators
after they trust the project.

For local development, use a project-local symlink instead of `pi install`:

```bash
mkdir -p /path/to/my-obsidian-vault/my-novel-project/.pi/extensions
ln -s /absolute/path/to/pi-creative-writing/src \
  /path/to/my-obsidian-vault/my-novel-project/.pi/extensions/pi-creative-writing
```

Pi discovers the linked `index.ts` as `.pi/extensions/pi-creative-writing/index.ts`. In either
case, copy the example project configuration:

```bash
mkdir -p /path/to/my-obsidian-vault/my-novel-project/.pi
cp /path/to/pi-creative-writing/examples/writer.yaml \
  /path/to/my-obsidian-vault/my-novel-project/.pi/writer.yaml
```

Edit the project-local `.pi/writer.yaml`. At minimum, point `spec.validator` at the validator from
your `silly-agents` checkout:

```yaml
spec:
  validator: /path/to/silly-agents/skills/story-spec/scripts/validate_beat.py
```

To use one shared `.pi/writer.yaml` while changing language or stylistics per project, create
`writer.override.yaml` in the project directory—not inside `.pi/`. The override merges with the
shared configuration; see [configuration](docs/configuration.md#shared-configuration-and-project-overrides).

### Example writing preset

Create the referenced Markdown files in your vault, then add a preset to `.pi/writer.yaml`:

```yaml
presets:
  ds-v4-flash-creative-0.2:
    # Must match a provider/model visible to your Pi installation.
    model: opencode-go/deepseek-v4-flash
    assets:
      system: .pi/presets/ds-v4-flash-creative-0.2/system.md
      append: .pi/presets/ds-v4-flash-creative-0.2/append.md
      prose: .pi/presets/ds-v4-flash-creative-0.2/WREN.md
      spec: .pi/presets/ds-v4-flash-creative-0.2/spec.md
      review: .pi/presets/ds-v4-flash-creative-0.2/review.md
```

The active operation chooses which assets are loaded: `draft` uses `system`, `append`, and
`prose`; `spec` uses `spec`; `validate`, `accept`, and `commit` load none of these prose assets;
and `review` uses `system`, `prose`, and `review`.

Activate it from Pi:

```text
/writer preset use ds-v4-flash-creative-0.2
/writer preset status
/writer prompt
```

`preset use` switches Pi to the configured model only when that provider/model is available and
authenticated; otherwise activation fails without changing the active preset.

Start Pi from the vault and trust the project on first launch:

```bash
cd /path/to/my-obsidian-vault/my-novel-project
pi --approve
```

Your vault needs the configured `Lore/`, `Scenes/`, `Specs/`, and `Memory/` directories. Run
`/writer init` to create any missing directories without overwriting existing files. After updating
the package, run `/reload` inside Pi.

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
