# Final security and release review

**19 December 2026 independent review.** The adversarial audit at `6f8713c` returned HOLD. Local remediation of its five confirmed findings and the verification of the remediation candidate are recorded in [Codex evidence](codex-evidence.md#independent-adversarial-audit-and-remediation--19-december-2026). Independent re-verification is pending. The earlier release review below remains historical evidence.

**NARROW for public release preparation.** Engineering verification covers the bounded engine, CLI, offline viewer, CI commands, and local MCP adapter. The owner has approved Trivunel as the public name. Publication remains pending on owner approvals for licensing, the public Git identity, the publication copy, and release. See the [current publication plan](public-release.md).

## Findings and corrections

| ID | Severity | Affected component and reproduction | Correction and regression check |
| --- | --- | --- | --- |
| R01 | Medium | Set the authored transition ceiling to zero in the repaired voucher fixture. The baseline validator accepted it and the prototype analyzer reported incomplete, while the production CLI returned internal error `6`. The report envelope also required a positive transition ceiling. | The CLI and report schema now support the contract's zero horizon. The ordinary voucher run returns incomplete `4` with its initial frontier. An independently false initial invariant still returns `1` and replays a zero-transition witness. The authored cutoffs also pass CLI-to-MCP parity checks. |
| R02 | Medium | Change the repaired voucher report’s declared write guarantee to unknown while retaining its single assumption world. The baseline reader accepted the contradictory bounded pass. It also accepted an embedded conditional witness with a snapshot naming the wrong world. The dashboard uses this same reader. | The reader requires the complete set of unique provider alternatives and checks coverage, terminal classes and unsafe counts, exclusions, snapshot world, sticky violation state, and agreement between witness transitions and call annotations. CLI and Chromium tests exercise contradictory files. The dashboard identifies the verdict as supplied by the imported report. |
| R03 | Medium | In Chromium, hold delivery of a completed repaired-report worker result, close the import dialog, and deliver that result before the close event. The baseline replaced the currently displayed violation with the canceled import’s bounded pass. | Close and Escape abort synchronously, the result is committed only while the dialog is open, and worker cleanup is idempotent. The same browser reproduction preserves the displayed violation after close. |
| R04 | Low | Submit an escaped lone surrogate to the JSON reader, or use a directional formatting control in a key that appears in a terminal diagnostic. Baseline JSON decoding accepted the lone surrogate, and terminal output could contain the directional character. | The shared reader rejects lone surrogates and accepts valid Unicode pairs. Human terminal diagnostics escape directional and Unicode line controls. Core tests check both behaviors. |
| R05 | Medium, distribution | The production viewer bundle included React-family code and the Vite preload helper. Inspecting the baseline build found no full runtime notices in the distribution. | The dashboard build now carries the upstream MIT texts for React, React DOM, Scheduler, and the Vite preload helper. Chromium verifies the served notices. Selecting the project's license is a separate owner decision. [SPDX MIT terms](https://spdx.org/licenses/MIT.html) |
| R06 | Low, automation | The existing verification workflow ran the core and dashboard suites, while the MCP integration had only its local checks. A change affecting the MCP boundary could leave the configured hosted verification green. | Verification now installs the MCP lockfile, runs its strict check and protocol tests, and preserves the result summary. The command bodies were verified locally. |

The review found no critical or high-severity code defect in the exercised scope. Imported reports are still untrusted claims. Format and consistency checks cannot prove provenance or rerun every path. CLI replay reconstructs the reported witness against the original model and confirms the violated rule. It establishes feasibility of that path under the model, with shortestness and completeness determined by a new analysis.

## Engine and boundary review

- **State and search.** The breadth-first key includes the controller position and observation, attempts, fault balances, provider world, current external facts, historical counters, the effect ledger, and sticky violation state. The differential suite covers convergence and distinguishes a timeout before an effect from a lost reply after the effect. Retry ordinals and scoped keys retain operation identity across revisits. Reconciliation depends on the modeled world and yields an observation. Compensation preserves historical facts. Completion stays separate from the safety verdict. The unchanged oracles cover voucher, warehouse, and artifact publication.
- **Validation and cutoffs.** Core regressions exercise malformed JSON, duplicate decoded keys, invalid UTF-8 and Unicode escapes, nesting and byte ceilings, reserved property names, numeric forms and ranges, graph references, provider-world expansion, sticky violations, and witness budgets. Depth, state, and runtime cutoffs remain visible. The initial-state audit exercised both an incomplete cutoff and a violation despite incomplete coverage.
- **CLI and filesystem.** Isolated temporary tests checked nonregular input, directory aliases, existing output links, runtime staging permissions, malformed arguments, canonical exports, and replay against the wrong contract. Output creation refuses to replace existing entries. A two-file export can publish the report before a later witness write fails, and the CLI returns the failure. Choose a directory controlled by the caller for exports.
- **Dashboard.** Chromium exercised parsing in the worker, cancellation, offline import, text rendering, file and worker limits, keyboard operation, and accessibility checks. Desktop and mobile captures showed readable controls and the lost-acknowledgment example. The mobile cases checked for horizontal page overflow. The production policy blocks outbound connections and inline scripts. Installed Playwright browsers provided Chromium coverage. [Desktop screenshot](evidence/release/desktop-overview.png) · [Mobile screenshot](evidence/release/mobile-counterexample.png)
- **MCP.** Protocol checks verified both observed revisions and the two read-only tool schemas. The process observer confirmed a fixed Node executable and CLI argument list, an empty child environment, owner-only scratch permissions, one active request, and cleanup after timeout, cancellation, and disconnect. Inputs that attempted to supply a filesystem path were refused. The analyzer's verdict remains separate from the tool call status. Verification used the official SDK and raw stdio on macOS. A named host connection requires separate approval.

## Supply chain and privacy

Both lockfiles returned zero npm advisories in the full and production-only audits. This is a registry snapshot. The SDK and React family are the runtime dependencies. Test tooling and native CSS processors from the dashboard lockfile include MPL-2.0 components and are used during build or testing. The expected dashboard distribution ships the compiled viewer and its runtime notices. A release that also redistributes toolchains or installed dependency trees needs its own notice review. [npm audit documentation](https://docs.npmjs.com/auditing-package-dependencies-for-security-vulnerabilities/) · [Mozilla MPL distribution guidance](https://www.mozilla.org/en-US/MPL/2.0/FAQ/)

GitHub Actions use full action commit pins, read-only content permissions, ordinary pull-request triggers, checkout without persisted credentials, lockfile installs without package lifecycle scripts, and job limits. Unsafe fixtures have expected nonzero regression exits. Required gates use real process failures, while artifact collection preserves available diagnostics. The updated workflows have local command and static verification. Hosted execution, Linux Chromium startup, remote artifact collection, and required-check settings are pending. [GitHub Actions secure-use guidance](https://docs.github.com/en/actions/reference/security/secure-use)

Gitleaks reported no credential matches in the scanned local history. Targeted scans of tracked content and historical text blobs did not identify personal-path, private-key, private-email, or employer-confidential matches. The benchmark evidence includes hardware class and OS metadata. The app captures show synthetic workflow data. PNG inspection found no text or EXIF metadata chunks in the reviewed images.

All 23 commits at the start of review used a machine-derived author and committer identity with an address outside the GitHub no-reply domain. Changing Git configuration only affects subsequent commits. Choose a verified public identity before publication. If retaining a meaningful public commit sequence is required, get approval to prepare a separate sanitized publication copy and verify its metadata and artifacts while preserving the original local history. Review the proposed public history against the competition's evidence rules before choosing a publication strategy. [GitHub commit-email settings](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)

## Clean-export and performance results

From correction commit `8d5f3e5`, offline installs reproduced both lockfiles. All **128 core**, **nine Chromium**, and **12 MCP** tests passed along with all three strict TypeScript checks and the production dashboard build. The differential suite, 17 fixture analyses, nine canonical reports, seven original witnesses, and six generated witnesses in both forms passed. The SDK demo matched byte for byte. All three repaired policies returned zero when run through the actual release action shell with completion required. Actionlint reported zero errors across both workflow files.

The four in-process benchmark report hashes matched the baseline. For the 1,023-state workload, in-process median time was 2.896 ms at the baseline and 2.992 ms at the candidate. The corresponding p95 medians were 3.754 ms and 3.893 ms. In ten paired runs including process startup and report serialization, the median CLI times were 64.997 ms and 64.490 ms. This is a same-host sample for the committed workload. [Benchmark measurements](evidence/release/benchmark-comparison.json)

## Publication checklist

- [x] Verify the engine and legacy fixtures against the recorded oracles. Preserve witness replay and canonical sample reports.
- [x] Verify CLI, browser and MCP boundaries and reproduce the dashboard build from the lockfiles.
- [x] Audit dependencies, record runtime notices, and scan tracked content, local history and release images.
- [x] Approve the public product name, Trivunel.
- [ ] Approve the project license and attribution.
- [ ] Approve the publication identity and history strategy. Review the proposed public copy before creating any remote.
- [ ] Confirm official competition lifecycle labels, ownership rules, evidence requirements, and submission cutoff.
- [ ] After authorized publication, verify hosted Actions, artifact handling and required checks. Record any additional browser or named MCP-host compatibility that is actually verified.

## Competition evidence audit

| Internal category | Evidence and owner confirmation |
| --- | --- |
| Problem understanding | Product goals and synthetic scenarios are documented. The owner should confirm concrete workflow pain, audience, and examples they are permitted to share. |
| Research and feasibility | Voucher and warehouse feasibility notes and the publication oracle are retained. Confirm which workshop materials and problem-selection notes may be submitted. AgentPreflight is the historical working name. |
| Architecture and planning | Versioned contract, architecture, dashboard, CI and MCP designs are checked in. Confirm the approved final submission scope and official workshop rubric wording. |
| Implementation, testing and debugging | Local history, independent expected-outcome documents, differential tests, repaired defects, protocol results and release images are available. Record any requested workshop evidence alongside the actual commands and artifacts. |
| Review | This engineering audit is recorded with its reproduction and verification evidence. Independent human review or eligible external feedback, if required, remains for owner confirmation. |
| Automation | Workflows, pinned inputs, and local gate and build outputs are preserved. Hosted runs remain pending after publication approval. |
| Model selection and reasoning effort | Confirm the actual model and reasoning settings for the sessions where they were not visible. Existing records identify these as requiring manual confirmation. |
| Codex capability use | The evidence log records the observed workspace edits, shell, Git and browser or SDK verification. The owner should confirm which original session links or exports can be shared. |

These are internal evidence categories. Use verified workshop material for the official lifecycle labels. [Codex evidence record](codex-evidence.md)
