# Workflow

## Install the extension

Run Pi from the writing project, which may be a subdirectory of an Obsidian vault.

Install a tagged package and record it in the project's `.pi/settings.json`:

```bash
cd /path/to/FooVault/BarProject
pi install -l git:github.com/delfianto/pi-creative-writing@v0.1.0
```

For extension development, link the source directory locally instead:

```bash
mkdir -p /path/to/FooVault/BarProject/.pi/extensions
ln -s /absolute/path/to/pi-creative-writing/src \
  /path/to/FooVault/BarProject/.pi/extensions/pi-creative-writing
```

The package manifest declares `src/index.ts`; the development symlink exposes that same entry point
as `.pi/extensions/pi-creative-writing/index.ts`. Do not add another nested `extensions/` directory
inside this repository.

Copy the example configuration if the project does not already have shared configuration:

```bash
mkdir -p /path/to/FooVault/BarProject/.pi
cp /absolute/path/to/pi-creative-writing/examples/writer.yaml \
  /path/to/FooVault/BarProject/.pi/writer.yaml
```

After installing or changing extension code, run Pi's `/reload` command. The writer extension does
not implement its own reload mechanism.

## Prepare story artifacts

Run:

```text
/writer init
/writer config
```

`init` creates only the configured `Lore`, `Scenes`, and `Specs` directories. `config` audits the
merged configuration and its paths.

Before selecting a story, use the external `story-spec` workflow to prepare:

- a convention-named sealed spec such as `Specs/1.04.2/1.04.2-10-Spec.md`;
- a matching `Specs/1.04.2/1.04.2-20-Exec.md` ledger;
- the manuscript path declared by the spec's `target` frontmatter field;
- any linked lore and prose-contract files needed by the project.

The extension intentionally does not synthesize missing specs or ledgers. See
[Skill integration](integrations.md) before configuring the external validator.

## Bootstrap continuity for an existing manuscript

Timeline initialization is optional and explicit:

```text
/writer timeline init
```

The extension recursively discovers Markdown beneath `paths.scenes`, orders files by numeric
`order` or `chapter` frontmatter when both are available and otherwise by natural path order, then
shows chapter count, word count, approximate input tokens, pass count, selected model, and output
path. Nothing is written until the confirmation is accepted.

Initialization runs in the background. Every chapter analysis uses Pi's active model registry with
a fresh direct-completion context containing no tools, extensions, skills, project context files,
or active-chat history. The worker
receives only its extraction contract, one small preceding continuity capsule, and the source being
analyzed. A long chapter is split by canonical beat callouts, `***` scene separators, or bounded
overlapping chunks, then rolled up from those compact segment capsules.

Manage the job with:

```text
/writer timeline
/writer timeline cancel
/writer timeline resume
```

Cancellation stops the current worker and preserves completed chapters. Resume re-discovers source
files, skips completed chapters whose SHA-256 digest is unchanged, retries failed chapters, and
requeues changed sources. One chapter failure does not discard successful entries.

To intentionally replace a completed index:

```text
/writer timeline rebuild
```

Rebuild asks for confirmation and writes timestamped `.bak` copies of the old Markdown timeline and
machine index. Initialization progress lives in `.writer/timeline-init.json`; machine-readable
entries live in `.writer/timeline.json`; the configured `continuity.timeline` file is the concise
Obsidian-readable view.

Use `/writer timeline audit` to detect missing sources, stale hashes, duplicate sources, unindexed
chapters, and extraction warnings. The audit does not silently repair or reinterpret prose.
For a semantic plot-logic check, ask the active model a focused question; it can call
`writer_get_timeline` with thread/entity terms and, when appropriate, `whole_project: true`. This
keeps each check under `continuity.max_context_chars` instead of injecting the complete index.

## Select the project state

```text
/writer spec
/writer preset
/writer mode draft
/writer status
```

Calling `/writer spec` without a path opens a recursive selector beneath `paths.specs`. Picker
filenames must match one of these shapes:

```text
1.01.1-10-Spec.md
10.1-10-Spec.md
```

The basename must be `<numeric-chapter>.<revision>-10-Spec.md`. Interactive discovery and direct
selection both require that `story-spec` convention.

The command also strips a leading `@` from a Pi file-reference token and accepts one matching pair
of surrounding quotes:

