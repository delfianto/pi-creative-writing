# Configuration

Configure a vault in `.pi/writer.yaml`.

```yaml
paths:
  lore: Lore
  scenes: Scenes
  specs: Specs
  memory: Memory

prompt:
  max_total_chars: 40000
  max_injected_chars: 12000
  max_rule_chars: 6000

profiles:
  draft: { contract: true, prose: true, lore: true, proseRules: true }
  validate: { contract: true, prose: true, lore: false, proseRules: false }

presets:
  ds-v4-flash-creative-0.2:
    model: opencode-go/deepseek-yada-yada
    assets:
      system: .pi/presets/ds/system.md
      append: .pi/presets/ds/append.md
      prose: .pi/presets/ds/WREN.md
      spec: .pi/presets/ds/spec.md
      review: .pi/presets/ds/review.md

spec:
  require_sealed: true
  validator: /absolute/or/project-relative/path/to/validate_beat.py
```

Without an active preset, legacy `style.system`, `style.append_system`, and `style.rules` are used
as a draft/review fallback. A preset asset is loaded only if the resolved operation requests its
slot. Every `paths`, `style`, and preset `assets` path must be relative to Pi's project directory
(the directory from which Pi was launched) and must resolve inside it. The project may itself be a
subdirectory of an Obsidian vault; paths do not resolve from the vault root. Omit unused asset
slots, or set them to `null` or an empty string; they are skipped. `spec.validator` is the
exception: it may be an absolute path to the external `story-spec` validator. Missing validator
configuration blocks validation rather than silently skipping it.

## Shared configuration and project overrides

The extension reads `.pi/writer.yaml`, then optionally reads `writer.override.yaml` from Pi's
project directory (not from `.pi/`). This supports a shared `.pi/` directory or symlink while
keeping each project's language and stylistic choices local.

Mappings merge recursively. Scalar values replace shared values. Lists—including `style.rules`—
replace the shared list. Preset `assets` merge by slot, so an override can replace one asset while
retaining the others; use `null` or an empty string to remove an inherited slot.

```text
FooVault/
├── .pi/                         # shared or symlinked
│   └── writer.yaml
└── BarProject/                  # launch Pi here
    ├── .pi -> ../.pi
    └── writer.override.yaml
```
