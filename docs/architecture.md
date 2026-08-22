# Architecture

## Authority and trust boundaries

![The sealed contract flows through the writer harness into guarded Markdown artifacts](assets/hero.svg)

The model is a candidate-prose and analysis engine. It does not own canon, the active beat, legal
state transitions, validation results, or the acceptance ledger. Those facts are reconstructed from
files for every command or tool call.

Pi continues to own its base system prompt, `AGENTS.md` discovery, loaded skills, provider policy,
and conversation context. The extension does not strip or reinject those sources. It appends one
bounded `<writer-harness>` brief during Pi's `before_agent_start` event.

## Runtime module boundaries

`src/index.ts` is intentionally the only source file at the root. It creates the extension-owned
timeline bootstrap controller, then registers commands, tools, and lifecycle hooks. Every other
module lives with the capability that owns it:

| Area | Modules | Responsibility |
|---|---|---|
| Project state | `project/config.ts`, `workspace.ts`, `session.ts`, `audit.ts`, `spec-discovery.ts` | Resolve project-relative configuration, persistent selections, workspace readiness, and available specs. |
| Writing workflow | `workflow/spec.ts`, `transaction.ts`, `state-machine.ts`, `markers.ts`, `draft.ts`, `validation.ts` | Enforce sealed contracts, ledger transitions, canonical manuscript addressing, guarded writes, and mechanical validation. |
| Prompt assembly | `prompt/compiler.ts`, `context.ts`, `operation.ts` | Select an operation and compile bounded, source-cited context and instruction assets. |
| Timeline domain | `timeline/model.ts`, `discovery.ts`, `continuity.ts`, `retrieval.ts`, `audit.ts`, `repository.ts`, `render.ts` | Normalize, incrementally update, persist, query, render, and audit derived continuity without depending on command routing. |
| Timeline bootstrap | `timeline/bootstrap/service.ts`, `controller.ts`, `checkpoint.ts`, `splitter.ts`, `analyzer.ts` | Prepare and supervise resumable indexing, split bounded inputs, and adapt Pi direct completions to the analyzer interface. |
| Pi adapters | `pi/commands/`, `pi/tools/`, `pi/hooks.ts`, `pi/ui.ts`, `pi/status.ts` | Parse Pi input, present UI output, and translate calls into project, workflow, prompt, and timeline capabilities. |
| Shared primitives | `shared/errors.ts` | Define cross-capability error types without becoming a generic helper drawer. |

There are no catch-all timeline exports. Consumers import the narrow module they need, making it
visible whether a path discovers source files, reads the repository, retrieves bounded context,
records incremental continuity, audits derived state, or controls the expensive bootstrap. The
public `/writer timeline init` wording remains user-facing; implementation code calls the operation
bootstrap to distinguish it from ordinary timeline reads and updates.

Commands are declarative definitions grouped by project, execution, selection, beat, and timeline domain. Each
definition owns its path, usage text, optional help summary, and executor. A single router performs
longest-prefix matching for the shallow `/writer` surface and hidden recovery actions. Bare
`/writer` adds a state-aware Pi selector in front of that registry, while argument completion
exposes the direct power-user forms. Help and global usage output are generated from the same
executable registry. Every executor receives one uniform environment containing Pi, the command
context, and the timeline bootstrap controller; command registration supplies the sole UI error
boundary.

The dependency direction points inward: Pi adapters may import any application capability, while
project, workflow, prompt, and timeline modules never import Pi commands, tools, UI, or hooks. A
module is classified by the capability it implements, not by every interface that exposes it. For
example, `prompt/compiler.ts` is used both by `/writer prompt` and the automatic prompt hook, so the
command remains a thin diagnostic adapter rather than owning prompt compilation.

## Artifact ownership

