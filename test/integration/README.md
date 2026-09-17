# Local llama.cpp integration

This fixture runs the real isolated writer controller against an OpenAI-compatible llama.cpp server.
It is intentionally excluded from `bun test`: the test needs a live model, takes tens of seconds,
and produces nondeterministic prose.

The default configuration targets `http://127.0.0.1:41705` and discovers the loaded model through
`/v1/models`. Override either value when needed:

```sh
LLAMA_CPP_URL=http://127.0.0.1:8080 bun run test:integration:llama
LLAMA_CPP_MODEL=my-model.gguf bun run test:integration:llama
```

The runner resolves the sibling `silly-agents` story-spec validator automatically. Set
`STORY_SPEC_VALIDATOR=/absolute/path/to/validate_beat.py` for another checkout layout.

Each run copies `lore/`, `scenes/`, `spec/`, and `config/` into `.runs/<timestamp>/`; the tracked
sealed spec is never changed. A successful run must commit all three beats with no more than one
repair each, keep every provider prompt below 9,000 tokens, keep initial prompt growth within the
configured bound, preserve a stable system prompt and tool schema, and finish every response with a
bounded tool call.

Inspect these retained artifacts after a run:

- `.writer/integration-summary.json` — aggregate calls, tokens, repairs, latency, and outcomes
- `.writer/llama-provider.jsonl` — one compact telemetry record per request
- `.writer/llama-responses.jsonl` — raw backend responses for tool/reasoning diagnosis
- `.writer/llama-metrics-{before,after}.txt` — llama.cpp Prometheus snapshots
- `.writer/execution.json` — the harness's authoritative attempt manifest
- `scenes/01-midnight-laundromat.md` — the resulting manuscript

Pass `--clean` or set `WRITER_INTEGRATION_CLEAN=1` to delete a successful run. Failed runs are always
retained. `thinking_budget_tokens` is capped at 256 in `config/llama.cpp.json`; this gives a
reasoning-heavy roleplay finetune a small planning allowance without letting hidden reasoning consume
the entire beat output budget.
