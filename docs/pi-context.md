# Pi context files and selective skills

Pi is primarily a coding harness. Its automatic project-instruction and skill discovery is useful
in a source repository, but an unfiltered setup can be a poor fit for creative writing: unrelated
vault administration rules and every shared skill's catalog entry consume context and can compete
with the story-specific instructions that matter for the current turn.

`pi-creative-writing` does not override this Pi behavior. It preserves Pi-managed context after a
writer preset replaces the base system prompt. Use Pi's launch flags to choose a leaner session.

## How Pi discovers `AGENTS.md`

For context-file discovery, the implementation verified in
`@earendil-works/pi-coding-agent` 0.84.2:

1. checks Pi's global agent configuration directory;
2. walks every directory from the filesystem root down to the current working directory;
3. selects at most one context file in each directory, using this priority:
   `AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, then `CLAUDE.MD`;
4. appends every selected file, in ancestor-to-project order, to `<project_context>` in the system
   prompt.

Therefore, launching Pi in:

```text
~/Obsidian/FooVault/BarProject
```

can load both:

```text
~/Obsidian/FooVault/AGENTS.md
~/Obsidian/FooVault/BarProject/AGENTS.md
```

The nested file does not replace the vault file. `AGENTS.override.md` only wins over the other
candidate names in the same directory.

This may be undesirable for fiction work when the vault-level file contains repository maintenance,
asset-management, coding, or unrelated-project instructions. The costs are:

- more system-prompt characters and less room beneath `prompt.max_total_chars` for bounded story
  context;
- irrelevant or conflicting instructions competing with the project writing rules;
- a larger initial provider request, even when the stable system prefix is eligible for caching;
- harder prompt inspection because several scopes are flattened into one system section.

Writer presets do not select or suppress these files. The extension intentionally neither strips
nor reinjects Pi-managed `AGENTS.md` content.

## Disable broad context discovery

Use `--no-context-files` or `-nc` to disable global, ancestor, and project `AGENTS.md`/`CLAUDE.md`
discovery for that Pi process:

```bash
pi --no-context-files
```

This is all-or-nothing: it also removes the writing project's own `AGENTS.md`. Pi does not expose a
search-depth, repository-boundary, stop-inheritance, or single-context-file CLI flag. Its ancestor
walk ends only at the filesystem root. To restore only a small project file as stable system
guidance, append it explicitly:

```bash
pi -nc --append-system-prompt ./AGENTS.md
```

Pi treats an existing `--append-system-prompt` argument as file content. The writer extension
preserves that append text even when a preset replaces Pi's base system prompt.

This behavior is intentional enough to be documented by Pi as “parent directories, walking up from
the current working directory.” It supports hierarchical instructions in monorepos, but Pi does not
infer an ordinary Git repository root as the safe or relevant boundary. Pi's security documentation
also states that context files load regardless of project trust unless context loading is disabled.

Do not also list that same `AGENTS.md` under `style.rules`: Pi does not expose the append file's path
to the extension, so it cannot deduplicate the two copies. Keep `style.rules` for prose contracts
and language/style instructions that should be selected by writer operation.

## How Pi advertises skills

Pi discovers skills independently of writer presets. When the read tool is active, it adds the
name, description, and location of every discovered model-invocable skill to `<available_skills>` in
the system prompt. The complete `SKILL.md` is loaded only when the skill is invoked, but a large
shared `.agents/skills` tree still produces a large catalog.

Use `--no-skills`/`-ns` to disable automatic skill discovery, then repeat `--skill` for the exact
skill directories required by the session:

```bash
pi -ns \
  --skill .agents/skills/story-spec \
  --skill .agents/skills/spicy-writer
```

Explicit `--skill` paths remain enabled when `--no-skills` is present. Pass individual skill
directories or their `SKILL.md` files; passing the shared parent directory recursively discovers all
skills again.

Typical writing selections are:

| Work | Skills to consider |
|---|---|
| Create, revise, or execute a sealed beat contract | `story-spec` |
| Adversarial prose review | `spicy-writer` |
| Normalize chapter metadata | `story-frontmatter` |
| Produce or refresh a compact chapter summary | `story-summary` |
| Scene migration or timeline extraction | `story-scene` |
| Typography cleanup | `story-typography` |
| Create or revise lore entries | `spicy-lore` |

Load only the capabilities needed for the current session. `story-spec` is the essential external
skill for `/writer execute` and controlled passed-beat revision; the others are task-specific.

## Project-boundary protection

The writer extension defaults to:

```yaml
pi:
  context: project
```

Pi still discovers ancestor context files during startup, but the extension filters Pi's structured
prompt inputs and removes the corresponding context sections before each model turn. Only context
files inside Pi's launch directory are delivered to the provider. Use `pi.context: inherited` only
when parent-directory instructions are intentionally part of the writing project.

This protection does not depend on an active spec. It also applies to ordinary model turns made
while the writer extension is loaded.

## Recommended lean writing launch

From the writing project directory:

```bash
pi -nc -ns \
  --append-system-prompt ./AGENTS.md \
  --skill .agents/skills/story-spec \
  --skill .agents/skills/spicy-writer
```

For drafting without post-draft review, omit `spicy-writer`. Add metadata, lore, summary, scene, or
typography skills only when that work is planned.

These flags affect Pi resources, not writer configuration. `.pi/writer.yaml`, the project-root
`writer.override.yaml`, presets, prose rules, sealed specs, and bounded writer context continue to
work normally.

## Verify the effective payload

After launch or `/reload`, run:

```text
/writer debug
```

Inspect:

- `piContext.discoveredContextFiles` for every context file Pi originally found;
- `piContext.deliveredContextFiles` for the files retained after the configured boundary;
- `piContext.excludedContextFiles` for ancestor files removed from the provider prompt;
- `piContext.skills` for the advertised skill catalog;
- `routing.stableSystemPrompt` to confirm beat prose is absent from the system role;
- the large `STABLE SYSTEM PROMPT` and `TRANSIENT WRITER CONTEXT` YAML sections for the actual
  composition boundary.

`/writer debug` is a pre-provider dry run. Extensions loaded later and provider-level request hooks
can still modify the final request.