```text
/writer spec Specs/1.04.2/1.04.2-10-Spec.md
/writer spec @Specs/1.04.2/1.04.2-10-Spec.md
/writer spec "Specs/1.04.2/1.04.2-10-Spec.md"
```

Pi's generic `@` completion behavior belongs to Pi itself; the extension receives the completed
argument and normalizes it. Interactive `/writer spec` is the dependable extension-owned picker.

Selection verifies the spec, its seal when required, and the adjacent run ledger before saving
state. `/writer spec clear` unselects it without modifying either file. Mode, spec, and preset
selection are stored in project-local `.writer/session.json`.

## Execute the selected spec

Once the footer shows `Writer ✓`, the normal transaction is:

```text
/writer execute
```

The checkmark means the selected sealed spec, adjacent ledger, validator, mode, active preset, and
operation-specific prompt assets are ready. `/writer config` remains the broader audit of every
configured path, including inactive presets.

`/writer execute` writes one beat in the main Pi conversation and stops after its commit. The
author sees complete prose before it is saved. One `writer_submit_active_beat` call performs the
guarded open, write, validation, evidence, continuity, and commit transitions sequentially inside
the harness. The bounded writer brief supplies the active sealed contract and selected
story context alongside the normal conversation. The configured `story-spec` validator and all
commit gates remain authoritative. Revisions and diagnostics stay visible, and the author can
interrupt or redirect writing using Pi's normal controls.

`/writer execute next` remains an alias for this one-beat boundary. To deliberately run every
remaining beat, use:

```text
/writer execute all
```

Execution of all remaining beats confirms the model and beat count, then continues sequentially in
the same conversation, refreshing filesystem context after each commit. It stops on an unresolved
failure and never starts complete-target review automatically. Use `/writer execute status` for
filesystem progress and `/writer execute cancel` to interrupt writing and clear its requested scope.
Saved prose and checkpoints remain recoverable. Usage and cost are tracked by the normal Pi session;
the old isolated-request token ceilings do not apply.

## Reset and reimplement a spec

For a clean model comparison against the same sealed contract:

```text
/writer reset
```

The command resolves the currently selected spec and shows the exact ledger, manuscript, review,
and timeline effects before asking for confirmation. On approval it:

1. leaves the sealed `-Spec.md` byte-for-byte unchanged;
2. archives execution, manuscript, and gate snapshots in Changes and resets Exec beats to `pending`;
3. removes validation results, word counts, acceptance evidence, notes, and Final Verification
   checks from the previous attempt;
4. deletes the target manuscript while retaining Gate history as stale;
5. removes only that manuscript's entry from the derived timeline; and
6. clears an unfinished full/next execution scope while preserving mode and preset selection.

The operation does not create a backup because a Git-managed writing vault already provides
recovery and comparison. Confirm the vault is committed when the previous attempt must remain
recoverable. After resetting, optionally select another preset and run `/writer execute`; a
configured `manuscript.template` is applied when the new target is first created.

### Internal transaction

#### 1. Open

The writer transaction tool moves the first non-passed beat from `pending` to `drafting`. It does
not write prose. A new spec's target manuscript does not need to exist yet. Mode selection does not
alter ledger state, and an already validating beat must not be reopened. The old direct beat
commands remain hidden recovery interfaces rather than the normal workflow.

#### 2. Draft

During `drafting`, or while repairing a `validating` or `blocked` beat, the model can call
`writer_replace_active_beat` with three fields:

- `location`: non-empty, containing no newline and not containing the project's configured
  separator (see `spec.callout_separator`);
- `time`: a 24-hour time in exact `HH:MM` form;
- `prose`: active-beat prose without a beat callout.

The tool constructs `> [!tip] Location, HH:MM` (using the project's configured callout type and
separator; `tip`/`, ` by default), creates the project-contained target and
its parent directories when this is the first draft, then creates or replaces that callout's span
and verifies the persisted callout and prose. If `manuscript.template` is configured, a missing
target is initialized from that Markdown file before the first callout is appended. The template is
never applied to an existing target. The model should not probe or pre-create a missing target with
generic filesystem tools. The guarded tool cannot write a later beat, accept empty prose, or accept
a beat separator inside the prose argument.

Calling the tool again replaces the same span, which supports iteration without widening the write
boundary. A repair during `validating` or `blocked` clears the old validation record and acceptance
evidence because both describe the previous prose. Run validation and record evidence again before
commit.

#### Manuscript frontmatter

