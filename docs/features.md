# Features and limits

## What problem it solves

Long-form fiction drifts when an LLM is allowed to improvise the plan, edit arbitrary manuscript
regions, or treat chat history as durable state. `pi-creative-writing` narrows that job into a
filesystem transaction:

1. A sealed `story-spec` says what each beat must accomplish.
2. A mutable run ledger says which beat is active and records validation and acceptance evidence.
3. The extension compiles a bounded brief for that one operation.
4. The model may replace only the active beat through a guarded tool.
5. The extension validates and commits the beat before advancing.

This makes an interrupted session resumable and makes the actual Markdown artifacts more
authoritative than the model's recollection.

## Main features

### Gemini safety and Flex routing

Interactive turns, isolated execution, and timeline bootstrap rewrite Gemini requests so the four
adjustable harm categories use `BLOCK_NONE` by default on native Google/Vertex, and so service
tiers are requested per route. Native Google SDK payloads get `config.safetySettings` and
`config.serviceTier`; native Vertex also sends Flex PayGo headers; OpenRouter Gemini payloads get
top-level `service_tier` and `safety_settings`, both of which OpenRouter forwards to Google. Other
chat-compatible gateways are left untouched. Flex trades latency and availability for a 50%
discount; direct Flex requires a key with Flex capacity (otherwise Google returns `503
UNAVAILABLE` with no fallback to standard), so `service_tier` defaults to `inherit` while
OpenRouter defaults to `flex`. Set `provider.gemini.safety_threshold: false` to leave safety
filters at provider defaults (`safety_threshold_value` picks the threshold when it is `true`), and
`provider.gemini.or_service_tier: inherit` to keep OpenRouter's tier selection. Google's
non-adjustable core-harm blocks and model refusals still apply.

### Writer logs and refusal classification

Failures (stream errors, model refusals, invalid outputs, validation failures) append readable
entries with usage and the failed request payload to `.pi/logs/writer-YYYY-MM-DD.log`;
`logs.level` controls the volume (`off`, `errors` by default, `attempts`, `full` for full request
dumps). A text-only response with refusal phrasing and no tool call is classified as a `refused`
attempt — a sampled model decision, distinct from `invalid-output` — and the execution repair
loop re-samples it.

### Project-local operation

Pi is launched from the writing project. Configuration, state, specs, lore, and manuscript paths
are resolved from that directory, even when the project lives inside a larger Obsidian vault or
uses a symlinked `.pi/` directory.

### Sealed-spec enforcement

An active spec must have `status: sealed` and a string `sealed` value in YAML frontmatter when
`spec.require_sealed` is true. The extension reads the spec but never edits it. Runtime progress
goes into the adjacent `-20-Exec.md` ledger.

### Single-active-beat state machine

Only the first beat whose ledger state is not `passed` is active. The guarded transition path is:

![Beat state machine from pending through passed, with a blocked repair branch](assets/state.svg)

The next beat cannot open until the current beat is committed.

### Guarded manuscript replacement

The `writer_replace_active_beat` model tool writes only the active beat's callout span. It constructs
the canonical Obsidian callout from separate location and time fields, rejects separator injection
in supplied prose, verifies callout structure, and will not mutate the sealed spec. It can repair a
validating or blocked beat in place; doing so clears stale validation and acceptance evidence. When
a target does not exist, an optional project-relative `manuscript.template` is copied verbatim
before the first beat. Existing manuscripts are never templated or overwritten.

### Mechanical validation and human-readable evidence

`/writer execute` writes one beat in the main conversation, showing prose before saving it through
the guarded writer tools. Validation and criterion evidence remain visible. Commit requires passing
the configured external validator and evidence for every operational checklist item, plus required
continuity. `/writer execute all` confirms sequential execution in the same conversation; it stops
on an unresolved failure or author interruption and does not run final review.

### Controlled corrections

`/writer beat edit N <instruction>` uses same-version correction for prose repairs against the
unchanged contract, including passed beats. Prior evidence and prose changes are archived, and
fresh validation, acceptance, continuity, and quality review are required. Only contract or
established semantic-continuity changes require a new sealed version. New versions use sibling
identity folders and selective execution ledgers. See [artifact lifecycle](artifacts.md).

### Recorded completed-beat polish

`/writer polish N <instruction>` covers small prose-only edits after every beat has passed, including
finalized execution. It opens same-version revalidation without a spec version bump. Exact replacements
remain confined to one canonical span, pass the configured mechanical validator, and are recorded
with before/after hashes in Changes history and the execution ledger. Fresh acceptance evidence,
commit, and renewed quality review are required. Current continuity capsules retain their
semantics and receive new digests; stale capsules remain visibly stale. Contract, canon, chronology,
location, time, or acceptance changes still require a controlled correction revision.

### Whole-scene line edit

`/writer line-edit <instruction>` provides one editorial pass over the complete selected scene after
all of its beats pass. The model reads the whole target and submits the full replacement prose for
every beat it changes. The extension constructs and mechanically validates the combined candidate
before the first mutation, then journals and reverifies changed beats sequentially so only the first
non-passed beat remains active. This supports cross-beat repetition, rhythm, and wording edits while
preserving callouts, narrative events, chronology, continuity, and acceptance outcomes.

