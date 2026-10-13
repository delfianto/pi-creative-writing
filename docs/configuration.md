# Configuration reference

The extension loads configuration from the Pi project directory—the current working directory when
Pi starts—not from the enclosing Obsidian vault.

```text
<project>/.pi/writer.yaml       shared/base configuration
<project>/writer.override.yaml optional project-local override
```

If neither file exists, built-in defaults are used. Run `/writer config` to see the merged result
and audit its filesystem dependencies.

## Complete example

```yaml
mode: draft

pi:
  context: project

paths:
  lore: Lore
  scenes: Scenes
  specs: Specs

manuscript:
  template: .pi/templates/chapter.md

style:
  system: .pi/SYSTEM.md
  append_system: .pi/APPEND_SYSTEM.md
  # Markdown prose contracts and writing rules. An empty list is valid.
  rules:
    - .pi/prose.md

context:
  recent_scenes: 2
  max_lore_chars: 24000

conversation:
  enabled: true
  max_history_chars: 64000
  max_author_chars: 6000
  recent_turns: 2
  max_request_chars: 160000
  author_notes: ""

continuity:
  timeline: Timeline.md
  max_context_chars: 10000
  require_on_commit: false

prompt:
  max_total_chars: 40000
  max_injected_chars: 12000
  max_rule_chars: 6000

execution:
  max_estimated_input_tokens: 16000
  max_output_tokens: 8192
  repair_attempts: 1

provider:
  gemini:
    safety_threshold: true
    safety_threshold_value: BLOCK_NONE
    service_tier: inherit
    or_service_tier: flex

thinking_level: medium

workflow_prompts: {}

profiles:
  spec:     { contract: false, prose: false, lore: true,  proseRules: false }
  draft:    { contract: true,  prose: false, lore: false, proseRules: true  }
  validate: { contract: true,  prose: true,  lore: false, proseRules: false }
  accept:   { contract: true,  prose: true,  lore: false, proseRules: false }
  commit:   { contract: true,  prose: false, lore: false, proseRules: false }
  review:   { contract: true,  prose: true,  lore: true,  proseRules: true  }
  polish:   { contract: true,  prose: true,  lore: true,  proseRules: true  }
  line-edit: { contract: true,  prose: true,  lore: true,  proseRules: true  }

presets:
  primary-draft:
    model: provider/model-id
    assets:
      system: .pi/presets/primary/system.md
      append: .pi/presets/primary/append.md
      prose: .pi/presets/primary/prose.md
      spec: .pi/presets/primary/spec.md
      review: .pi/presets/primary/review.md

spec:
  require_sealed: true
  validator: /absolute/or/project-relative/path/to/validate_beat.py
```

All numeric limits are non-negative integer character counts. Unknown modes, malformed mappings,
invalid path types, and unknown preset asset slots are configuration errors.

## `pi.context`

`pi.context` controls which context files the extension delivers to the model. Its default is
`project`.

| Value | Behavior |
|---|---|
| `project` | Keep only `AGENTS.md`, `CLAUDE.md`, and other Pi context files located inside the directory where Pi was launched. Ancestor files outside that project are removed before the model request. |
| `inherited` | Preserve Pi's native context-file behavior, including its walk from the current directory to the filesystem root. |

Pi still discovers and reads ancestor files before extensions load. In `project` mode, the writer
extension removes their structured context sections from the provider system prompt, so they
consume no model context. System-replacement presets are composed from the already-filtered prompt
inputs. The boundary is enforced on every turn, including turns with no active spec and turns whose
active spec has no remaining beat.

## `mode`

The mode is the default behavior selected at startup. `/writer mode <name>` changes it for the
current project session.

| Mode | Resolved prompt operation |
|---|---|
| `brainstorm` | `spec` |
| `spec` | `spec` |
| `lore` | `spec` |
| `draft` | `draft` |
| `rewrite` | `draft` |
| `critique` | `review` |

An active beat in `validating` state forces the `validate` operation regardless of the selected
mode. The `accept` and `commit` profiles exist for transaction-specific context construction, but
the current automatic per-turn resolver does not select them: command execution records evidence
or commits directly, while a validating beat continues to resolve as `validate`.

## `paths`

