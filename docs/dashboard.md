# Local analysis workspace

The home screen introduces ambiguous external effects and opens the playground, example reports, report import, integrations, and documentation. To reproduce the voucher demonstration, open the playground, load the example and analyze it. The controller sees `TIMEOUT` on the lost-acknowledgment transition while issuance changes from zero to one. The next recorded transition issues a second voucher. Pin the result, return to the editor, declare provider deduplication and analyze again. Compare the reports to see what changed. The same-key retry requires a provider guarantee covering the operation, payload, key, and retry window.

## Screens and artifacts

| View | Behavior |
| --- | --- |
| Playground | Loads the three example workflows or accepts raw JSON edits. Provides structured validation, explicit bounds, cancellation, and guided voucher controls. Guided editing updates the actual contract and formats the JSON, retaining unrelated values. |
| Overview | Shows safety, coverage, findings, completion, review, assumptions, and exclusions from the report. Generated results can export the exact submitted contract, canonical report, and any witness. |
| Workflow | Draws the declared contract graph when a validated contract is present. Retry loops are separate from DAG layout. The selected node lists its routes and exact recorded transitions. Imported reports show their recorded path and reported terminal outcomes when available. |
| Counterexample | Shows path-level findings separately from the selected snapshot, including the first violating step and sticky path status. Controller observations, modeled world changes and full-state details are separate. |
| Compare | Shows the checked-in example variants or compares one pinned browser analysis with the latest completed submission. The browser comparison uses exact contract snapshots, effective settings, and reached results. |
| Import | Accepts a local portable JSON report with size, format, and consistency checking in its own worker. |

## Execution and privacy

The playground passes raw UTF-8 bytes, a draft revision and settings to the same disposable Worker used by the Phase 1 harness. Browser and CLI reuse contract validation, the interpreter, bounded exploration and report assembly. Web Crypto produces the same canonical hashes in a secure context. Replay remains a CLI operation.

The editor cancels an active run when its inputs change or when the user leaves. Timed-out, invalid, canceled, and late operations cannot publish a completed report. A previous valid report remains available as a snapshot and receives an explicit stale notice if the draft or settings change. The production content security policy blocks connections. Assets and examples are bundled. The app stores drafts, generated results, pins, and imports in page memory. Explicit downloads create local artifacts.

Import checks format and internal consistency. The viewer labels imported reports unverified across all report tabs and displays their verdict and gate as reported claims. The viewer cannot infer whether an imported file was independently reproduced. Comparisons use local analyses or bundled examples, and report exports are available for local analyses alongside their exact contracts. Every re-import is unverified. Run the original contract with identical versions, effective limits and completion settings to reproduce and compare the complete canonical report. Replay verifies a witness path against its original contract. Browser analysis produces a fresh local result. The analyzer models declared guarantees and cannot establish provider conformance. For the wire format and verification procedures see [Contract v1](contract-v1.md) and [Portable analysis report](portable-report-v1.md).

## Run and verify

```sh
npm --prefix dashboard ci --ignore-scripts --no-audit --no-fund
npm --prefix dashboard run build
npm --prefix dashboard run preview
node dashboard/node_modules/playwright/cli.js install chromium --only-shell
npm --prefix dashboard run test:browser
```

The browser suite serves the production assets on loopback. It verifies actual playground artifacts against fresh CLI bytes, replays witnesses, exercises the existing examples and viewer, and checks offline and fail-closed behavior. It also exercises keyboard use and scans sampled desktop and emulated mobile views with axe. Use `PLAYGROUND_SCREENSHOTS=OUTPUT_DIR` and `PLAYGROUND_EVIDENCE=OUTPUT_JSON` with the browser test command to capture product evidence.

[Release readiness](release-readiness.md) · [Phase 1 measurements and parity](evidence/browser-analysis-parity.json) · [Codex evidence](codex-evidence.md)
