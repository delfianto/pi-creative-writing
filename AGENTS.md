# Contributor Guide

`pi-creative-writing` is a Bun/TypeScript Pi package for structured fiction writing.
It is a harness, not a novel generator: sealed story specs and Markdown vault files own state; the
extension enforces legal workflow transitions and assembles bounded context.

## Repository map

```text
src/                  Pi extension and pure runtime modules
examples/writer.yaml  example vault configuration
test/writer/             Bun tests
docs/                    user and architecture documentation
```

## Core invariants

- Never modify a sealed `-Spec.md`.
- Only the first non-passed beat is active.
- Legal states are `pending → drafting → validating → passed`, with `validating ↔ blocked`.
- Explicit same-version correction archives a passed checkpoint before opening a fresh validating
  attempt; ordinary transitions cannot reopen passed beats. Contract changes increment the version.
- Beat prose is addressed only by canonical `story-spec` markers.
- A beat commits only after passing mechanical validation and evidence for every acceptance
  criterion.
- The model does not own canon, execution state, or ledger authority.
- Prompt assets are selected by operation and active loadout; never concatenate every available
  instruction file.

## Working rules

- Keep runtime modules small and filesystem-first. Do not introduce databases, embeddings, or
  autonomous memory without a concrete approved workflow.
- Preserve `silly-agents` `story-spec` semantics. Invoke its validator via configuration; do not
  copy or reimplement it.
- Treat `AGENTS.md` and Pi's base prompt as Pi-managed context. Do not reinject or strip them.
- Add or update Bun tests for every parser, transition, and filesystem mutation.
- Use `apply_patch` for edits.

## Required checks

```text
bun run format
bun run lint
bun test
bun run check
bun run build
```

Run Pi with `/reload` after modifying the extension.
