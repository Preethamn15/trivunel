# Offline report dashboard

The dashboard opens on the unsafe voucher report. At the lost acknowledgment, the controller sees `TIMEOUT` while the historical issuance count changes from zero to one. Advancing the same witness shows the second issuance. The repaired same-key variant has a bounded pass under its declared deduplication guarantee. The unknown variant makes the alternative provider worlds explicit.

## Screens and data

| View | What it reads and displays |
| --- | --- |
| Overview | The portable report's verdict, gate, explored states, frontier, findings, recommendations, completion, review counts, assumptions and exclusions. |
| Workflow | The bundled contract's step and terminal graph, observation branches, retries and exhaustion, compensation links and reconciliation probes. A separate overlay marks the recorded witness path. Imported reports show their recorded path and reported terminal outcomes when available. |
| Counterexample | One embedded witness with transition controls, calls, observations, outcome labels, current and historical facts, attempts, remaining faults, applied requests and violated rule. Additional findings without a witness have summaries. |
| Compare | The three CLI reports per workflow family. The view displays actual coverage and reachability, declared recovery routes and guarantees, and modeled effects where a witness supplies snapshots. Completion and review stay separate. |
| Import report | A local JSON file read into a worker for format, size and consistency checks. The import dialog also provides copyable CLI commands. |

The example manifests pair the checked-in [contract fixtures](../fixtures/contracts) with the [CLI reports](examples/reports). The suite regenerates the reports from their original contracts to check the pairings. The dashboard preserves report values and calculates display-only differences between successive witness snapshots. Recommendation text and its required assumptions come from the report.

## Architecture

`dashboard/src/main.tsx` owns the selected workflow, variant, view, and witness index. The overview, graph, inspector and comparison render those inputs. The graph uses a small DAG layout and native buttons. React and React DOM are the runtime dependencies. Vite builds and serves the static assets. TypeScript checks both the UI and shared type imports. Playwright and axe-core are development-only verification tools. Exact versions and transitive integrity entries are in `dashboard/package-lock.json`.

The CLI and import worker share `src/report-validation.ts`, the bounded JSON decoder, the v1 report schema and the `PortableReport` type. Node-specific report construction, SHA-256 witness binding and semantic replay stay in the CLI. Browser analysis is feasible in principle because the contract interpreter and explorer operate on plain data. Running the full production entry point in a worker would also require portable digest and replay boundaries, cancellation with no partial pass, and parity verification for incomplete and unknown-guarantee cases. This milestone keeps that execution path in the CLI.

All examples, assets and the validation worker are bundled. The worker uses a blob containing build-time code and reads the local file only. Imports check the 4 MiB cap before reading, reuse strict UTF-8 and JSON validation, and terminate on close or after an eight-second validation budget. The UI treats labels and witness content as text. The production CSP blocks outbound connections and restricts scripts, workers and other resources. Scoped loopback development uses Vite's HMR connection. Imported reports are held in memory until reload.

Format and consistency validation cannot authenticate an imported report, rerun its analysis, or establish the provider's actual behavior. Use the CLI to replay a witness against the original contract or regenerate a report. Reports alone lack the full workflow topology and only contain the one materialized counterexample.

## Verification

```sh
npm --prefix dashboard ci
npm --prefix dashboard run build
node dashboard/node_modules/playwright/cli.js install chromium --only-shell
npm --prefix dashboard run test:browser
DASHBOARD_SCREENSHOTS=1 npm --prefix dashboard run test:browser
```

The browser suite serves the production assets on loopback and checks report variants, workflow navigation, state inspection, comparison, CLI-generated incomplete results, malformed and oversized imports, Chromium offline mode, text rendering, console errors, keyboard controls and desktop/mobile layouts. Axe scans test WCAG 2/2.1 A and AA checks on the sampled desktop, mobile and import views.

[Desktop overview](evidence/dashboard/desktop-overview.png) and [mobile counterexample](evidence/dashboard/mobile-counterexample.png) show the actual CLI-generated voucher witness in Chromium.
