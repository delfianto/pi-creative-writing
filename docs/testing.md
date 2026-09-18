# Testing token-growth behavior

For a real foreground multi-turn run against a local Gemma or other llama.cpp model, use
`LLAMA_CPP_URL=http://127.0.0.1:8080 bun run test:integration:foreground`. The suite runs three draft
and seven polish turns in one Pi session, preserves a large visible transcript, records actual
server token usage, and probes both context budget guards. See the
[integration guide](../test/integration/README.md) for assertions, limits, and retained artifacts.

Verified locally on 2026-09-18 with `G4-MeroMero-26B-A4B-Q4_K_M.gguf` and a 16,384-token
server window: all ten transactions passed across 111 provider calls. The seeded transcript was
1,004,681 characters; maximum measured input was 8,955 tokens per call (819,647 input tokens
across the whole run). Both oversized-request probes blocked before dispatch. Three phases needed
one recorded author continuation each. This run used the integration suite's 32,000-character
history / 80,000-character payload limits, not the larger production defaults.

This is a context-budget and transaction result, not a guarantee of model reliability. Earlier
quoted-dialogue edits produced malformed tool arguments; `--dialogue-stress` retains that scenario
separately and has not been verified passing. The default passing run uses unquoted narrative
edits and stops after each polish commit, without claiming whole-story quality review/finalization.

The foreground history regressions in `history.test.ts` simulate ten iterative writing turns with
over a million characters of old drafts and file reads. They check bounded outgoing context,
unmodified source messages, author-direction retention, successful-commit cleanup, failed-validation
retention, and paired tool exchanges. `conversation.test.ts` checks filesystem refresh, opt-out,
configuration failures, compaction policy, and request-size diagnostics. Its OpenAI-compatible
provider-adapter test verifies that an oversized request is aborted before the mock transport runs;
it makes no paid API calls. Run these with the full `bun test` suite.

The legacy isolated-engine usage simulation exercises the retained engine while replacing only
the paid provider. It does not represent the foreground `/writer execute` workflow, which uses
normal Pi session context and usage tracking. Foreground command and scope regressions are covered
by `test/writer/execution-command.test.ts`. Run the legacy simulation with:

```text
bun run test:usage
```

The test generates a temporary 24-beat project with a sealed spec, operational ledger, large linked
lore file, growing manuscript, and a real Python validator. Four beats deliberately fail their
first mechanical validation and consume the single permitted repair call.

The command prints an aggregate usage summary and its temporary trace path. The mock provider writes
`.writer/simulated-provider.jsonl` plus `.writer/simulated-usage-summary.json` inside that project. Every row
records the beat and attempt, request sizes, conservative token estimate, simulated cache split,
output ceiling, system/schema hashes, session ID, and context-leak checks. The test then verifies:

- exactly one request message and one private tool schema per call;
- at most one repair for the selected failure beats;
- every request remains below the configured input and output ceilings;
- the stable system and schema hashes do not change;
- an initial draft sees only the immediately preceding beat, while a repair sees only its current
  candidate and diagnostics; neither sees older beat prose;
- a large dummy Pi conversation sentinel never enters an isolated request;
- steady-state prompt sizes remain within an 8% band and the second half does not grow relative to
  the first half;
- manifest usage, JSONL logs, ledger states, and committed beats agree.

This is deliberately an end-to-end deterministic simulation, not a tokenizer or model-quality
benchmark. Its provider usage is recorded in the temporary project's `.writer/execution.json`.