| Key | Default | Purpose |
|---|---|---|
| `paths.lore` | `Lore` | Markdown canon notes used for linked-lore lookup. |
| `paths.scenes` | `Scenes` | Project scene directory created and audited by the extension. |
| `paths.specs` | `Specs` | Root searched recursively by the interactive spec picker. |

These paths must be relative, remain inside the project directory after normalization, and point to
directories. Absolute paths and `..` escapes are rejected.

For example, with Pi launched from `~/Obsidian/FooVault/BarProject`:

```yaml
paths:
  lore: Lore
```

resolves to `~/Obsidian/FooVault/BarProject/Lore`. It never resolves to
`~/Obsidian/FooVault/Lore` merely because that directory is an Obsidian vault root.

## `manuscript`

| Key | Default | Meaning |
|---|---|---|
| `manuscript.template` | `null` | Optional Markdown scaffold copied before the first beat when the spec target does not exist. |

The template path is relative to the Pi project directory and must remain inside it. A shared
`.pi/` symlink therefore supports `.pi/templates/chapter.md` without making the path vault-relative.
The file is copied verbatim: the extension does not evaluate Obsidian Templates, Templater syntax,
or placeholders, and it does not infer missing canon metadata. It is never applied to an existing
target, including during beat repair.

## `style`

`style` contains the fallback base-prompt assets and the global prose-rule list.

| Key | Default | Meaning |
|---|---|---|
| `style.system` | `.pi/SYSTEM.md` | Replacement base system prompt when no preset is active. |
| `style.append_system` | `.pi/APPEND_SYSTEM.md` | System instruction appended after that replacement. |
| `style.rules` | `[]` | Ordered list of project-relative Markdown prose contracts and writing-rule files. |

Yes, `rules` is a YAML list of paths to Markdown files. It is not a list of inline rule strings:

```yaml
style:
  rules:
    - .pi/rules/prose.md
    - .pi/rules/dialogue.md
```

Fallback `system` and `append_system` apply on every active writer operation only when no preset is
active. `style.rules` are global: they are selected for `draft` and `review` whether or not a preset
is active. A preset's operation-specific `prose` and `review` assets are appended after those global
rules. Duplicate paths are included only once. To disable shared rules for one project, set
`style.rules: []` in its root `writer.override.yaml`.

Unlike optional preset slots, each `style` path is required to be a non-empty project-relative
string, and each `style.rules` entry must be non-empty. If you do not want a fallback rule file, use
`rules: []`. `/writer config` reports missing configured files.

## `context`

| Key | Default | Runtime effect |
|---|---:|---|
| `context.max_lore_chars` | `24000` | Maximum total characters of linked lore loaded into a context snapshot. |
| `context.recent_scenes` | `2` | Number of preceding timeline chapter capsules selected for draft/review context. |

Linked lore is deliberately narrow. The assembler extracts Obsidian wikilinks such as
`[[Mara Venn]]` from the active beat contract, recursively scans Markdown files beneath
`paths.lore`, matches link names to lore-file basenames case-insensitively, and stops at the lore
budget. It does not inject every lore file or follow links found in the manuscript.

## `continuity`

The timeline is a derived, inspectable summary of manuscript continuity. It is not canon and never
overrides the manuscript, lore, or a sealed spec.

| Key | Default | Runtime effect |
|---|---:|---|
| `continuity.timeline` | `Timeline.md` | Project-relative Markdown output for the human-readable plot timeline. |
| `continuity.max_context_chars` | `10000` | Hard ceiling for continuity selected into a draft/review turn or returned by `writer_get_timeline`. |
| `continuity.require_on_commit` | `false` | Require a capsule matching the current manuscript hash and active beat before commit. |

`continuity.timeline` must remain inside the project directory. The companion machine index and
initialization checkpoint live in `.writer/timeline.json` and `.writer/timeline-init.json`.
Changing the configured timeline path after initialization requires a rebuild.

Initialization is deliberately not automatic. `/writer timeline init` shows the discovered chapter
order and an approximate input-token/pass estimate before asking for confirmation. Each chapter is
processed in an isolated model session; a long chapter may require several segment passes and one
compact rollup pass. `/writer timeline rebuild` backs up the old Markdown and JSON index before
replacement.

