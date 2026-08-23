# pi-creative-writing documentation

`pi-creative-writing` is a project-local [Pi](https://pi.dev/) extension for structured fiction
work. It turns a sealed story specification, its mutable run ledger, and a Markdown manuscript into
a guarded beat-by-beat workflow.

It is deliberately a harness, not a novel generator or a second source of truth. The files in the
writing project own canon and execution state. The extension discovers the active beat, assembles
only the context appropriate to the current operation, restricts prose writes to that beat, invokes
an external validator, and refuses to commit work that has not passed validation and acceptance.

## Start here

- [Features and limits](features.md) explains what the extension does, what it does not do, and the
  terms used throughout the documentation.
- [Configuration reference](configuration.md) documents every `writer.yaml` section, project
  overrides, path resolution, profiles, presets, and prompt budgets.
- [Workflow](workflow.md) covers installation, project setup, every `/writer` command, the beat
  transaction, and recovery after interruption.
- [Architecture](architecture.md) describes file authority, state transitions, context assembly,
  prompt composition, isolated timeline bootstrap contexts, continuity retrieval, and guarded
  filesystem writes.
- [Pi context and selective skills](pi-context.md) explains ancestor `AGENTS.md` loading, why broad
  coding-oriented context can hurt fiction sessions, and how to launch with only relevant skills.
- [Skill integration](integrations.md) defines the boundary between this extension, the external
  `story-spec` orchestrator, prose contracts, and the `spicy-writer` reviewer.

## The short mental model

![Responsibility map for story-spec, pi-creative-writing, prose contracts, and spicy-writer](assets/integration.svg)

`/writer execute` and `/writer beat edit` explicitly ask the model to follow `story-spec`; they stop
if that skill is unavailable. `story-spec` still owns creation, sealing, and revision semantics. A
review-oriented mode or preset can prepare useful context for `spicy-writer`, but that reviewer
remains a separate skill invocation.

All ordinary project paths are relative to the directory from which Pi was launched. If an
Obsidian vault is `/vault` and Pi is launched in `/vault/Novel`, then `Lore` means
`/vault/Novel/Lore`, not `/vault/Lore`.
