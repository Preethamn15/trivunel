# AgentPreflight feasibility prototype

AgentPreflight is the internal working title for a local workflow recovery checker. This prototype explores synthetic voucher issuance and warehouse compensation. External effects are modeled in memory.

## Declarative contract validation

```sh
node src/cli.ts schema
node src/cli.ts validate fixtures/contracts/voucher-repaired.json
node src/cli.ts validate fixtures/contracts/warehouse-unknown.json
```

`schema` prints the editor-readable structural JSON Schema. `validate` also checks raw input and cross-references. It prints JSON and exits `0` on success or `2` on invalid input. The unsafe, repaired, and unknown-guarantee examples in `fixtures/contracts/` are accepted as well-formed contracts. The CLI currently analyzes only the legacy prototype fixtures. See the [contract semantics](docs/contract-v1.md) and [product requirements](docs/product.md).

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

## Warehouse compensation

```sh
node src/cli.ts analyze fixtures/warehouse.json
node src/cli.ts analyze fixtures/warehouse-abort.json
node src/cli.ts analyze fixtures/warehouse-repaired.json
node src/cli.ts analyze fixtures/warehouse-unknown.json
node src/cli.ts replay fixtures/warehouse.json docs/evidence/warehouse-duplicate-counterexample.json
node src/cli.ts replay fixtures/warehouse-abort.json docs/evidence/warehouse-residual-counterexample.json
```

The first two analyses exit `1` for duplicate restock and residual inventory hold. The repaired analysis exits `0` for a bounded safety pass. The unknown guarantee analysis exits `2` for conditional risk. A proven counterexample can still be reported when a separate branch has been cut off by the state cap. Check `search.stateLimitReached` for that distinction. The report shows fulfillment, confirmed compensated abort, and paths that stop for review. The [warehouse oracle](docs/warehouse-experiment.md) defines each outcome.