| Artifact | Owner | Read/write behavior |
|---|---|---|
| `*-Spec.md` | `story-spec` workflow/author | Extension reads; never writes. |
| `*-Run.md` | Beat execution workflow | Extension reads and mutates transitions, validation, and evidence. |
| Target manuscript | Author plus guarded writer tool | Extension replaces only the active callout span. |
| Lore Markdown | Author/canon workflow | Extension reads only explicitly linked notes. |
| `*-Review.md` | External reviewer such as `spicy-writer` | Not created or mutated by current commands. |
| `.writer/session.json` | Extension | Stores selected mode, spec, and preset for this project. |
| `Timeline.md` (configurable) | Extension-derived, author-inspectable | Compact plot continuity; never overrides manuscript canon. |
| `.writer/timeline.json` | Extension | Machine-readable mirror used for bounded retrieval and idempotent updates. |
| `.writer/timeline-init.json` | Extension | Resumable chapter hashes, attempts, failures, and bootstrap progress. |

The run ledger sits beside its spec. For `Specs/1.04-v2-Spec.md`, the expected ledger is
`Specs/1.04-v2-Run.md`. The manuscript target comes from the spec's YAML frontmatter and resolves
from the Pi project directory.

## Spec and ledger parsing

The selected spec must contain YAML frontmatter with a non-empty `target` string. With the default
`require_sealed: true`, its frontmatter must also contain `status: sealed`.

Beat contracts are sections headed `### Beat N:`. The extension expects each contract's acceptance
criteria beneath `**Acceptance Criteria:**`. The run ledger must have matching `## Beat N` sections,
a `- Status: <state>` line, and a `### Acceptance` section containing the exact criterion text.
Evidence is attached to that copied criterion, so paraphrasing it in the ledger breaks the mapping.

The external `story-spec` skill remains canonical for the full artifact format. The extension
parses only the fields required to guard its workflow.

## Transaction state machine

![Guarded beat transaction from pending to passed](assets/beat.svg)

`passed` is terminal. The active beat is always the first ledger beat not in `passed`; any attempt
to operate on a later beat is rejected. In particular:

- opening changes only `pending → drafting`;
- validation changes `drafting → validating`, checks the manuscript, invokes the validator, and
  records its result;
- a validator failure is recorded while the command workflow remains validating; it is repairable
  in place and cannot be committed; replacing prose during repair clears the prior validation and
  any recorded acceptance evidence;
- commit requires the last recorded validation to pass and every acceptance criterion to contain
  evidence before `validating → passed`.

The pure state machine supports `validating ↔ blocked`. The current `/writer beat` command surface
does not expose a separate `blocked` subcommand; failed validation is reported for repair and
revalidation.

Writer mode selects prompt behavior; it does not rewrite ledger state. Selecting `draft` while a
beat is validating therefore leaves it validating. `/writer execute` and `/writer beat edit` ask
the model to repair that beat with `writer_replace_active_beat`, then repeat validation and evidence.

## Manuscript addressing

The extension addresses prose with the canonical `story-spec` Obsidian callout separator:

```markdown
> [!tip] Beat 1 — Roundtable Hold, 07:15

Beat prose belongs here.
```

The callout line is the separator. A beat span starts after its callout and ends at the next beat
callout, or at end-of-file for the final beat. The grammar is exact: `tip`, a sequential beat number,
an em dash, a non-empty comma-free location, and a 24-hour `HH:MM` time.

`writer_replace_active_beat` accepts `location`, `time`, and prose as separate fields and constructs
the separator itself. It rejects empty prose, separator injection, malformed location/time fields,
duplicate callouts, out-of-order callouts, and any later beat already present. Legacy HTML beat
markers are rejected rather than silently mixed with the new standard.

This format is an implementation contract, not decoration: guarded replacement, context
extraction, active prose selection, pre-validator checks, and the external `story-spec` validator
all parse the same span boundaries.

## Operation resolution

Before a model turn, the extension derives one operation:

```text
if active state is validating → validate
else brainstorm/spec/lore mode → spec
else critique mode             → review
else draft/rewrite mode        → draft
```

That operation selects one context profile and, when a preset is active, a fixed list of asset
slots. This prevents a prose-heavy loadout from leaking into mechanical validation merely because
the files are available.

