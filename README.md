# Trivunel

**Bounded reliability analysis for AI agent workflows.**

*Know what can go wrong before your AI agent acts.*

Trivunel explores how declared workflows recover from ambiguous external effects. AgentPreflight was its original working name. Within declared bounds, it can show how a policy duplicates a write, leaves an external obligation unresolved, or safely reaches a terminal. The synthetic examples cover voucher issuance, warehouse compensation, and artifact publication.

**[Watch the 75-second demonstration (MP4, 6.3 MiB)](https://github.com/Preethamn15/trivunel/releases/download/demo-8c873f0/Trivunel-75s.mp4)** · [Follow the walkthrough](docs/demonstration.md)

[Try the live dashboard](https://trivunel.vercel.app/) · [Watch the voucher walkthrough](docs/evidence/judge-experience/) · [Review a workflow with Codex](docs/codex-workflow-review.md) · [Reproduce the benchmark](benchmarks/recovery/README.md)

## Review a recovery decision

In the [artifact publication example](docs/artifact-publication-oracle.md), a lost reply leads to an authoritative lookup. The unsafe policy publishes again even after `APPLIED`. The repaired policy confirms that write, retries only after `NOT_APPLIED`, and sends `UNKNOWN` to review. Both assume absent deduplication and no late commits. The repaired contract keeps the original invariants and bounds and adds an `APPLIED` check for the new confirmation terminal. The policy change moves the gate from violation to bounded pass.

From the repository root, invoke `$trivunel-workflow-review` in Codex with a synthetic workflow or a v1 contract. The [skill guide](docs/codex-workflow-review.md) covers assumptions, replay and unsupported behavior. The [Codex CLI MCP trial](docs/mcp.md#codex-cli-host-verification) used the local adapter directly.

Run `node benchmarks/recovery/run.mjs` to compare hand-authored fault tests, systematic fault injection and bounded exploration. All three detected all ten unsafe policies and accepted all six valid ones. The [results](benchmarks/recovery/README.md) explain schedule coverage, runtime and modeling costs.

## Install and run

Use Node.js 24 or later. Run from the root of a local checkout or an extracted repository archive. The CLI has no package dependencies. On macOS and Linux, run `./trivunel` from the checkout. Add the checkout directory to your PATH to invoke it as `trivunel`. Use `node src/cli.ts` for direct source invocation on any supported Node.js platform.

```sh
./trivunel version
./trivunel help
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

Analysis options are `--export-report PATH`, `--export-witness PATH`, `--gate`, `--require-completion`, `--max-states N`, and `--max-transitions N`. State and transition ceilings can only be narrowed from their declared values. The minimum is one state and zero transitions. A zero-transition run checks initial states and reports any live frontier. Fault limits stay in the contract. Use `--` before positional paths that start with a hyphen. An option value with a leading hyphen can use a relative path such as `./-report.json`.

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

## Interactive dashboard

Install the pinned frontend dependencies and start the loopback-only development server.

```sh
npm --prefix dashboard ci
npm --prefix dashboard run dev
```

Open [the local dashboard](http://127.0.0.1:5173/). Start with **Open playground → Analyze** to explore the bundled voucher contract in your browser. You can also open **Voucher issuance → Unsafe** to inspect the checked-in CLI report. Step 2 shows the controller receiving a timeout while the issuance count rises. Advance once to see the duplicate. Use **Workflow** to inspect declared routes, **Counterexample** to expand the two state views, and **Compare** to examine all three analyzed policy variants.

To inspect your own contract, generate a report with the CLI, then choose **Import report**. Use a new output path for each export.

```sh
node src/cli.ts analyze fixtures/contracts/voucher.json --export-report voucher.report.json
node src/cli.ts validate --report voucher.report.json
```

The first command exits `1` and still writes the report. Import checks local JSON files up to 4 MiB for structural and internal consistency. The viewer labels imports unverified and displays reported verdicts and gate claims. Reproduce the full analysis with the original contract and matching versions, effective bounds and completion settings before relying on those claims. Comparisons use fresh browser analyses or bundled results. Keep local report exports with their original contracts. The dashboard uses the report's witness and terminal summaries. Full workflow topology is available for bundled examples and browser analyses backed by the original contract. Run `replay CONTRACT REPORT` in the CLI to verify an imported counterexample against its contract, or rerun analysis and compare the complete canonical report. See [report verification status](docs/portable-report-v1.md#verification-status).

```sh
npm --prefix dashboard run build
npm --prefix dashboard run preview
# Optional browser verification
node dashboard/node_modules/playwright/cli.js install chromium --only-shell
npm --prefix dashboard run test:browser
```

The production build writes static files to `dashboard/dist/`. Preview listens on [loopback port 4173](http://127.0.0.1:4173/). A local HTTP server can serve the files while offline. After startup, browser analysis, examples, and report imports work offline. Run browser analysis from HTTPS or trusted loopback so Web Crypto is available. See the [dashboard architecture and verification guide](docs/dashboard.md).

## CI reliability gate

Use the Node.js version in [`.node-version`](.node-version) for the same runtime as CI. Run the reusable gate against one contract and give it a fresh artifact directory.

```sh
ap_runs=$(mktemp -d)
node scripts/ci-gate.ts --contract fixtures/contracts/voucher-repaired.json \
  --output "$ap_runs/voucher" --require-completion
```

The command returns the gate's exit and records `analysis.json`, `exit.json`, and `diagnostics.txt` when available. A reported counterexample is replayable from `analysis.json`. The project verifies deliberately unsafe fixtures in a separate job from the release gate. See the [CI integration guide](docs/ci-integration.md) for the unsafe-to-repaired demo, a consumer workflow, artifact handling, and verification status.

## Local MCP adapter

```sh
npm --prefix mcp ci --ignore-scripts
node mcp/demo.ts
```

The demo uses the official MCP client to analyze the unsafe and repaired voucher contracts. Configure a local stdio host to launch `node mcp/src/server.ts`. The server identifies itself as `trivunel-mcp`. The adapter exposes inline validation and analysis through the production CLI. Read the returned `report.verdict` to decide whether a successfully completed tool call found a violation. [MCP setup, examples, and limits](docs/mcp.md)

## Release verification

The [published baseline](https://github.com/Preethamn15/trivunel/commit/44d36057108582f12a282e7076fba807112803fa) passed [Verification](https://github.com/Preethamn15/trivunel/actions/runs/51750381168) and the [Workflow reliability gate](https://github.com/Preethamn15/trivunel/actions/runs/51750381052). See the [final acceptance outcome](docs/codex-evidence.md#release-acceptance-and-hosted-verification) and [publication history disclosure](docs/publication-history-disclosure.md).

The [publication plan](docs/public-release.md) covers release approval and hosting. The [engineering release review](docs/release-readiness.md) records the checks, fixes, publication prerequisites, and competition evidence. Each verdict applies to the declared model, provider assumptions and explored bounds.

### Prototype compatibility

Existing handwritten voucher and warehouse models still run through `analyze MODEL [--export WITNESS]` and `replay MODEL WITNESS`. The `analyze-contract` and `replay-contract` aliases keep their original JSON and exit codes. Prototype analysis uses `2` for conditional risk or incomplete exploration, and prototype replay uses `2` for a failure. Use a declarative contract with the production commands for the portable report and distinct gate exits. The [differential verification method](docs/differential-method.md) documents the reference artifacts.