The active manuscript's YAML metadata may be maintained with Pi's ordinary `edit` tool. Before
allowing the call, the mutation guard applies every requested replacement in memory, parses the
resulting frontmatter as YAML, and compares the complete body after frontmatter with the original.
The edit proceeds only when the body is exactly identical. This supports both metadata changes and
adding frontmatter to a plain manuscript without opening a prose-mutation loophole.

The exception applies only to `edit`, not `write`. Malformed YAML, ambiguous replacements,
overlapping batched replacements, and any prose or body-whitespace change remain blocked. When the
target does not exist yet, let `writer_replace_active_beat` create it from `manuscript.template`
before attempting metadata maintenance.

#### 3. Validate

The transaction tool moves a drafting beat to `validating`, extracts the `~X` word target from
its `### Beat N: … (~X words)` spec heading (the label after the number is optional and may be
in any language, e.g. `(~600)` or `(~500 kata)`), verifies the ordered canonical callouts, and
executes:

```text
python3 <spec.validator> \
  --target <resolved-manuscript-path> \
  --beat <one-based-beat-number> \
  --target-words <X>
```

The script must print the expected JSON result. The extension records status, word count, warnings,
and errors in the run ledger. A failed result does not pass or commit the beat; repair the prose and
run validation again. In the current command workflow the ledger remains `validating` after a
reported failure.

#### 4. Record acceptance evidence

For every acceptance criterion, record a concise location or observation proving the manuscript
satisfies it:

Acceptance is allowed only while validating. The Exec checklist operationalizes the sealed Spec's
requirements and may reword, combine, split, or extend them. Semantic coverage is assessed by the
writer and quality review; the extension does not compare natural-language criteria by text or
count. Every Exec checklist item requires non-empty evidence and cannot be accepted twice.

#### 5. Commit

The transaction tool moves the beat to `passed` only if a passing mechanical validation is recorded
and every acceptance criterion is checked with evidence. When `continuity.require_on_commit` is
true, the model must first call `writer_record_continuity` for the active validating beat; its
capsule must match the current manuscript digest. The next non-passed beat then becomes active.
Committing does not edit or reseal the story spec.

## Targeted beat correction

```text
/writer beat edit 2 tighten the argument and remove the repeated exposition
```

An unfinished active beat is repaired in place. For a passed beat, story-spec first distinguishes
a prose repair from a contract change. Repairs that fulfill unchanged requirements remain in the
same version, even after finalization. The model calls `writer_begin_correction`, refreshes context,
writes only that beat, validates, records fresh criterion evidence and required continuity, then
commits. Prior checkpoints and exact prose changes remain in Changes history.

Only changes to the sealed contract or established semantic continuity increment the version.
Create a sibling identity folder with a complete Spec and selective Exec. Put project-relative
`base_spec`, one-based `affected_beats`, `contract_changed: true`, and the rationale in the new spec
before sealing. `writer_activate_revision` checks the immediate next version, same chapter/target
and beat count, exact inherited contracts/checkpoints, and affected beats pending.
See [artifact lifecycle](artifacts.md) for the schema.

## Completed-beat polish

```text
/writer polish 2 remove the repeated sentence and tighten the reply
```

Polish is available after every beat passes, including finalized execution. Exact localized
replacements stay within one canonical span and pass mechanical validation before publication.
Applying polish opens same-version correction verification, records the patch in Changes (and the
legacy-compatible Polish Log), and makes the gate stale. Fresh acceptance evidence and commit are
required. Current continuity capsule digests can be refreshed for meaning-preserving edits; missing
or stale continuity requires new evidence. Broad repairs use `/writer beat edit`; contract changes
use a new version. Cancel before applying with `/writer polish cancel`. If an interrupted apply
already opened a correction, cancelling polish does not erase that verification obligation.

## Whole-scene line edit

```text
/writer line-edit remove repetitive wording and vary sentence openings without changing the narrative
```

Line edit is available after every beat in the selected scene has a verified passing checkpoint. It
gives the editor the complete target scene, accepts one proposal containing the full replacement
prose for every changed beat, and mechanically validates the combined candidate before changing the
manuscript. The harness then archives, applies, and reverifies those beats sequentially in canonical
order. The user issues one scene-level request; the internal queue preserves the invariant that only
the first non-passed beat is active. Callouts, unchanged beats, the sealed contract, events,
chronology, continuity, and acceptance outcomes must remain unchanged. A contract or narrative
change uses `/writer beat edit` instead. `/writer line-edit cancel` abandons the remaining queue; if
a beat correction is already active, that beat still requires verification and commit.

