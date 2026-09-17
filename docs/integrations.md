# Integration with writing skills

`pi-creative-writing`, `story-spec`, and `spicy-writer` solve different parts of the same workflow.
They should cooperate through Markdown artifacts rather than duplicate one another's authority.

![Responsibility map for story-spec, pi-creative-writing, prose contracts, and spicy-writer](assets/integration.svg)

## Responsibility map

| Component | Primary responsibility | Does not own |
|---|---|---|
| `story-spec` skill | Plan, revise, seal, validate, and track a beat contract using its artifact conventions. | Prose voice, unrestricted manuscript editing, canon invention after sealing. |
| `pi-creative-writing` | Execute the selected sealed contract through guarded state, context, validation, evidence, and commit. | Creating/sealing the plan, declaring canon, or judging the whole completed work. |
| Prose contract | Define project-specific prose voice and stylistic constraints. | Plot truth or ledger state. |
| `spicy-writer` skill | Adversarial review of completed fiction for continuity, craft, pacing, tone, and other defects. | Drafting, rewriting, establishing plot, or changing the prose contract. |

The extension is the runtime harness in the middle. It is not a replacement implementation of
either skill.

## `story-spec` relationship

The external `story-spec` skill is the upstream orchestrator. Its normal artifact family is:

```text
Specs/1.04.1/1.04.1-10-Spec.md
Specs/1.04.1/1.04.1-20-Exec.md
Specs/1.04.1/1.04.1-30-Gate.md
Specs/1.04.1/1.04.1-40-Changes.md
```

The final identity segment is the revision. The extension consumes the sealed Spec and mutable Exec.
It relies on these conventions:

- YAML frontmatter supplies `status`, a seal value, and a project-relative manuscript `target`;
- beat headings end with an approximate word target, `### Beat N: … (~X words)`; only the `~`
  and the whole number are required, so the label may be omitted or written in any language
  (`(~600)`, `(~500 kata)`, `(~600字)`), and `X` may use 3-digit group separators (`1,200`,
  `1.200`, `1 200`);
- the spec contains acceptance criteria for each beat;
- the ledger has the same ordered beats and an operational checklist covering each beat contract;
- ledger states use `pending`, `drafting`, `validating`, `passed`, or `blocked`;
- an external validator accepts target, beat number, and word target and returns JSON.

Use `story-spec` to author, revise, and seal those artifacts. Then select the result with
`/writer spec`. The extension never edits the sealed spec; it mutates the execution ledger,
guarded manuscript span, quality-gate records, and Changes history.

After all beats pass, including a finalized run, `/writer polish N <instruction>` may apply a
small contract- and continuity-neutral refinement without creating a new story-spec version. The
extension records its exact patch and validator result in the ledger and Changes history, invalidates
old verification, and requires fresh evidence/commit plus renewed quality review. Any change to a
sealed requirement or semantic continuity still belongs to `story-spec`'s versioned correction
workflow.

For broader meaning-preserving prose work, `/writer line-edit <instruction>` exposes the complete
selected scene and accepts one proposal spanning any number of its beats. The extension prevalidates
the combined candidate, then runs each changed beat through the same correction, evidence, and
commit gates in canonical order. The command does not permit contract or semantic-continuity changes.

`/writer execute` uses an extension-owned isolated call for one beat. The existing `story-spec`
validator and ledger semantics remain authoritative, but the drafting call receives one private
submission schema instead of the full conversational tool harness. `/writer execute next` is a
compatibility alias; `/writer execute all` repeats isolated transactions with fresh filesystem
context and bounded usage.
`/writer beat edit N <instruction>` uses the same skill to distinguish a same-version repair from
a contract revision. Passed beats can be repaired through `writer_begin_correction`; only contract
or established continuity changes need a new sibling version folder. The new spec contains sealed
base/affected-beat metadata and the selective Exec starts affected beats pending. See
[artifact lifecycle](artifacts.md) for the full protocol.

`/writer reset` is intended for deliberate re-execution of the same sealed contract, commonly with
a different active model preset. It resets the mutable artifacts rather than asking `story-spec` to
create a new spec revision because the required plot contract has not changed.

