# Architecture

## Authority and trust boundaries

![The sealed contract flows through the writer harness into guarded Markdown artifacts](assets/hero.svg)

The model is a candidate-prose and analysis engine. It does not own canon, the active beat, legal
state transitions, validation results, or the acceptance ledger. Those facts are reconstructed from
files for every command or tool call.

Pi owns `AGENTS.md` discovery, loaded skills, and conversation context. The extension rewrites
native Google/Vertex and OpenRouter Gemini payloads to configure adjustable safety filters; model refusals and non-adjustable
core-harm blocks remain with the provider. During an active writer operation, a selected `system`
asset may replace Pi's base system prompt for that turn. The extension reconstructs Pi-managed project context and skills after the replacement, appends a stable `<writer-harness>` instruction block, and
injects bounded dynamic story state as a hidden transient message during Pi's `before_agent_start`
event. Dynamic story state is never appended to the system prompt. Pi may load instruction files from both an enclosing
vault and the nested writing project; see [Pi context files and selective skills](pi-context.md) for
the exact discovery order and lean-session flags.

## Runtime module boundaries

`src/index.ts` is intentionally the only source file at the root. It creates the extension-owned
timeline bootstrap controller, then registers commands, tools, and lifecycle hooks. Every other
module lives with the capability that owns it:

| Area | Modules | Responsibility |
|---|---|---|
| Project state | `project/config.ts`, `gemini-safety.ts`, `gemini-request.ts`, `logs.ts`, `workspace.ts`, `session.ts`, `audit.ts`, `spec-discovery.ts` | Resolve project-relative configuration, persistent selections, workspace readiness, Gemini request safety and route-scoped service-tier policy, writer logs, and available specs. |
| Writing workflow | `workflow/spec.ts`, `transaction.ts`, `state-machine.ts`, `markers.ts`, `draft.ts`, `validation.ts` | Enforce sealed contracts, ledger transitions, canonical manuscript addressing, guarded writes, and mechanical validation. |
| Prompt assembly | `prompt/compiler.ts`, `context.ts`, `operation.ts`, `system.ts`, `turn.ts` | Select an operation, apply base-prompt replacement, and compile bounded, source-cited context and supplemental instruction assets. |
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
| `*-10-Spec.md` | `story-spec` workflow/author | Extension reads; never writes. Revision metadata lives in the next spec. |
| `*-20-Exec.md` | Beat execution workflow | Extension reads and mutates transitions, validation, and evidence. |
| Target manuscript | Author plus guarded writer tool | Extension replaces only the active callout span; generic edit may change valid frontmatter only when the body is identical. |
| Lore Markdown | Author/canon workflow | Extension reads only explicitly linked notes. |
| `*-30-Gate.md` | External reviewer plus writer recorder | Actual reviewer findings and snapshot hashes; writer tools append attempts. |
| `*-40-Changes.md` | Extension | Append-only correction checkpoints, exact prose changes, and reset snapshots. |
| `.writer/session.json` | Extension | Stores selected mode, spec, preset, and active execution scope for this project. |
| `.writer/execution.json` | Legacy isolated engine | Historical isolated execution status and usage; not used by foreground execution. |
| `Timeline.md` (configurable) | Extension-derived, author-inspectable | Compact plot continuity; never overrides manuscript canon. |
| `.writer/timeline.json` | Extension | Machine-readable mirror used for bounded retrieval and idempotent updates. |
| `.writer/timeline-init.json` | Extension | Resumable chapter hashes, attempts, failures, and bootstrap progress. |

`/writer reset` is the explicit destructive exception to ordinary artifact preservation. After
interactive confirmation, the extension archives execution/manuscript/review snapshots in Changes,
deletes the active target, resets the execution ledger, and removes derived continuity. Gate history
remains stale, and the sealed spec stays intact.

The execution ledger sits beside its spec. For `Specs/1.04.2/1.04.2-10-Spec.md`, the ledger is
`Specs/1.04.2/1.04.2-20-Exec.md`. The manuscript target comes from the spec's YAML frontmatter and resolves
from the Pi project directory.