## Context assembly

The raw snapshot contains:

- the active beat contract sliced from the sealed spec;
- preceding prose (the immediately preceding callout span, or up to 4,000 trailing manuscript
  characters for the first beat);
- prose already present in the active beat span;
- Markdown lore notes whose basenames match wikilinks in the active contract;
- fallback system/append-system contents for inspection.
- recent and active-contract-entity-matching timeline capsules when an index exists.

The selected profile then gates contract, prose, and lore. For drafting, `prose` means preceding
prose; for validation and review it means active-beat prose. Lore lookup is recursive but
contract-directed and stops at `context.max_lore_chars`. Continuity retrieval begins with the
preceding `context.recent_scenes` chapter entries, adds older entries matching active contract
entities, and stops at `continuity.max_context_chars`. It loads capsules, never full older chapters.

## Timeline bootstrap and updates

Timeline initialization has three layers:

1. A deterministic scan discovers Markdown below `paths.scenes`, captures title/order hints,
   computes SHA-256 digests, estimates cost, and creates a checkpoint only after confirmation.
2. Isolated direct completions through Pi's active model registry analyze one bounded source at a
   time. Workers have a minimal extraction prompt and no tools, extensions, skills, `AGENTS.md`, or
   active conversation history.
3. The extension validates and bounds returned JSON, atomically writes the machine index, renders
   Markdown, then marks that chapter complete in the checkpoint.

Oversized chapters prefer canonical beat boundaries, then scene separators, then paragraph-aware
overlapping chunks. Chunk capsules are rolled up in another isolated pass. Each entry distinguishes
`narrativeOrder` from `storyTime`; absent evidence becomes `null`, empty arrays, or warnings.

Incremental updates use `writer_record_continuity` only while the active beat is `validating` or
`blocked`. The extension—not the model—derives its source, digest, beat number, narrative order,
canonical callout location, and clock time. Re-recording the same beat replaces its capsule instead
of duplicating it. If required by configuration, commit verifies both the beat capsule and the
current target digest.

## Prompt composition and budgets

Prompt compilation happens in this order:

1. Build a short invariant writer-harness instruction block.
2. Resolve instruction assets from the active preset and operation, or use fallback `style` assets
   for draft/review when no preset is active.
3. Exclude any asset path Pi reports as already loaded context.
4. Truncate combined assets to `prompt.max_rule_chars`.
5. Add only context classes enabled by the operation profile.
6. Truncate the entire brief to both `max_injected_chars` and the room remaining beneath
   `max_total_chars` after Pi's base prompt.

`/writer prompt` exposes the operation, source manifest, character count, approximate token count,
and whether truncation occurred. Missing optional prompt assets produce no content at compile time;
`/writer config` is the explicit place to detect them.

## Filesystem safety

All paths declared by `writer.yaml` or `writer.override.yaml`, except `spec.validator`, must be
relative to and remain within the Pi project. Normalized configured paths that escape through `..`
are rejected. The interactive picker returns only matching files beneath the configured specs
directory.

A selected spec path and its `target` frontmatter must remain within the project; the target itself
must be project-relative. The target may
be absent when a new manuscript begins; `writer_replace_active_beat` creates its missing in-project
parent directories and file. Generic Pi `write` and `edit` calls are blocked for every sealed spec
and for the active spec, adjacent run ledger, and target manuscript. Unsealed next-revision artifacts
remain writable by `story-spec`; activation requires a sealed immediate next version, the same
chapter and manuscript target, and a readable matching ledger. Shell access is not a filesystem
sandbox, so generated execution instructions also prohibit shell-based mutation of protected story
artifacts.

The extension performs no whole-vault mutation and no autonomous canon write. Timeline bootstrap is
an explicit, confirmed, cancellable project operation restricted to `paths.scenes`. Its material
writes are limited to `.writer` state/index files, the configured derived timeline, timestamped
timeline backups during an explicit rebuild, the selected run ledger, and the active manuscript
target through the guarded prose tool.