For ordinary turns, selection starts with the preceding `context.recent_scenes` entries and adds
older entries matching entities linked by the active beat contract. Results are truncated to
`max_context_chars`. An explicit `writer_get_timeline` query can instead name characters, places,
objects, organizations, or plot threads.

## `prompt`

| Key | Default | Purpose |
|---|---:|---|
| `prompt.max_total_chars` | `40000` | Ceiling for the base system prompt plus stable writer instructions and transient writer context. |
| `prompt.max_injected_chars` | `12000` | Ceiling for the current interactive writer brief alone. |
| `prompt.max_rule_chars` | `6000` | Ceiling for selected prompt-asset contents within that brief. |

The available writer-brief budget is the smaller of `max_injected_chars` and the space left under
`max_total_chars` after Pi's existing prompt. Sources are truncated to fit and listed in the prompt
manifest. If the effective system prompt leaves no room at all, the extension blocks the model turn
instead of silently omitting the writer harness and prose rules. `/writer prompt` and `/writer
debug` show the base, available, and injected character counts. These are deterministic character
budgets; the displayed token count is only an estimate. Stable harness and rule instructions are
appended to the system prompt. Beat-specific contract, prose, lore, and continuity are delivered as
a hidden transient message so changing beats does not invalidate the stable system cache prefix.

## `conversation`

An active writer spec enables automatic outgoing-history selection by default. The visible Pi
conversation and saved transcript remain intact. No background summarizer or extra model call is
used, and no `/new` is needed between writing iterations.

| Key | Default | Purpose |
|---|---:|---|
| `conversation.enabled` | `true` | Enable filtering and request guards while a writer spec is selected. Set `false` to restore normal Pi history handling. |
| `conversation.max_history_chars` | `64000` | Maximum serialized selected messages, including fresh filesystem context and author directions. |
| `conversation.max_author_chars` | `6000` | Maximum source-text characters of older author requests carried forward verbatim. Large requests that do not fit are omitted, not partially quoted. |
| `conversation.recent_turns` | `2` | Maximum recent user turns eligible for full history retention, including the current turn; subject to the character budget. |
| `conversation.max_request_chars` | `160000` | Guard on the complete serialized provider payload, including system prompt, tool schemas, and message history. |
| `conversation.author_notes` | `""` | Optional pinned author preferences, always retained verbatim within the history budget. |

Every model request gets fresh filesystem context: selected spec and beat state, current beat prose,
acceptance criteria, and relevant continuity/lore. The latest author request and latest tool exchange
are retained intact. Other recent exchanges fit into the remaining budget, with calls and results
kept together. A successful beat commit drops earlier transaction output from the working history.
Failed commits do not trigger that cleanup. Superseded drafts, old file reads, and old logs remain
in the visible conversation but need not be replayed upstream.

