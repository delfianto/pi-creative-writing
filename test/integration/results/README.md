# Recorded llama.cpp integration results

These CSV files were recorded on 2026-09-19 against the local llama.cpp model
`G4-MeroMero-26B-A4B-Q4_K_M.gguf` with a 16,384-token server context window.

- `gemma4-isolated-2026-09-19.csv` contains per-call provider usage for the successful eight-beat,
  4,000-target-word generation run.
- `gemma4-foreground-failed-2026-09-19.csv` preserves the bounded failed foreground probe. The model
  repeatedly rendered the complex batch tool call as plain text, so the phase committed no beat.
- `gemma4-2026-09-19-summary.csv` records aggregate input, cache, output, status, and failure context.

Generated manuscripts and raw payloads remain under the ignored `.runs/` workspaces named in each
runner's console output.