## Beat callout standard

The extension and the adjacent `story-spec` skill use the same canonical Obsidian callout as the
durable beat separator:

```markdown
> [!tip] Roundtable Hold, 07:15

Beat prose begins here.
```

It must use the configured callout type (default `tip`), location, the configured separator
inserted verbatim (default `, `), and a 24-hour `HH:MM` time. Beat numbering is positional — the
Nth canonical callout is Beat N; no beat number appears in the callout text. The span continues
until the next canonical callout or end-of-file. The write tool constructs this line from separate
`location` and `time` arguments; model-supplied prose must not contain it. Both this extension and
the `story-spec` validator derive the grammar from the same
[`spec.callout_type`/`spec.callout_separator`](configuration.md#spec) project config, so they never
drift apart.

Configure the upstream validator directly:

```yaml
spec:
  validator: /path/to/silly-agents/skills/story-spec/scripts/validate_beat.py
```

Before invoking it, the extension performs its own callout parse to protect context extraction and
guarded writes. The upstream script remains authoritative for ordered contiguous separators, word
counts, target margins, and runaway limits; its logic is invoked rather than copied into the
extension. `/writer config` verifies that the configured script exists.

## Prose contracts

A prose contract is stylistic authority, not story-state authority. It can describe language,
diction, tense, POV, dialogue, rhythm, heat level, forbidden habits, or other prose constraints
without changing what the sealed beat must accomplish. The extension treats it as ordinary
Markdown and does not require or recognize any particular contract format.

With no active preset, place one or more prose-contract Markdown paths in `style.rules`:

```yaml
style:
  rules:
    - .pi/rules/prose.md
```

With presets, map the contract to the `prose` slot:

```yaml
presets:
  language-variant:
    assets:
      system: .pi/presets/common/system.md
      prose: ProjectRules/prose.md
```

Draft and review operations select prose rules; spec and validation operations do not. This keeps a
voice contract from being mistaken for plot truth or mechanical validation criteria.

For projects with different languages, keep common assets in the shared `.pi/writer.yaml` and
override only the `prose`, `append`, or `review` slot from project-root `writer.override.yaml`.
This can replace the effective system prompt without modifying Pi's physical `SYSTEM.md` or using
`AGENTS.md` as a rotating prose preset. Pi-managed project instructions and skills remain attached
to the replacement.

## `spicy-writer` relationship

`spicy-writer` is a post-draft adversarial reviewer. Its contract is to read the complete target,
the governing prose contract, sealed spec/lore, and relevant diagnostic references; report defects
with evidence and severity; and avoid rewriting the story itself.

The extension supports this boundary in two limited ways:

1. `critique` mode resolves to the `review` context profile.
2. An active preset can replace the base with `system`; review adds `prose` and `review` assets.

For example:

```yaml
presets:
  completed-work-review:
    assets:
      system: .pi/presets/review/system.md
      prose: .pi/rules/prose.md
      review: .pi/presets/review/spicy-writer-contract.md
```

This configures prompt material; it does not activate or impersonate the `spicy-writer` skill. Pi
must load/invoke that skill through its own skill mechanism, and the reviewer should still produce
the report required by `story-spec`, recorded through `writer_record_gate` into `-30-Gate.md`.

The current extension context remains beat-oriented even in `critique` mode. It does not itself
load an entire completed manuscript into a reviewer or decide whether findings are fatal. The
orchestrator supplies an actual independent report; the harness records attempts and verifies
snapshot freshness before `writer_finalize`. Review presets supply context, not model invocation.

## Recommended end-to-end ownership

```text
1. Author + story-spec  → create/revise spec, ledger, and target; seal the spec
2. `/writer execute`     → generate and commit one bounded beat (`execute all` is explicit batch)
3. story-spec validator → mechanically validate each compatible manuscript beat
4. Author/extension     → record criterion evidence and commit each checkpoint
5. spicy-writer         → review the complete target through an explicit separate invocation
6. story-spec           → correct findings, finalize, or orchestrate a later revision
```

At every boundary, Markdown remains the handoff format. No model or extension session becomes a
hidden second ledger.
