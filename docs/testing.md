# Testing token-growth behavior

The usage simulation exercises the complete writer execution path while replacing only the paid
provider. Run it with:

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
benchmark. Provider-reported tokens remain the final production measurement in
`.writer/execution.json`.