## Quality gate

Use a separate reviewer invocation to analyze the complete target against the declared prose
rules. Submit its actual report through `writer_record_gate`; supply the reviewed manuscript hash,
reviewer/model, ordered rule-file hashes, findings report, and pass/fail verdict. The harness
retains attempts and rejects stale hashes; it does not invoke or impersonate the reviewer.

After all beats pass, `writer_finalize` accepts ordered Final Verification criterion/evidence
records and requires a passing gate for the current manuscript, sealed spec, and rulesets.
Beat execution does not launch this completion pipeline. Review and finalization remain explicit so
the drafting model is never treated as its own independent reviewer.

## Command reference

| Command | Effect |
|---|---|
| `/writer` | Open the state-aware writer dashboard. |
| `/writer help` | Show the concise public command guide. |
| `/writer init` | Create configured lore, scene, and spec directories without overwriting files. |
| `/writer status` | Show mode, selected spec, target, active beat, and ledger state. |
| `/writer config` | Audit merged config, directories, prompt assets, and validator paths. |
| `/writer mode [name]` | Interactively or directly select `brainstorm`, `spec`, `draft`, `rewrite`, `critique`, or `lore`. |
| `/writer spec [path]` | Interactively select or directly activate a spec. |
| `/writer spec clear` | Unselect the spec without changing story artifacts. |
| `/writer preset [name]` | Interactively select or directly activate a preset. |
| `/writer preset list` | List configured loadouts. |
| `/writer preset clear` | Clear the preset and return to fallback `style` assets. |
| `/writer context` | Show the raw bounded snapshot for the active beat. |
| `/writer prompt` | Show the resolved operation, brief, manifest, and budget information. |
| `/writer debug [USER_INPUT]` | Dry-run the effective ephemeral interactive system prompt, optional simulated user input, resolved assets, manifest, and budgets without invoking the model. |
| `/writer execute [next\|all]` | Write one beat visibly in the conversation; `next` is an alias and `all` confirms sequential execution. |
| `/writer execute status` | Show foreground execution scope and filesystem progress. |
| `/writer context status` | Inspect bounded outgoing history, retained author directions, and provider request size. |
| `/writer execute cancel` | Interrupt foreground writing, clear execution scope, and preserve saved story state. |
| `/writer polish N INSTRUCTION` | Apply a recorded same-version polish, then require fresh evidence and commit. |
| `/writer polish cancel` | Abandon the open polish transaction without changing story artifacts. |
| `/writer line-edit INSTRUCTION` | Apply one meaning-preserving editorial pass to the complete selected scene, then reverify each changed beat. |
| `/writer line-edit cancel` | Abandon an unsubmitted line edit or its remaining queued beats. |
| `/writer reset` | Confirm deletion of the current attempt and reset the selected sealed spec to a clean Beat 1 execution. |
| `/writer beat edit N INSTRUCTION` | Repair the active beat or initiate a controlled revision for a passed beat. |
| `/writer timeline` | Show bootstrap state, indexed entry count, model, and output path. |
| `/writer timeline audit` | Check timeline files, source hashes, coverage, and extraction warnings. |
| `/writer timeline init` | Confirm and start one-time chapter discovery and isolated analysis. |
| `/writer timeline resume` | Retry pending/failed/changed chapters while skipping current completed entries. |
| `/writer timeline cancel` | Abort the active worker after preserving its checkpoint. |
| `/writer timeline rebuild` | Back up and deliberately replace an existing index. |

`/writer debug` intentionally displays project instructions and loaded skill metadata that Pi places
in the effective system prompt. Treat its output as local diagnostic data. It represents the payload
after this extension's composition step; extensions loaded later and provider-level request hooks
may still alter the actual request. For readability, the display normalizes CRLF and lone carriage
returns to line feeds; this presentation-only normalization does not alter the model prompt. The
leading `routing` section reports whether the writer harness or beat prose occurs in the stable
system prompt or only in the transient writer context. No active spec is required: in that case,
debug resolves the configured mode and preset but reports the beat-dependent context as omitted.
Large YAML comment banners and blank lines separate the stable system, transient context, and
simulated user payloads so each boundary can be grepped or found by eye.