A contract revision creates a sibling identity folder. Its complete sealed spec names the
project-relative `base_spec`, lists one-based `affected_beats`, and declares `contract_changed: true`.
Unaffected contracts and passed checkpoints are inherited exactly; affected and unfinished beats
start pending. Prose repairs against an unchanged contract use an explicit same-version correction
attempt. See [artifacts](artifacts.md).

## Spec and ledger parsing

The selected spec must contain YAML frontmatter with a non-empty `target` string. With the default
`require_sealed: true`, its frontmatter must contain `status: sealed` and a string `sealed` value.

Beat contracts are sections headed `### Beat N:` and place their acceptance criteria beneath
`**Acceptance Criteria:**`. The run ledger must have matching `## Beat N` sections,
a `- Status: <state>` line, and a non-empty `### Acceptance` checklist that operationalizes the
sealed requirements. Its wording, order, and item count may differ from the Spec because semantic
coverage belongs to the writer and quality review, not a string comparator. Evidence is attached to
each Exec checklist item, and every item becomes mandatory for that execution checkpoint.

The external `story-spec` skill remains canonical for the full artifact format. The extension
parses only the fields required to guard its workflow.

## Transaction state machine

![Guarded beat transaction from pending to passed](assets/beat.svg)

`passed` is terminal for ordinary transitions. Explicit correction opening archives the prior
checkpoint and begins a new verification attempt at `validating`. The active beat is always the
first ledger beat not in `passed`; any attempt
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

A scene line edit is a queue layered over this state machine, not a multi-active-beat exception. The
model submits all changed beat prose in one proposal. The extension validates a temporary combined
scene, reopens and writes the first changed beat, and advances to the next queued correction only
after the current one commits. The session therefore retains whole-scene editorial intent while the
ledger always has at most one non-passed beat transaction.

## Manuscript addressing

The extension addresses prose with the canonical `story-spec` Obsidian callout separator:

```markdown
> [!tip] Roundtable Hold, 07:15

Beat prose belongs here.
```

