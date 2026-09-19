# Local llama.cpp integration

## Foreground conversation and context budgets

```sh
LLAMA_CPP_URL=http://127.0.0.1:8080 bun run test:integration:foreground
# Run only the two no-generation budget probes through the real Pi SDK:
LLAMA_CPP_URL=http://127.0.0.1:8080 bun run test:integration:foreground --guards-only
# Also stress quoted dialogue edits (some local chat templates misparse escaped tool arguments):
LLAMA_CPP_URL=http://127.0.0.1:8080 bun run test:integration:foreground --dialogue-stress
```

This suite uses a real Pi SDK session, the production writer extension, real slash commands,
the production OpenAI-compatible provider adapter, and the configured `story-spec` validator. The
checked-in fixture is an eight-beat, 4,000-word fantasy chapter backed by fourteen linked lore files.
It discovers the server's loaded model; set `LLAMA_CPP_MODEL` to select an exact ID. It defaults
to port 8080, independently of the legacy runner's configured endpoint. No global Pi settings,
credentials, or user story files are modified; every run has an isolated workspace and agent directory.

The default scenario performs three `/writer execute` turns followed by seven `/writer polish 1`
operations in one continuous session. `WRITER_POLISH_TURNS=1` gives a shorter smoke run; the full
default exercises ten live writing operations. If the model ends a turn with prose but has not
committed, the runner sends at most two explicit author continuation messages, recorded in
`foreground-continuations.jsonl` and counted in the summary. It never performs the model's tool
work for it. Each phase allows at most 24 provider calls in total and uses `timeoutMs` from
`config/llama.cpp.json`. Failures retain artifacts and exit nonzero.
The budget probes run first so they are checked even if a later model-generated workflow fails.
`--guards-only` labels the summary accordingly and does not count as a full workflow pass.
The default context-growth scenario requests short unquoted narrative edits. `--dialogue-stress`
alternates those with dialogue-tag edits to test quote escaping in the model/server tool-call
format. It uses identical budget and workflow assertions and reports its own scenario name;
malformed arguments are not repaired or bypassed by the runner.

Assertions cover:

- A seeded visible transcript of more than 800,000 characters remains in Pi's session while its
  obsolete-draft canary never appears in any outgoing request.
- Real tool-call/result pairs remain valid, pinned author preferences remain present, and each
  request stays within the test's 32,000-character history / 80,000-character payload limits.
- Every draft commits one beat with the real validator and criterion evidence. Every polish
  changes Beat 1, revalidates it, commits, and leaves Beats 2 and 3 byte-for-byte unchanged.
- The sealed spec digest remains unchanged, and all beats finish passed.
- Server-reported prompt usage plus the output allowance fits the configured model window.
  Polish prompt growth stays within `maxPromptGrowthRatio` / `maxPromptGrowthTokens` relative to
  the first polish phase, regardless of accumulated visible history.
- Oversized author-input and complete-provider-payload probes abort without a dispatchable request.

The runner emulates an author interruption immediately after each successful polish commit. It
does not fabricate an independent quality review or claim finalization. Prose and evidence are
model-generated, so mechanical success is not a claim of literary quality.

Artifacts under the printed workspace's `.writer/` include `foreground-summary.json`,
`foreground-usage.json`, `foreground-usage.csv`, `foreground-requests.jsonl` (full outgoing payloads and filter diagnostics),
`foreground-messages.jsonl`, `foreground-tools.jsonl`, `blocked-requests.jsonl`, and the real Pi
session in `sessions/`. Inspect `maxProviderPromptTokens` in the summary for measured usage;
character-based token estimates are not used as the provider measurement. Sampling settings come
from `config/llama.cpp.json`. The runner queries `/props` and uses the smaller of the configured and
server context windows, caps output at one quarter of that window, and explicitly disables template
thinking to match the foreground Pi session's `thinkingLevel: off`.

## Gemini signature replay

```sh
bun run test:integration:gemini
bun run test:integration:gemini --openrouter --high
```

These opt-in live tests default to Gemini 3.8 Flash. Google uses `GEMINI_API_KEY` or the ignored
`gemini.test.key` file (`GEMINI_KEY_FILE` overrides its path). OpenRouter uses `OPENROUTER_API_KEY`
or the API key in Pi's `auth.json`. Set `GEMINI_MODEL` to change the model, or
`GEMINI_SERVICE_TIER=inherit` to test without the default Flex selection.

The test generates two signed tool steps and synthetic commit receipts, then replays the same
history without request policy, with policy, and with writer history filtering. It asserts that
filtering retains the full signed turn and metadata. No manuscript is loaded or modified, and no
tool executes. Output contains statuses only, never keys, signatures, or payloads. Provider errors
(including 400 signature errors, 503 capacity errors, and timeouts) fail the test rather than being
silently retried with signatures removed. Each run makes five billable requests if all steps pass.

## Legacy isolated engine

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
sealed spec is never changed. A successful run must commit all eight beats with no more than one
repair each, keep every provider prompt below 9,000 tokens, keep initial prompt growth within the
configured bound, preserve a stable system prompt and tool schema, and finish every response with a
bounded tool call. The extensive fixture permits up to 2× prompt growth because different beats
deliberately link different amounts of lore.

Inspect these retained artifacts after a run:

- `.writer/integration-summary.json` — aggregate calls, tokens, repairs, latency, and outcomes
- `.writer/llama-provider.jsonl` — one compact telemetry record per request
- `.writer/llama-usage.csv` — per-request prompt, cache, output, total-token, and latency data
- `.writer/llama-responses.jsonl` — raw backend responses for tool/reasoning diagnosis
- `.writer/llama-metrics-{before,after}.txt` — llama.cpp Prometheus snapshots
- `.writer/execution.json` — the harness's authoritative attempt manifest
- `scenes/01-bell-under-ash.md` — the resulting manuscript

Pass `--clean` or set `WRITER_INTEGRATION_CLEAN=1` to delete a successful run. Failed runs are always
retained. `thinking_budget_tokens` uses the configured allowance in `config/llama.cpp.json`; this gives a
reasoning-heavy roleplay finetune a small planning allowance without letting hidden reasoning consume
the entire beat output budget.
