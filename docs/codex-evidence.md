# Codex evidence record

## Session objective and settings

Validate whether an offline bounded checker can discover and replay a duplicate voucher issuance caused by an ambiguous timeout. Scope is the synthetic feasibility prototype. Mapping this session to the official lifecycle labels remains pending workshop confirmation.

| Setting or capability | What was used |
| --- | --- |
| Actual model | Requires manual confirmation. The selected model identifier was not observable. |
| Actual reasoning effort | Requires manual confirmation. The selected effort was not observable. |
| Codex workspace editing | Wrote and committed the independent oracle before editing the engine. Implemented the checker, voucher model, CLI, tests, and runnable instructions. |
| Codex shell execution | Inspected Node and Git, ran tests and strict type checking, exercised CLI exports and replay, and compared CLI results with the prewritten oracle. |
| Local Git | Initialized `main`, committed the oracle as `838baf4`, and committed the verified checker and witness as `4dd9ad8`. Git used its automatic local identity. Review author metadata before publishing these commits. |

## Decisions and verification

- Used dependency-free TypeScript on Node.js 24.22.0. Split bounded search from voucher behavior. Preserved provider behavior, effect history, controller phase and observation, retry and fault budgets, and first outcome in the state identity. The first-outcome label preserves separate recovery coverage for the two timeout histories, even if they reach equivalent business states. The controller does not consult this label or the provider's hidden ledger.
- Used a deterministic breadth-first search and checked invariants before classifying terminal states. An acknowledged duplicate can reach `COMPLETE` and still violate the safety invariant. Reaching `REVIEW_REQUIRED` preserves the distinction between avoiding another effect and completing recovery.
- Treated unknown deduplication as two fixed provider alternatives. A witness that exists in only one alternative is conditional. The state cap reports an incomplete search if no counterexample has been found. A completed search at a shorter requested horizon reports its live frontier explicitly.
- Replay binds the witness to the normalized model and checker version. It reconstructs legal transitions, compares state snapshots, rechecks the invariant, and verifies a SHA-256 checksum. The checksum detects edits and carries no signature. Replay establishes that the path is valid, while breadth-first search establishes the witness length under the model.

| Command or check | Observed result |
| --- | --- |
| `node --test` | **15 passed, 0 failed, 0 skipped**. The default test runner includes the TypeScript tests. |
| `node --check` on the three source files and the test file | All four parsed successfully. |
| Strict no-emit type check using the existing VS Code TypeScript 6.0.3 API and local Node type declarations | Initial run found a replay-input narrowing error. The corrected version passed with no diagnostics. No compiler dependency was installed in the project. |
| `node src/cli.ts analyze fixtures/voucher.json --export docs/evidence/voucher-counterexample.json` | Exit `1`, as expected. The checker exported a three-transition duplicate witness. |
| `node src/cli.ts analyze fixtures/voucher-repaired.json` | Exit `0`. Both timeout paths completed with one voucher using the declared same-key guarantee. |
| `node src/cli.ts analyze fixtures/voucher-unknown.json` | Exit `2`. Duplicate issuance occurred only in the non-deduplicating alternative. |
| CLI oracle comparison via an inline `node --input-type=module` script | All five policy combinations in the [prewritten oracle](feasibility-experiment.md) matched. The one-state cap produced `incomplete` with undetermined completion. |
| `node src/cli.ts replay fixtures/voucher.json docs/evidence/voucher-counterexample.json` | Exit `0`, reproduced `AT_MOST_ONE_VOUCHER`. A modified world snapshot and replay against the repaired model both returned exit `2`. Tests also reject edited transitions, altered checksums, malformed traces, and histories that do not violate the stated invariant. |
| `git archive --format=tar HEAD`, extracted at `4dd9ad8` into a temporary directory, followed by `node --test` and replay | **15 passed** from the committed snapshot. Its committed witness reproduced the same invariant violation. |

| Policy | Safety result | States explored | First timeout before effect | First timeout after effect |
| --- | --- | ---: | --- | --- |
| Blind retry, no deduplication | Violation | 7 | Complete, one voucher | Complete, two vouchers |
| Same key, declared deduplication | Pass within bounds | 7 | Complete, one voucher | Complete, one voucher |
| Same key, unknown deduplication | Conditional risk | 14 | Complete, one voucher in both alternatives | Complete, one or two vouchers depending on the alternative |
| Stop for review, unknown deduplication | Pass within bounds | 10 | Review, zero vouchers | Review, one voucher |
| Fresh retry key, declared deduplication | Violation | 7 | Complete, one voucher | Complete, two vouchers |
| One-state cap on the repaired model | Incomplete | 1 | Undetermined | Undetermined |

The [exported witness](evidence/voucher-counterexample.json) follows `prepare → issue/1/TIMEOUT_APPLIED → issue/2/ACK_APPLIED`. World counts are `0 → 0 → 1 → 2`, and the controller observes `TIMEOUT` at count `1`. The model, fixtures, test suite, CLI, and witness are in `4dd9ad8`. The oracle is in `838baf4`.

## Review and second-workflow sketch

The search checks every admitted state and retains the first visit in a FIFO queue. Equivalent states have the same relevant future behavior under this fixture. The generic test includes two paths converging on a failing state and verifies that the duplicate is skipped and the shorter witness retained. The three-transition voucher witness agrees with the oracle's lower bound. A two-transition run leaves two live frontier states and cannot find the duplicate within its requested horizon.

For a second workflow, consider a warehouse that reserves stock, then requests courier pickup. Upon a confirmed booking failure it releases the reservation. A failed release can leave the hold active, and a successful release with a lost acknowledgment can leave the controller unsure whether stock is still reserved. Model the reservation and booking in world state and the acknowledgments and reconciliation results in controller state. The release is a regular side-effecting step, with a key scoped to the reservation and separate before-effect failure and after-effect timeout outcomes. Report a residual hold if the workflow claims cancellation while the hold remains, and require confirmed absence of the booking before releasing stock. If a lookup may be stale or the booking may still commit, hold for review instead of assuming it failed.

On paper, this fits the same engine interface for initial states, successors, identity, terminal states, and invariants. It would require a second domain model or a shared declarative contract interpreter, along with replay support for that model. This prototype's JSON format and CLI recognize the voucher domain only. The warehouse workflow was neither implemented nor executed.

## Limits and next decision

The voucher proof is bounded to one order, one controller, one fault in the standard fixture, and a declared matching-key lifetime covering the run. It excludes late commits, concurrency, provider inconsistency, expiry, and process crashes. A declared provider guarantee is an input assumption. The prototype cannot verify that a real provider implements it. No live tools, external infrastructure, or paid APIs were used.

**GO on the bounded engine approach.** The required experiment passed against the independent oracle. Before broadening the product, verify that a second executable workflow fits a shared contract design without changing the checker. The next phase requires user review.
