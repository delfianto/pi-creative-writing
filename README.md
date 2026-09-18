# pi-creative-writing

![pi-creative-writing — creative writing under control](docs/assets/hero.svg)

A [Pi](https://pi.dev/) package for structured, LLM-assisted fiction. Markdown vault files and
sealed `story-spec` contracts own story state; Pi supplies guarded workflow, context composition,
and model tools.

## Quick start

Install the package, add its project configuration, and run Pi from the project directory. The
project may be a subdirectory of a larger writing or Obsidian vault.

```text
pi install git:github.com/delfianto/pi-creative-writing@v0.1.0
/writer init
/writer timeline init
/writer mode draft
/writer spec
/writer preset
/writer execute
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

Edit the project-local `.pi/writer.yaml`. Beat validation requires an external validator:

```yaml
manuscript:
  template: .pi/templates/chapter.md

spec:
  validator: /path/to/silly-agents/skills/story-spec/scripts/validate_beat.py
```

The default `pi.context: project` policy removes ancestor `AGENTS.md` and `CLAUDE.md` files outside
the directory where Pi was launched before each model request. Pi may discover those files locally,
but they do not consume provider context. Set `pi.context: inherited` only when Pi's native
cwd-to-filesystem-root inheritance is intentional. See [Pi context and skills](docs/pi-context.md).

The extension and the current `story-spec` validator use the same canonical Obsidian callout
separator: `> [!tip] Location, HH:MM` by default (beat numbering is positional, not written in the
callout). The callout type and separator are project-configurable via `spec.callout_type`/
`spec.callout_separator`; both sides must agree, since `validateBeat` passes the resolved grammar
to the validator as explicit flags. The configured script may be absolute or relative to the
writing project.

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
      prose: .pi/presets/ds-v4-flash-creative-0.2/prose.md
      spec: .pi/presets/ds-v4-flash-creative-0.2/spec.md
      review: .pi/presets/ds-v4-flash-creative-0.2/review.md
```

When present, `system` replaces Pi's default/custom base prompt and `append` follows it for every
active writer operation. Pi-managed `AGENTS.md`, skills, append-system text, and working-directory
context are then restored around that replacement. Global `style.rules` apply to every draft and
review. The active operation chooses the remaining preset assets: `draft` adds `prose`, `spec` uses
`spec`, validation/acceptance/commit add no supplemental prose asset, and `review` adds `prose` plus
`review`.

The current bounded writer brief is merged ephemerally into the turn's system prompt and is never
stored as a conversation message. Beat execution runs in the main Pi conversation, where the author
can see the prose, follow tool calls, and interrupt or redirect writing.

As with Pi's own custom system prompt, replacement intentionally removes Pi's default
coding-assistant persona and built-in behavioral/tool guidance. The tools themselves remain
available; put any required tool-use guidance in the replacement file.

Loadouts can bind tuned prompt sets to particular models, genres, languages, voices, audiences, or
review workflows. Switching a preset can replace the effective system prompt without rewriting the
project's physical `SYSTEM.md` or repurposing `AGENTS.md` as a prose-style switch.

Activate it from Pi:

```text
/writer preset ds-v4-flash-creative-0.2
/writer prompt
```

`/writer preset [name]` switches Pi to the configured model only when that provider/model is
available and authenticated; otherwise activation fails without changing the active preset.

Start Pi from the vault and trust the project on first launch:

```bash
cd /path/to/my-obsidian-vault/my-novel-project
pi --approve
```

Your project needs the configured `Lore/`, `Scenes/`, and `Specs/` directories. Run
`/writer init` to create any missing directories without overwriting existing files. After updating
the package, run `/reload` inside Pi.

`/writer init` creates the configured `Lore`, `Scenes`, and `Specs` directories. It
does not create a story spec or overwrite existing files.

For new targets, optional `manuscript.template` configuration copies a project-relative Markdown
scaffold verbatim before the guarded writer appends the first canonical beat. Existing manuscripts
are never replaced by the template.

Existing manuscripts can be bootstrapped into a compact, derived continuity index with
`/writer timeline init`. The command scans Markdown below `paths.scenes`, shows a chapter/word/token
preflight, asks for confirmation, then analyzes each chapter in a fresh isolated model context. Long
chapters split at canonical beat callouts, scene separators, or bounded overlapping chunks. Progress
is checkpointed after every chapter, so `/writer timeline resume` skips completed unchanged
sources. The generated `Timeline.md` distinguishes manuscript order from story time and records
unknown chronology as unknown instead of inventing it.

The active numbered spec must be sealed and have a matching `-20-Exec.md` ledger. `/writer status`
then reports the one legal active beat, or why the project is blocked.

The transaction remains explicit internally, but the normal user workflow is one command:

![Guarded beat transaction from pending to passed](docs/assets/beat.svg)

```text
/writer execute
```

`execute` checks the active loadout and asks Pi to write one beat in the main conversation, showing
the prose before saving it through the guarded writer tools. Validation, evidence, continuity, and
commit remain required. `/writer execute next` is an alias; `/writer execute all` is an explicitly
confirmed sequence in the same conversation. Final review remains separate. Use Pi's normal
interrupt or `/writer execute cancel` to stop, and `/writer execute status` for filesystem progress.
Token usage and cost belong to the normal Pi session.

Writing sessions now filter outgoing history automatically while keeping the visible conversation
intact. Each request receives current beat context, your latest request, bounded recent discussion,
and a small verbatim author-direction brief. Older drafts and tool output stop accumulating in the
model's input. `/writer context status` shows the measured history and provider request sizes.
The [conversation settings](docs/configuration.md#conversation) control budgets and pinned author
preferences; no `/new` is needed between iterations.

Execution, beat editing, correction, polish, and line-edit instructions can be overridden per
workflow under `workflow_prompts` in `writer.yaml` or `writer.override.yaml`. Omitted entries use
the [centralized defaults](src/project/workflow-prompts.defaults.json). See the
[template configuration reference](docs/configuration.md#workflow_prompts) for placeholders and an example.

Active-manuscript prose remains guarded, but Pi's ordinary `edit` tool may update or add YAML
frontmatter. The extension simulates the complete edit first and allows it only when the YAML is
valid and the manuscript body after frontmatter remains exactly unchanged.

To compare a new model against the same sealed contract, run `/writer reset`. After confirmation,
it leaves the selected Spec untouched, archives execution/manuscript/review snapshots in Changes,
resets Exec to Beat 1 pending, deletes the manuscript, marks Gate history stale, removes the
manuscript's derived timeline entry, and clears stale execution state. The next `/writer execute`
starts from zero and recreates the target
through the configured manuscript template when present. Deleted tracked files remain recoverable
through Git.

For a focused correction, use `/writer beat edit N <instruction>`. An unfinished active beat is
repaired in place. A passed beat is corrected in the same version when the contract and established
continuity stay unchanged. The harness archives its checkpoint, records prose changes, and requires
fresh validation and acceptance evidence. Only contract/continuity changes increment the version.

For a localized prose-only refinement after every beat has passed, including a finalized run,
use `/writer polish N <instruction>`. The guarded polish tool validates the candidate, confines
exact replacements to that beat, and appends an auditable before/after record to the existing run
ledger and Changes history without changing the sealed spec. Fresh evidence and commit are required
after polish, followed by renewed quality review. Contract or continuity changes use a new version.

Artifact families use one Obsidian folder per chapter/revision:

```text
Specs/1.04.1/
  1.04.1-10-Spec.md
  1.04.1-20-Exec.md
  1.04.1-30-Gate.md
  1.04.1-40-Changes.md
```

The last identity segment is the revision. `writer_record_gate` records an actual independent
reviewer report with manuscript/ruleset hashes; `writer_finalize` checks freshness and Final
Verification evidence. See [artifact lifecycle](docs/artifacts.md).

After bootstrap, the `writer_record_continuity` model tool updates only the active validating beat's
capsule. Set `continuity.require_on_commit: true` to require that update before commit. Draft and
review prompts receive only recent and entity-relevant entries under `continuity.max_context_chars`;
the full manuscript and full timeline are never injected automatically.

`/writer context` and the read-only `writer_get_context` tool show bounded source-cited context.
`/writer prompt` shows the operation-resolved writer brief and its manifest. `/writer debug [USER_INPUT]`
shows a readable multiline-YAML dry run of the effective system prompt and optional simulated user message
without invoking the model. It can inspect system and preset composition before a spec is selected; beat
context is then explicitly reported as omitted. `writer_get_timeline` performs bounded long-range entity or plot-thread retrieval, while
`/writer timeline audit` reports missing, stale, duplicate, and uncertain entries. Run `/writer
preset` for the interactive picker or `/writer preset <name>` for direct activation; `list` and
`clear` remain explicit actions. The active preset is always visible in Pi's writer widget.

![Responsibility map for story-spec, pi-creative-writing, prose contracts, and spicy-writer](docs/assets/integration.svg)

The [documentation](docs/README.md) now covers:

- [what the extension does and deliberately does not do](docs/features.md);
- [the complete configuration schema and project overrides](docs/configuration.md);
- [installation, commands, tools, transactions, and recovery](docs/workflow.md);
- [state, context, prompts, markers, and filesystem authority](docs/architecture.md);
- [Pi ancestor instructions and selective writing-skill loading](docs/pi-context.md); and
- [the boundaries with `story-spec`, prose contracts, and `spicy-writer`](docs/integrations.md).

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
