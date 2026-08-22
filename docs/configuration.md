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
slot. Missing validator configuration blocks validation rather than silently skipping it.
