# AgentPreflight

AgentPreflight is the internal working title for a local checker that explores how declared workflows recover from ambiguous external effects. Within declared bounds, it can show how a policy duplicates a write, leaves an external obligation unresolved, or safely reaches a terminal. The synthetic examples cover voucher issuance, warehouse compensation, and artifact publication.

## Install and run

Use Node.js 24 or later. Run from the root of a local checkout or an extracted repository archive. The CLI has no package dependencies.

```sh
node src/cli.ts version
node src/cli.ts help
node --test
```

## Quick start

```sh
out=$(mktemp -d)
node src/cli.ts validate fixtures/contracts/voucher.json --human
node src/cli.ts analyze fixtures/contracts/voucher.json \
  --export-report "$out/report.json" --export-witness "$out/witness.json"
node src/cli.ts replay fixtures/contracts/voucher.json "$out/report.json"
node src/cli.ts analyze fixtures/contracts/voucher-repaired.json --gate --require-completion
```

The unsafe analysis exits `1` and saves a three-transition counterexample. Its first issuance commits and returns `TIMEOUT`. A retry commits a second issuance. Replay exits `0` after reconstructing the violation. The repaired fixture exits `0` under its declared same-key deduplication guarantee. Both output files must use new destinations.

## Command reference

| Command | Output and options |
| --- | --- |
| `help`, `--help` | Print usage and examples. `COMMAND --help` also works. |
| `version`, `--version` | Print the CLI version. `--json` also gives analyzer, interpreter, contract, and report versions. |
| `schema [--report]` | Emit the contract JSON Schema, or the portable report JSON Schema with `--report`. |
| `validate INPUT [--report] [--json\|--human]` | Check a contract, or check a report with `--report`. Defaults to JSON. |
| `analyze CONTRACT [--json\|--human]` | Explore the contract and print a human summary by default. `--json` prints canonical report bytes. |
| `replay CONTRACT WITNESS_OR_REPORT [--json\|--human]` | Replay a standalone witness or the witness embedded in a report. Defaults to a human summary. |

Analysis options are `--export-report PATH`, `--export-witness PATH`, `--gate`, `--require-completion`, `--max-states N`, and `--max-transitions N`. The latter two can only lower the search ceiling set in the contract. Fault limits stay in the contract. Use `--` before positional paths that start with a hyphen. An option value with a leading hyphen can use a relative path such as `./-report.json`.

### Exit codes and CI

| Exit | Meaning |
| ---: | --- |
| 0 | Command succeeded, or analysis passed the configured gate within the bounds. |
| 1 | An invariant or tool precondition failure was witnessed in every assumption world. |
| 2 | Invalid command, contract, report validation input, or requested destination. |
| 3 | A failure was witnessed in only some assumption worlds. |
| 4 | Incomplete analysis from a live frontier, state cap, unsupported runtime path, or artifact size limit. |
| 5 | Replay failed to read or reproduce a witness. |
| 6 | Unexpected runtime or stdout failure. |
| 7 | The explicit completion requirement was unsatisfied. |

Use `analyze --gate --json CONTRACT` as a process-level CI gate. Production analysis always applies the safety gate, including when the flag is omitted. After a report is available, the gate prioritizes an established violation, conditional risk, incomplete exploration, then an unsatisfied completion requirement. Coverage remains visible alongside findings. Invalid inputs, export errors, and runtime failures independently make the command fail.

By default, completion is informational. `--require-completion` requires at least one reached, violation-free `success` or `compensated` state in every assumption world. That is an existential requirement per world. Review and stopped terminals do not count, and the flag does not require every path to complete.

### Portable artifacts

`--json` writes the same bytes as `--export-report`. Diagnostics that prevent output go to stderr. Default JSON contract validation can return its own structured diagnostics on stdout. Use a fresh path for every export. Reports hold the first shortest replayable counterexample and summarize the other findings. See the [report format](docs/portable-report-v1.md), [contract semantics](docs/contract-v1.md), and [product requirements](docs/product.md).

| Workflow | Unsafe | Repaired | Unknown guarantee |
| --- | --- | --- | --- |
| Voucher issuance | [Duplicate issuance](docs/examples/reports/voucher.json) | [Same-key retry](docs/examples/reports/voucher-repaired.json) | [Conditional duplication](docs/examples/reports/voucher-unknown.json) |
| Warehouse compensation | [Duplicate restock](docs/examples/reports/warehouse.json) | [Same-key compensation](docs/examples/reports/warehouse-repaired.json) | [Conditional duplicate restock](docs/examples/reports/warehouse-unknown.json) |
| Artifact publication | [Retry after confirmed publication](docs/examples/reports/artifact-publication-unsafe.json) | [Reconcile before retry](docs/examples/reports/artifact-publication-repaired.json) | [Route unknown lookup to review](docs/examples/reports/artifact-publication-unknown.json) |

The unknown publication lookup routes ambiguous paths to review and still has a reachable successful path. Unknown deduplication can instead lead to conditional risk when an explored alternative violates an invariant.

### Prototype compatibility

Existing handwritten voucher and warehouse models still run through `analyze MODEL [--export WITNESS]` and `replay MODEL WITNESS`. The `analyze-contract` and `replay-contract` aliases keep their original JSON and exit codes. Prototype analysis uses `2` for conditional risk or incomplete exploration, and prototype replay uses `2` for a failure. Use a declarative contract with the production commands for the portable report and distinct gate exits. The [differential verification method](docs/differential-method.md) documents the reference artifacts.