The callout line is the separator. A beat span starts after its callout and ends at the next beat
callout, or at end-of-file for the final beat. The grammar is exact: a configurable callout type
(default `tip`), a non-empty location, a configurable separator inserted verbatim (default `, `,
i.e. no leading space and one trailing space), and a 24-hour `HH:MM` time. See
[`spec.callout_type`/`spec.callout_separator`](configuration.md#spec) to change either. Beat
numbering is positional — the Nth canonical callout in the manuscript is Beat N; no beat number
appears in the callout text.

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

That operation selects one context profile and a fixed list of supplemental asset slots. Base
`system` and `append` slots apply throughout an active transaction, while operation-specific
`prose`, `spec`, and `review` assets cannot leak into mechanical validation merely because the files
are available.

## Context assembly

The raw snapshot contains:

- the active beat contract sliced from the sealed spec;
- preceding prose (the immediately preceding callout span, or up to 4,000 trailing manuscript
  characters for the first beat);
- prose already present in the active beat span;
- Markdown lore notes whose basenames match wikilinks in the active contract;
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

Prompt construction happens in this order:

1. Resolve the active preset's base assets, or fallback `style.system` and `style.append_system`
   when no preset is active. Select global `style.rules` for every draft/review operation.
2. If a `system` asset is selected, replace Pi's base prompt with it; otherwise retain Pi's current
   prompt. Add Pi append-system text and the selected `append` asset without duplicating identical
   content.
3. Restore Pi-managed project context files, loaded skills, and the working directory after a true
   replacement.
4. Build a short invariant writer-harness instruction block for the stable system prompt.
5. Add only operation-specific preset assets after the global rules and exclude paths Pi already
   loaded.
6. Truncate supplemental assets to `prompt.max_rule_chars`; append the harness and instructions to
   the system prompt before any beat-specific material.
7. Put only context classes enabled by the operation profile in a hidden transient message, then
   truncate the combined writer material to both `max_injected_chars` and the room remaining beneath
   `max_total_chars` after the effective replaced/retained system prompt.

The system prompt therefore stays byte-identical across beats that use the same operation and
loadout, allowing provider prefix caches to reuse it. The `context` hook retains only the newest
hidden writer-context message in outgoing history, preventing stale beat briefs from reaching later
requests.

`/writer execute` sends a visible writing instruction to the main conversational agent loop and
records the requested scope in `.writer/session.json`. Prose is shown in chat before it is saved
through the guarded writer tools. The existing validator, evidence, continuity, and ledger checks
remain authoritative. A one-beat commit terminates execution; `execute all` continues with fresh
filesystem context until the last beat commits, then stops before review. The extension does not
instantiate the legacy isolated execution controller or lock writer commands behind a background
job. Normal Pi session controls and usage tracking apply.

The `context` hook selects a bounded outgoing message list without mutating the session transcript.
Fresh workflow state, checkpoint status, and bounded verbatim author directions accompany the
latest request and complete tool-call/result groups. Story contract, prose, lore, and continuity
remain in the operation-filtered system brief instead of being duplicated in history. Successful commits form cleanup boundaries. Selection is
deterministic and uses no model-generated memory. The `before_provider_request` hook rewrites Gemini payloads so adjustable safety
filters use the configured threshold (default `BLOCK_NONE`) on native Google/Vertex and OpenRouter's
OpenAI-compatible body, and so service tiers are requested per route: direct Google/Vertex SDK
requests carry `config.serviceTier` (default `inherit`), OpenRouter requests carry top-level
`service_tier` (default `flex`, which OpenRouter forwards to Google), and other chat-compatible
gateways are left untouched because they share no documented contract. OpenRouter additionally forwards top-level `safety_settings` to Google for
its Gemini models. Vertex Flex also requires `before_provider_headers` to set
`X-Vertex-AI-LLM-Shared-Request-Type`, and direct Flex sends `X-Server-Timeout: 600`. The same hook then measures the serialized payload and
aborts oversized requests, including excess system or tool-schema content. Isolated timeline and
execution `complete()` calls pass the same rewriter as `onPayload` and Vertex Flex headers.
Hooks abort explicitly on policy failures because Pi catches extension exceptions and could otherwise
send the original unfiltered context. Automatic compaction is cancelled in bounded writer sessions
to avoid a separate full-history summarization request; manual compaction remains author-controlled.

An effective system prompt that leaves zero characters for the writer brief is a blocking project
error. The extension never proceeds with the invariant harness and instruction assets silently
absent.

`/writer prompt` exposes the operation, source manifest, character count, approximate token count,
and whether truncation occurred. `/writer debug [USER_INPUT]` additionally rebuilds and displays the
effective ephemeral system prompt and optional simulated user message without sending a model
request. It is a pre-provider dry run: later extension hooks and provider-level payload
rewriting are outside its view. Missing optional prompt assets produce no content at compile time;
`/writer config` is the explicit place to detect them.

## Filesystem safety

All paths declared by `writer.yaml` or `writer.override.yaml`, except `spec.validator`, must be
relative to and remain within the Pi project. Normalized configured paths that escape through `..`
are rejected. The interactive picker returns only matching files beneath the configured specs
directory.

A selected spec path and its `target` frontmatter must remain within the project; the target itself
must be project-relative. The target may
be absent when a new manuscript begins; `writer_replace_active_beat` creates its missing in-project
parent directories and file, first copying the configured `manuscript.template` verbatim when one is
set. Templates must remain inside the project and never replace an existing target. Generic Pi
`write` and `edit` calls are blocked for every sealed spec
and for the active spec, adjacent run ledger, and target manuscript. Unsealed next-revision artifacts
remain writable by `story-spec`; sealed specs are immutable. Activation requires a sealed immediate
next version with correction metadata, the same chapter and manuscript target, exact inherited
contracts, and a selective matching ledger. Shell access is not a filesystem
sandbox, so generated execution instructions also prohibit shell-based mutation of protected story
artifacts.

The extension performs no whole-vault mutation and no autonomous canon write. Timeline bootstrap is
an explicit, confirmed, cancellable project operation restricted to `paths.scenes`. Its material
writes are limited to `.writer` state/index files, the configured derived timeline, timestamped
timeline backups during an explicit rebuild, the selected execution ledger, Gate/Changes history,
and the active manuscript target through guarded prose tools.