Turns carrying signed reasoning (including native Gemini signatures and OpenRouter reasoning
details) are retained or omitted as a whole. A commit cannot discard earlier steps within an active
signed turn. If that turn exceeds the history budget, start a new author turn or explicitly raise
the budget; the filter never strips signatures to bypass provider validation. See
[Google's signature replay requirements](https://ai.google.dev/gemini-api/docs/thought-signatures).

Recent older author requests are carried as a bounded, verbatim brief, labeled as potentially
superseded directions rather than story canon. This is not an inferred memory or a complete summary.
Use `author_notes` for preferences that must survive indefinitely, for example:

```yaml
conversation:
  author_notes: |
    Keep narration in close third person.
    Use British spelling and restrained dialogue tags.
```

The filter does not rewrite Pi's base prompt, managed instructions, or tool schemas. The complete
payload guard accounts for their size. If the current request, required tool exchange, or fresh
story context is too large, execution stops with an actionable error rather than silently cutting
essential text or sending unbounded history. Whole-scene line edits may require a larger explicit
budget than local beat work. All limits are characters; token estimates (`characters / 4`) are rough
and provider token accounting remains authoritative, especially for non-English text and images.

Automatic Pi compaction is skipped while this policy is active, because its separate summarization
request would otherwise replay the full transcript. Manual `/compact` remains available and follows
Pi's normal behavior. Clear the selected spec or disable this policy to restore normal automatic
compaction. If the model's own context limit is smaller, lower these budgets accordingly.

`/writer context status` shows the latest before/after history sizes, omitted-message count, retained
author directions, pinned notes, serialized provider payload size, and any blocked-request error.
These diagnostics are local to the current Pi session and reset on reload. The status bar also
shows the selected history size and omitted-message count. Filesystem context is authoritative;
references to excluded unsaved discussion may require clarification from the author.

## `workflow_prompts`

Command instructions are stored centrally in
[`src/project/workflow-prompts.defaults.json`](../src/project/workflow-prompts.defaults.json).
Override individual templates in `.pi/writer.yaml` or `writer.override.yaml` using non-empty YAML
block strings. Each override replaces the whole template; omitted workflows retain their defaults.
The project-local override wins for each workflow. Changes are read on the next command.

| Key | Command | Required placeholders |
|---|---|---|
| `execute_next` | `/writer execute` or `/writer execute next` | `{{spec}}`, `{{beat}}` |
| `execute_all` | `/writer execute all` | `{{spec}}`, `{{beat}}` (first active beat) |
| `beat_edit` | `/writer beat edit` for an active beat | `{{spec}}`, `{{beat}}`, `{{instruction}}` |
| `correction` | `/writer beat edit` for a passed beat | `{{spec}}`, `{{beat}}`, `{{instruction}}` |
| `polish` | `/writer polish` | `{{spec}}`, `{{beat}}`, `{{instruction}}` |
| `line_edit` | `/writer line-edit` | `{{spec}}`, `{{instruction}}` |

```yaml
workflow_prompts:
  polish: |
    Polish Beat {{beat}} of {{spec}}. Author request: {{instruction}}
    Show the proposed changes in this conversation.
    Read writer_get_context and use writer_apply_polish for exact localized replacements.
    Preserve the contract, meaning, continuity, and canonical callout.
    Record fresh acceptance evidence and required continuity, commit the correction,
    and renew the quality gate before completion.
    If the request needs a contract or continuity change, stop and recommend /writer beat edit.
```

`spec` is the project-relative sealed spec path, `beat` is one-based, and `instruction` is the
author's command text. Substitution is literal and single-pass; inserted text is never evaluated
as another template. Unknown workflows, empty values, malformed placeholders, and missing or
unsupported placeholders are configuration errors detected before workflow mutations.

Only the selected workflow template is sent. These templates control command instructions, while
`style`, preset assets, and `profiles` still control the operation-specific writing context.
Runtime mutation guards, sealed-spec protection, validation, and commit rules remain enforced
regardless of the template. Tool result messages and internal error diagnostics are not templates.

## `execution`

| Key | Default | Purpose |
|---|---:|---|
| `execution.max_estimated_input_tokens` | `16000` | Hard preflight ceiling for each isolated request, using the serialized request estimate plus a 15% margin. |
| `execution.max_output_tokens` | `8192` | Absolute output ceiling; the actual per-beat limit is reduced from the beat's target length. |
| `execution.repair_attempts` | `1` | Additional calls allowed after malformed output or failed mechanical validation; only `0` or `1` is legal. |

These are legacy isolated-engine settings, retained for configuration compatibility and engine
tests. They do not govern `/writer execute`, which now uses the normal Pi conversation, model
settings, and usage tracking. The bounded writer brief still uses the `prompt` budgets above;
those budgets do not limit the entire conversation. Existing `.writer/execution.json` files are
historical records and are not used for foreground execution status.

## `provider`

Native Google/Vertex Gemini requests get explicit adjustable safety thresholds. `BLOCK_NONE`
disables blocking by these probability filters; it does not guarantee that the model will produce
every requested scene. Gemini 2.5 and 3 already default these filters to `OFF`.
Child-safety and other core harms remain blocked by Google and cannot be turned off.
See [Google's safety settings](https://ai.google.dev/gemini-api/docs/safety-settings).

| Key | Default | Meaning |
|---|---|---|
| `provider.gemini.safety_threshold` | `true` | Boolean toggle: inject writer-owned safety settings into Gemini requests. |
| `provider.gemini.safety_threshold_value` | `BLOCK_NONE` | Threshold used when the toggle is true: harassment, hate speech, sexually explicit, and dangerous content. |
| `provider.gemini.service_tier` | `inherit` | Capacity tier for direct Google/Vertex Gemini requests. |
| `provider.gemini.or_service_tier` | `flex` | Capacity tier for OpenRouter-routed Gemini requests (OpenRouter forwards it to Google). |

Safety threshold legal values are `BLOCK_NONE`, `OFF`, `BLOCK_ONLY_HIGH`, `BLOCK_MEDIUM_AND_ABOVE`,
and `BLOCK_LOW_AND_ABOVE`. Service-tier legal values are `flex`, `priority`, `standard`, and
`inherit`; `null` is accepted as `inherit` for every tier key. Legacy configs that set
`safety_threshold` to a threshold string still work: the string enables the toggle with that value,
while `inherit` or `null` disables it.

The safety toggle applies to direct Google/Vertex requests (`config.safetySettings`) and to
OpenRouter's documented top-level `safety_settings` pass-through. Other chat-compatible gateways
keep their own safety settings.

Service tiers are route-scoped because the endpoints differ:

- `service_tier` governs the native Google Generative AI / Vertex SDK shape
  (`contents` + `config`). `inherit` (the default) matches Google's documented default of
  standard. Direct `flex` requests discounted capacity with 1–15 minute queue targets and
  best-effort availability: when Flex capacity is full the API returns `503 UNAVAILABLE` and
  never falls back to standard, so pin `flex` only on keys with Flex capacity. The harness sends
  the documented `X-Server-Timeout: 600` patience hint for direct Flex requests.
- `or_service_tier` governs OpenRouter-routed
  Gemini requests via top-level `service_tier`; OpenRouter validates and forwards it (Flex served
  at its own upstream), which is why the default differs from the direct route.
- Other chat-compatible gateways are never sent a tier: their contracts are undocumented, and a
  silently dropped tier is indistinguishable from a silently lost discount.

`priority` costs more for lower latency; `standard` explicitly pins the standard tier. Actual
billing depends on the served tier reported in `usageMetadata.serviceTier`. See
[Google Flex](https://ai.google.dev/gemini-api/docs/generate-content/flex-inference),
[Google Priority](https://ai.google.dev/gemini-api/docs/priority-inference), and
[OpenRouter service tiers](https://openrouter.ai/docs/guides/features/service-tiers).

The rewriter detects the payload shape and provider before applying policy:

- native Google Generative AI SDK requests (`contents` + `config`) receive `config.safetySettings`
  and `config.serviceTier`;
- native Vertex Gemini requests also get `X-Vertex-AI-LLM-Shared-Request-Type: flex` (and
  `X-Vertex-AI-LLM-Request-Type: shared` so Provisioned Throughput is not used first);
- OpenRouter Gemini requests (`messages`, model id matching `gemini`, provider `openrouter`)
  receive top-level `service_tier` and top-level `safety_settings`, the envelope OpenRouter
  forwards to Google (mirroring SillyTavern's pass-through, including the civic-integrity
  category);
- every other chat-compatible Gemini request is left completely unchanged: those gateways share
  no documented safety-settings or service-tier contract. Google's `extra_body` feature envelope
  is not a portable parameter.

Existing `service_tier` / `serviceTier` values are left unchanged so a later payload rewrite cannot
override an explicit request. Interactive Vertex header defaults preserve existing headers
case-insensitively, including Pi's explicit `null` deletion markers. The same rewrite runs on interactive turns, isolated
`/writer execute` engine calls, and timeline bootstrap completions. Non-Gemini payloads are left
unchanged. `/writer config` reports the effective values. An older OpenRouter-only Flex extension
is redundant once this package is loaded; disable it to avoid double-handling.

## `logs`

The writer keeps readable daily logs under `.pi/logs` (`writer-YYYY-MM-DD.log`, one line per
event, plus JSON request dumps under `.pi/logs/requests/`). Logging never blocks or fails the
writer flow.

| Key | Default | Meaning |
|---|---|---|
| `logs.level` | `errors` | `off` logs nothing. `errors` logs failures: stream errors, model refusals, invalid outputs, validation failures, request-guard aborts — with usage, the provider error text, and the failed request dumped as JSON. `attempts` also logs every isolated execution attempt and conversation request summary. `full` additionally dumps every provider request payload as JSON. |

Model refusals (a text-only response with no `writer_submit_beat` call and refusal phrasing) are
classified as `refused` attempts, distinct from `invalid-output`, and carry the refusal excerpt in
the attempt error. Refusals are sampled model decisions, not filter blocks: the same prompt can
pass or refuse across attempts, so repair attempts genuinely help.

## `profiles`

Profiles decide which story context classes an operation may receive. Omitted operations or flags
inherit the defaults shown in the complete example.

| Flag | Adds when available |
|---|---|
| `contract` | Active beat contract from the sealed spec. |
| `prose` | Story text from the target manuscript: preceding-beat prose while drafting, or active-beat prose for later operations. |
| `lore` | Lore files linked directly from the active beat contract. |
| `proseRules` | Global writing instructions listed under `style.rules`; these describe how to write and contain no manuscript prose. |

Profiles control story context, while presets control instruction assets. They are separate
mechanisms: a draft profile can allow lore while the preset determines which prose and system files
instruct the model.

`proseRules: false` removes global `style.rules` for that operation. It does not remove a preset's
operation-specific `prose` asset: preset assets are an explicit loadout choice. Despite the similar
names, the profile's `prose` flag controls manuscript context, while a preset's `assets.prose` is a
writing-instruction file.

## `thinking_level`

`thinking_level` is the writing default for Pi's reasoning effort. Allowed values are `off`,
`minimal`, `low`, `medium`, `high`, `xhigh`, and `max`. The default is `medium`. Pi clamps the
value to a level the active model supports.

Activating a preset, or restoring one on session start, applies this level. A preset may override
it with its own `thinking_level`.

## `presets`

A preset is a named loadout containing an optional Pi model ID and zero or more instruction assets.
It lets the writing harness change model-facing instructions as one coherent unit without editing
Pi's project-wide `SYSTEM.md`, editing `AGENTS.md`, or manually shuffling prompt files between
sessions. A configured preset `system` is nevertheless a real per-turn base-prompt replacement.

### What loadouts can express

| Use case | How the loadout helps |
|---|---|
| Model-specific calibration | Tie a provider/model to the system, append, prose, spec, and review prompts written for that model's strengths and quirks. |
| Genre-specific writing | Keep distinct prose contracts for mystery, romance, horror, comedy, literary fiction, or any other genre without changing project governance. |
| Language and localization | Select writing instructions for another language, dialect, register, dialogue convention, or translation workflow. |
| Voice and audience | Switch between POV, tense, age category, formality, serial-fiction cadence, or other editorial contracts. |
| Workflow phase | Give specification, drafting, and review operations different instructions instead of injecting one enormous universal prompt. |
| Model evaluation | Compare models with their own tuned prompt sets while keeping the same sealed spec, lore, manuscript, and ledger. |
| Shared defaults with local variation | Inherit a common loadout from a symlinked `.pi/`, then replace only the model or affected assets in `writer.override.yaml`. |

The result is scoped flexibility: the loadout may own the effective base prompt, while Pi continues
to supply `AGENTS.md`, loaded skills, append-system configuration, and the working directory.

### Example loadout

```yaml
presets:
  literary-draft:
    model: provider/model-id
    thinking_level: medium
    assets:
      system: .pi/presets/common/system.md
      append: .pi/presets/literary/append.md
      prose: .pi/presets/literary/prose.md
      spec: .pi/presets/common/spec.md
      review: .pi/presets/literary/review.md
```

`/writer preset literary-draft` activates the loadout. If `model` is present, activation
also asks Pi to switch models; activation fails atomically if that provider/model is unavailable or
unauthenticated. On session start, the extension also restores the configured model for the active
preset when Pi has started with a different model. A missing, `null`, or blank model leaves Pi's
current model unchanged. Activation always applies `thinking_level` (preset override, else the
project default).

### Asset slots by operation

| Operation | Base slots | Supplemental slots |
|---|---|
| `spec` | `system`, `append` | `spec` |
| `draft` | `system`, `append` | global `style.rules`, then `prose` |
| `validate` | `system`, `append` | none |
| `accept` | `system`, `append` | none |
| `commit` | `system`, `append` | none |
| `review` | `system`, `append` | global `style.rules`, then `prose`, `review` |
| `polish` | `system`, `append` | global `style.rules`, then `prose` |
| `line-edit` | `system`, `append` | global `style.rules`, then `prose` |

When `system` is present, its contents replace Pi's existing base prompt for that turn. The
extension then adds Pi's append-system text, the loadout's `append`, project context files such as
`AGENTS.md`, loaded skills, and the current working directory. Stable writer instructions follow
those sources; beat-specific context is delivered separately as a hidden transient message. If a preset omits
`system`, Pi's existing system prompt remains in place; an `append` asset can still be added.
Duplicate append text is suppressed.

Isolated `/writer execute` requests are deliberately narrower: they use the selected writer assets
and bounded story sources, but do not copy Pi's coding prompt, project context files, skill catalog,
generic tool schemas, or conversation history.

This has the same consequence as Pi's own custom system-prompt feature: the replacement does not
retain Pi's default coding-assistant persona, built-in tool descriptions, or default behavioral
guidelines. Tools remain registered and callable, but a replacement intended to guide tool use must
state that guidance itself. Project context, skills, append-system text, and the working directory
are retained because Pi normally attaches those after a custom prompt too.

Supplemental asset order is the order shown in the table. Omitted, `null`, or blank slots are
skipped. Every non-empty asset path must be project-relative and remain inside the project. The
accepted `lore` asset slot is currently not selected by any operation; linked canon comes from
`paths.lore` under profile control instead.

## `spec`

| Key | Default | Meaning |
|---|---|---|
| `spec.require_sealed` | `true` | Require `status: sealed` and a string `sealed` value in the selected spec's YAML frontmatter. |
| `spec.validator` | `null` | External validator script invoked by `python3` during beat validation. |
| `spec.callout_type` | `tip` | Obsidian callout admonition type used by the beat marker, e.g. `[!tip]`. |
| `spec.callout_separator` | `, ` (comma-space) | Text inserted verbatim between location and time inside the beat marker. |

The validator is the one path allowed to be absolute. A relative validator path resolves from the
project directory. `null`, a blank string, or a nonexistent file is reported by `/writer config`;
validation is blocked rather than silently treated as passing.

`callout_type` and `callout_separator` are the single source of truth for the beat marker grammar:
every part of the extension that parses or writes a beat callout derives its pattern from these two
values instead of hardcoding the grammar independently, and `validateBeat` passes them to the
external validator as explicit `--callout-type=`/`--separator=` flags on every invocation. A custom
`spec.validator` must accept those flags (or ignore unrecognized arguments); the bundled
`silly-agents/skills/story-spec/scripts/validate_beat.py` accepts them, defaulting to the same
`tip`/comma-space grammar. `callout_separator` is inserted verbatim with no automatically added
spacing — the value itself must carry any leading/trailing space you want (e.g. `", "` renders
`Location, HH:MM`; `" — "` renders `Location — HH:MM`). Since trailing whitespace in an unquoted
YAML scalar is stripped, quote the value in `writer.yaml` whenever it has meaningful padding. See
[story-spec integration](integrations.md#beat-callout-standard) for the exact grammar.

## Shared configuration and project overrides

The extension first reads `.pi/writer.yaml`, then deep-merges `writer.override.yaml` from the
project root. This layout is designed for a shared or symlinked `.pi/`:

```text
FooVault/
├── .pi/
│   ├── writer.yaml                  # shared defaults
│   └── presets/
└── FooProject/
    ├── .pi -> ../.pi
    └── writer.override.yaml         # Foo-specific choices
```

Mappings merge recursively. Scalars replace inherited scalars. Lists, including `style.rules`,
replace the inherited list instead of appending. Preset assets merge by slot.

Shared `.pi/writer.yaml`:

```yaml
presets:
  prose:
    model: provider/shared-model
    assets:
      system: .pi/presets/common/system.md
      prose: .pi/presets/common/prose.md
      review: .pi/presets/common/review.md
```

Project-root `writer.override.yaml`:

```yaml
presets:
  prose:
    assets:
      prose: ProjectRules/prose.md
      review: null
```

The merged preset retains `model` and `system`, replaces `prose`, and removes `review`. Empty
strings remove inherited preset slots too. Paths in both files still resolve from the project root,
including paths lexically written in the shared, symlinked file.

## Auditing the result

Run:

```text
/writer config
```

The audit reports all discovered problems in one pass: configuration parsing, the `.pi` directory,
configured project directories, fallback style files, rule files, every preset asset, and the
validator. It does not create missing prompt assets or specs. Use `/writer init` only for the three
configured project directories.