### Repeatable model experiments

`/writer reset` provides a confirmed destructive reset for the selected sealed spec. It preserves
the immutable contract while deleting the current manuscript attempt and review, resetting every
run-ledger beat and verification field, removing the target's derived timeline entry, and clearing
in-progress execution scope. The active preset remains selected, so it can be changed before the
next clean `/writer execute`. Git is the recovery mechanism for deleted tracked artifacts.

Generic Pi `write` and `edit` calls are blocked for the active sealed spec and run ledger. The active
manuscript permits one narrow generic-edit exception: adding or updating valid YAML frontmatter when
the resulting manuscript body is byte-for-byte unchanged. Normal prose changes must pass through
the beat-aware writer tool. Shell commands are not a filesystem sandbox, so execution instructions
also explicitly prohibit shell-based mutation of these files.

### Operation-specific context

The extension does not concatenate every prompt file. It derives an operation from the selected
mode and active beat state, applies the matching profile, resolves only the relevant preset slots,
and enforces character budgets. `/writer context` and `/writer prompt` make the source snapshot and
bounded brief inspectable; `/writer debug [USER_INPUT]` dry-runs the effective ephemeral system
prompt and user message without calling the model.

### Resumable plot continuity

`/writer timeline init` bootstraps an existing manuscript into a compact project-relative Markdown
timeline. It discovers chapters beneath `paths.scenes`, presents an estimated token/pass preflight,
and analyzes each source in a disposable model context. A checkpoint records source hashes,
attempts, failures, and completion, making cancellation and retry safe without rereading unchanged
chapters.

Oversized chapters split first at canonical beat callouts, then scene separators, and finally into
bounded overlapping chunks. Missing dates, locations, POV, and causal links remain unknown. The
index records narrative order separately from story chronology so flashbacks do not reorder the
manuscript accidentally.

After bootstrap, the model records one bounded capsule for an active validating beat through
`writer_record_continuity`. Draft and review turns receive only recent and entity-relevant capsules;
`writer_get_timeline` supports explicit long-range continuity queries without reading every chapter.

### Presets and per-project overrides

A named preset can pair a Pi model with prompt assets for drafting, specification work, or review.
One shared `.pi/writer.yaml` can be symlinked into many projects while each project keeps a
root-level `writer.override.yaml` for its language, prose contract, model, or budget differences.
Loadouts can encode model-specific calibration, genre rules, language and register, POV or audience,
and review instructions without swapping the project's `SYSTEM.md` or `AGENTS.md`.

### Interactive selection and visible status

Bare `/writer` opens a state-aware dashboard. `/writer spec`, `/writer preset`, and `/writer mode`
open Pi-native selectors when called without an argument. The extension displays its active spec,
mode, and preset in the Pi interface; `Writer ✓` means the selected execution inputs are ready.

### Configuration audit and recovery

`/writer config` checks the merged configuration and every configured path. The bare `/writer`
dashboard derives legal actions from files on disk instead of trusting chat history.

## Files the extension expects

For a spec named `Specs/1.04.2/1.04.2-10-Spec.md`, the normal artifact set is:

```text
writing-project/
├── .pi/
│   ├── writer.yaml
│   └── templates/
│       └── chapter.md             # optional first-creation scaffold
├── writer.override.yaml          # optional, project-specific
├── .writer/
│   ├── session.json              # extension selection state
│   ├── execution.json            # historical isolated execution record, if present
│   ├── timeline.json             # machine index for derived continuity
│   └── timeline-init.json        # resumable bootstrap checkpoint
├── Timeline.md                   # human-readable derived continuity index
├── Lore/                         # canon notes
├── Scenes/                       # optional project material
├── Specs/
│   └── 1.04.2/
│       ├── 1.04.2-10-Spec.md     # sealed contract
│       ├── 1.04.2-20-Exec.md     # execution states/evidence
│       ├── 1.04.2-30-Gate.md     # quality review attempts
│       └── 1.04.2-40-Changes.md  # correction history
└── Manuscript/
    └── Chapter 1.md               # target named by the sealed spec
```

`/writer init` creates the configured `Lore`, `Scenes`, and `Specs` directories. It does not invent
a spec, ledger, manuscript, lore note, review, or timeline. Timeline creation is the separate,
explicit, confirmed `/writer timeline init` operation.

## Deliberate non-features

The extension does not:

- generate or seal story specs;
- modify sealed specs or decide canon;
- create a missing run ledger;
- provide a database, embeddings, vector retrieval, or canon-owning autonomous memory;
- scan the entire vault and inject it into every turn;
- invoke `spicy-writer` or perform its review automatically;
- perform the `spicy-writer` review or rewrite prose from a review;
- rewrite or discard `AGENTS.md` or Pi-managed skill instructions when a loadout replaces the base
  system prompt.

Those boundaries are intentional. See [Skill integration](integrations.md) for artifact ownership
and validator integration.
