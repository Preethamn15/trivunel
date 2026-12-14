# AgentPreflight feasibility prototype

AgentPreflight is the internal working title for a local workflow recovery checker. This prototype explores one synthetic voucher workflow. Every external effect is an entry in an in-memory ledger.

## Run the experiment

Use Node.js 24 or later. The prototype has no package dependencies.

```sh
node --test
node src/cli.ts analyze fixtures/voucher.json
node src/cli.ts analyze fixtures/voucher-repaired.json
node src/cli.ts analyze fixtures/voucher-unknown.json
```

The analyzer reports safety and completion separately. Analysis exits with `0` for a bounded safety pass, `1` for a violation, and `2` for a conditional finding, an incomplete search, or an input error. A bounded safety pass can include histories that stop for review. Check the reported horizon and terminal observations before drawing conclusions about recovery.

```sh
witness_dir=$(mktemp -d)
node src/cli.ts analyze fixtures/voucher.json --export "$witness_dir/witness.json"
node src/cli.ts replay fixtures/voucher.json "$witness_dir/witness.json"
```

The first command that analyzes the fixture exits `1` as expected. Replay exits `0` when it reconstructs the invariant violation and `2` when it rejects the witness. Export requires a new destination file. The checksum detects edits, and replay recomputes each transition. It does not authenticate authorship or repeat the shortest-path search.

`fixtures/voucher.json` shows all model fields. Change `retry` to `fresh-key` or `stop-for-review` to examine the alternative policies. The prototype treats `deduplication: "declared"` as a per-run guarantee for identical payloads and keys. Its bounds and exclusions are recorded in the [pre-implementation oracle](docs/feasibility-experiment.md).