Pi discovers skills independently of writer presets. It always places the name, description, and
location of every model-invocable discovered skill in `<available_skills>`; the full `SKILL.md` is
loaded only when invoked. A project `.agents` symlink to a shared skill repository therefore exposes
that repository's complete catalog. Use `pi --no-skills --skill PATH ...` when a writing session
should advertise only explicitly selected skills. `--no-context-files`/`-nc` controls
`AGENTS.md`/`CLAUDE.md` separately and does not disable skills. Pi also walks ancestor directories,
so a vault-level and project-level `AGENTS.md` are both normally placed in the system prompt. See
[Pi context files and selective skills](pi-context.md) for precedence, risks, and a lean launch
recipe.

The widget above Pi's editor shows the selected spec, mode, and preset. `Writer ✓` means the active
execution—not every inactive preset—is ready. It refreshes on session start and workflow changes.
`/writer status` remains the authoritative detailed view.

## Model tools

| Tool | Mutation | Intended use |
|---|---|---|
| `writer_get_status` | None | Let the model inspect the legal active beat. |
| `writer_get_context` | None | Let the model inspect the source-cited raw context snapshot. |
| `writer_get_timeline` | None | Retrieve recent and query-matching continuity under the configured hard budget. |
| `writer_submit_active_beat` | Target manuscript, ledger, optional continuity | Write one visible prose candidate, then validate, record all evidence and continuity, and commit through one guarded call. |
| `writer_complete_active_beat` | Ledger, optional continuity | Validate and commit already-applied polish or line-edit prose with all evidence in one guarded call. |
| `writer_manage_active_beat` | Run ledger | Open, validate, accept, or commit only the legal active beat. |
| `writer_activate_revision` | Session selection only | Select a sealed immediate contract revision whose metadata, materialized spec, and selective ledger agree. |
| `writer_begin_correction` | Exec, Gate metadata, Changes | Archive a passed checkpoint and open same-version revalidation. |
| `writer_record_gate` | Gate, Exec review status | Record actual separate-review evidence with current manuscript and ruleset hashes. |
| `writer_finalize` | Exec | Verify the current gate and final evidence, then mark execution complete. |
| `writer_apply_polish` | Target manuscript, run ledger, continuity digests | Apply exact completed-beat replacements, validate them, and append an auditable polish record. |
| `writer_replace_active_beat` | Target manuscript only | Construct the canonical callout and replace its active prose span. |
| `writer_record_continuity` | Timeline Markdown and machine index | Upsert only the active validating beat's bounded capsule using extension-owned source metadata. |

The replace tool is available while the active ledger beat is `drafting`, `validating`, or
`blocked`; repairs clear stale verification. The model can request transitions only through the
guarded transaction tool, which applies the same filesystem services as the hidden recovery
commands.

## Recovery and common failures

Use bare `/writer` after restarting Pi or losing conversation context. Its dashboard derives legal
actions from the selected spec and ledger.

- **No active spec:** run `/writer spec`, or inspect `/writer config` and the specs directory.
- **Missing Exec ledger:** create it through the `story-spec` workflow; selection will not fabricate
  one.
- **Spec is not sealed:** finish and seal the external spec, or deliberately disable
  `require_sealed` for a non-production workflow.
- **Missing `Memory` directory:** this extension has no `Memory` path or Markdown-memory
  requirement. Check another skill or stale configuration producing the error.
- **Malformed beat callouts:** repair wrong callout types, invalid location/time syntax, duplicates,
  gaps, or out-of-order separators before drafting or validating. Legacy HTML markers are rejected.
- **No validator configured:** set a compatible script and rerun `/writer config`; validation never
  silently skips this gate.
- **Preset model unavailable:** authenticate the provider or remove/change the preset model. The
  previously active preset remains unchanged when activation fails.
- **Prompt asset omitted:** omit the preset slot or set it to `null`/`""`; do not point it at a
  nonexistent placeholder file.
- **Timeline bootstrap interrupted:** run `/writer timeline`, then `/writer timeline resume`; completed
  unchanged chapters are not analyzed again.
- **Timeline source is stale:** run `/writer timeline audit`; resume an incomplete bootstrap, record
  the current active beat again, or deliberately rebuild an old completed index.
- **Commit asks for continuity:** `continuity.require_on_commit` is enabled and the active validating
  beat has no capsule matching the current manuscript. Ask the model to record continuity before
  committing.
- **Changed extension not visible:** run Pi's `/reload`.
