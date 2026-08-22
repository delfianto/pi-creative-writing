# Architecture

## Authority

```text
Markdown vault + sealed story-spec  → canonical contract and artifacts
Pi writer extension                 → legal transitions, validation, context compiler
LLM                                 → candidate prose and analysis
```

The LLM never owns story state. A sealed spec is immutable; its run ledger is mutable execution
state. Beat markers are stable manuscript addresses.

## Transaction model

```text
pending → drafting → validating → passed
                         ↘ blocked
```

Only the first non-passed beat may change. Guarded prose writes affect the active marker span
only. Commit requires passing mechanical validation and criterion-level evidence.

## Context composition

Pi's base prompt, skills, and `AGENTS.md` remain Pi-managed. The extension appends one bounded
writer brief. It selects sources by operation, not by availability:

| Operation | Assets/context |
|---|---|
| spec | spec asset and relevant canon; no prose rules |
| draft | system, append, prose assets; beat, preceding prose, linked lore |
| validate | beat and active prose; no WREN or lore |
| accept/commit | criteria and validation state only |
| review | review/prose assets and completed target |

## Loadouts

A preset maps stable slots (`system`, `append`, `prose`, `spec`, `review`, `lore`) to files. An
operation chooses slots. This prevents a model-specific prose contract from appearing during spec
or validation merely because a preset is selected.

`/writer prompt` exposes the resolved operation, source manifest, character budget, token estimate,
and truncation.
