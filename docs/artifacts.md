# Artifact naming, corrections, and quality gates

```text
Specs/
  1.04.1/
    1.04.1-10-Spec.md
    1.04.1-20-Exec.md
    1.04.1-30-Gate.md
    1.04.1-40-Changes.md
  1.04.2/
    1.04.2-10-Spec.md
    1.04.2-20-Exec.md
```

Identity is `<chapter>.<revision>`; the final segment is the revision. Repeat it in each filename
for Obsidian/Notebook Navigator. The picker sorts numerically. Keep one identity folder directly
under `Specs/`. New versions are sibling folders. Spec/Exec are prepared by `story-spec`; Gate and
Changes appear when review or correction happens. Existing `-vN` families continue using adjacent
`-Run.md`, `-Review.md`, and `-Changes.md`; no automatic migration edits sealed vault artifacts.

## Same-version repair

`/writer beat edit N <instruction>` asks `story-spec` to classify the change. Wording, rhythm,
grammar, and repairs to fulfill existing acceptance criteria stay in the current version. Changing
beat intent, requirements, plot outcomes, or established semantic continuity requires a new version.
Edit size is not the versioning rule.

For passed beats, `writer_begin_correction` archives the old checkpoint and resumes the selected
beat at `validating`, clears its evidence and final verification, and makes the quality gate stale.
Finish any active drafting/validation transaction first. The selected correction must precede the
first unfinished beat. All unaffected passed beats remain intact. This explicit correction entry
is separate from the ordinary state machine, where passed remains terminal.

Use `writer_replace_active_beat`, validate, record fresh acceptance/continuity, and commit. Exact
before/after manuscript snapshots and digests are journaled in Changes before writing, then marked
applied; the verified checkpoint is appended before commit. History records prepared versus applied
attempts so an interrupted write is not falsely presented as completed. Spec selection/revision
activation is blocked during an open correction. Resume the correction after interruption or use
the explicit reset workflow to abandon execution; history is retained.

`/writer polish` keeps its localized replacement limits but can operate after finalization. It
validates a temporary candidate, opens a correction, records the patch, and leaves the beat requiring
fresh acceptance evidence and commit. An un-applied polish can be cancelled. A cancelled polish
that already opened a correction still requires that correction's verification.

The external validator's `--existing-beats N` argument allows revalidation inside an existing
contiguous manuscript. Ordinary drafting omits it and rejects premature later beats. Update the
configured `story-spec` validator along with this extension.

## Contract revision

New families need no separate Rev document. Put the correction metadata and rationale into the new
complete spec before sealing:

```yaml
status: sealed
sealed: 2026-09-15T10:00:00+07:00
version: 2
target: Scenes/1.04.md
base_spec: Specs/1.04.1/1.04.1-10-Spec.md
affected_beats: [2, 4]
contract_changed: true
```

`writer_activate_revision` requires the immediate next revision, same chapter and target, and the
same beat count for a focused correction. Unaffected contracts/checkpoints must match exactly;
affected or unfinished beats start pending. The previous spec/ledger stay unchanged. Existing
legacy families retain their sealed adjacent Rev metadata protocol.

## Quality gate and finalization

The orchestrator invokes a separate reviewer using `spicy-writer`, optionally a configured local
prose model. The harness does not start a model or claim independent analysis itself. Submit the
actual report through `writer_record_gate`:

- `manuscript_sha256`: exact target file digest reviewed;
- `reviewer`, `model`: actual review provenance;
- `rulesets`: ordered `{path, sha256}` entries for governing rule files, project-relative;
- `verdict`: `pass` or `fail`;
- `report`: findings, evidence, outcomes/accepted exceptions, severity tally, and verdict rationale.

The tool verifies supplied hashes and stamps the sealed spec hash. Gate frontmatter summarizes the
latest attempt; its body preserves every submitted attempt. Review quality, completeness of the
declared rules, and truthfulness of provenance remain the reviewer's responsibility; hashes verify
snapshot identity, not literary judgment or which model ran. A pass means no unresolved blocking
findings under the governing rules. Append outcomes and renewed analysis in a subsequent report.

The spec holds requirements as prose/plain bullets, without checkboxes or Final Verification.
All tracking checkboxes belong in Exec, whose Final Verification checklist is prepared from the
agreed whole-target requirements. Do not add separate Evidence/Notes sections; attach concise
evidence to the relevant checked criterion, and keep mechanical warnings in Validation.

After all beats pass, call `writer_finalize` with `{criterion, evidence}` for every Exec Final
Verification checkbox in exact order. It checks beat checkpoints and the current passing gate's
manuscript, spec, and ruleset hashes before marking Exec complete. An empty evidence list is valid
only when Exec contains no final checks. `/writer execute` with all beats passed resumes
this completion pipeline. Status reports a stale finalized gate as requiring review.

Reset archives execution, manuscript, and review snapshots in Changes before deleting prose and
resetting the execution ledger. Numbered Gate history stays on disk marked stale; legacy Review
files retain their old deletion behavior after archival. Changes history is never cleared by reset.
