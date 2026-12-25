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

## Second session — warehouse generalization

The objective was to validate a second workflow through the same checker. The selected model identifier and reasoning effort both require manual confirmation. Neither setting was observable in this session. Codex used workspace inspection and editing, shell execution, a bundled TypeScript compiler in no-emit mode, and local Git. No dependencies or external services were used. The official lifecycle labels remain pending confirmation.

### Milestones and checks

| Command or artifact | Observed result |
| --- | --- |
| `git status --short --branch`, `git log`, `git remote -v`, and inspection of `AGENTS.md` | Clean baseline `main` at `7c3e856`, three local commits, no remotes. |
| Baseline `node --test`, strict no-emit check, and `node src/cli.ts replay fixtures/voucher.json docs/evidence/voucher-counterexample.json` | 15 tests passed, strict TypeScript 6.0.3 passed for four files, and voucher replay reproduced `AT_MOST_ONE_VOUCHER`. |
| [Warehouse oracle](warehouse-experiment.md) | The paper specification and oracle were committed in `eb66997` before writing the adapter. |
| `node --test` and `node --test test/voucher.test.ts` | 28 combined tests passed, 0 failed or skipped. The isolated original suite passed all 15 tests. The warehouse suite covers the hand-derived retry histories and their distinct terminal projection, unsafe abort, state and horizon cutoffs, and replay checks. |
| Strict TypeScript 6.0.3 check via the local VS Code compiler API and existing Node declarations | An initial test-helper narrowing error was corrected. All eight TypeScript files passed the final strict no-emit check. |
| `node src/cli.ts analyze` on all four warehouse fixtures and temporary retry, stop, and bounds controls | The inline CLI comparison matched the oracle controls. The repaired model showed acknowledged recovery after both first-timeout variants. Exit codes were `1` for violations, `2` for conditional risk or incomplete exploration, and `0` for the bounded safety passes. |
| Warehouse CLI export and replay, with tamper and cross-workflow checks | Both exported witnesses replayed with exit `0`. An edited world snapshot and a voucher witness supplied to the warehouse model both returned exit `2`. |
| `git diff 7c3e856 --exit-code -- src/explorer.ts docs/evidence/voucher-counterexample.json` | The explorer and original voucher witness are byte-for-byte identical to baseline. The tests also regenerate the same voucher witness bytes. |
| `git archive --format=tar c3ddcb2` followed by clean-export tests, type checking, and all three committed replays | 28 tests passed. Strict no-emit checking passed for eight files. The voucher witness and both warehouse witnesses reproduced their invariant failures. |
| `git log --format='%ae%n%ce'` with address classification | The history uses a machine-derived local address in both author and committer metadata. A public clone may expose the machine name and local account information. Inspect or update identity before public release. Existing commits were not changed or rewritten. |

### Results at the declared warehouse bounds

The counts are distinct explored states and distinct terminal states. An invalid terminal is counted separately from valid fulfillment, valid compensated abort, or a stop for review.

| Model | Safety | States | Fulfilled | Compensated abort | Review | Invalid terminal |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Same-key retry without deduplication | Violation | 20 | 1 | 3 | 8 | 2 |
| Abort on unconfirmed release | Violation | 8 | 1 | 1 | 0 | 3 |
| Same-key retry with declared deduplication | Pass within bounds | 19 | 1 | 4 | 8 | 0 |
| Same-key retry with unknown deduplication | Conditional risk | 39 | 2 | 7 | 16 | 2 |
| Stop for review with unknown deduplication | Pass within bounds | 16 | 2 | 2 | 6 | 0 |
| Fresh retry key with declared deduplication | Violation | 20 | 1 | 3 | 8 | 2 |

The two-transition horizon reached a live compensation frontier and found no compensated abort within the horizon. The one-state cap reported `incomplete` and both completion types were undetermined. Both [duplicate restock](evidence/warehouse-duplicate-counterexample.json) and [residual hold](evidence/warehouse-residual-counterexample.json) witnesses were generated from the CLI and committed with the adapter in `c3ddcb2`.

### Engineering review and contract implications

- **Exploration and deduplication.** The FIFO traversal and `StateModel` interface are unchanged. Voucher and warehouse use separate domain adapters. The warehouse key contains provider behavior, current state, historical credit keys, controller state, and fault budget. It retains first-release labels for outcome coverage. After an initial committed timeout, a second pre-effect timeout and a timed-out deduplicated reply converge in the declared-provider run. Their world state, observation, history, and remaining resources match. A first timeout in the before-effect world and one in the after-effect world remain distinct despite identical controller observations. The repaired run observed one deduplicated transition.
- **Observation and conclusions.** The recovery policy uses only the observed outcome, the attempt count, and configured policy. Provider behavior affects the simulated world and historical credits. A definite rejection applies to that attempt and cannot clear an earlier ambiguous result. A terminal abort without an acknowledged release is invalid even when the hold was in fact cleared. Completion in the warehouse summary requires a terminal outcome with no violations. That suffices here because the only non-terminal safety failure, a duplicate historical credit, persists for the rest of the run. A future model with recoverable invariant violations will need path-aware success semantics.
- **Bounds and unknown guarantees.** Attempt and fault limits are part of the domain model. The explorer applies transition and state limits independent of the domain. A transition-bound pass applies only to that horizon. A state-cap cutoff can leave unknown branches, even if a known counterexample already establishes a failure. The two provider alternatives are fixed within each trace. Conditional risk requires the weaker modeled alternative for this fixture. A safe stop for review does not establish successful compensation or verify provider behavior.
- **Replay and validity.** Both adapters now use the same normalized-model hash, witness envelope, step reconstruction, and checksum verification. Replay rejects transitions beyond a terminal or prior violation. It validates the steps under the declared model and does not certify authorship or independently prove shortest length. Fixture routing lives in the CLI, outside exploration.
- **Next contract boundary.** Both models appear expressible with one finite declarative format covering typed current facts and append-only effects, observation-only controller guards, named outcomes with explicit world effects, per-operation keys and retry budgets, alternate assumptions, and terminal invariants. Define canonical serialization and transition IDs as part of that format. Both models still have handwritten transitions, keys, and completion summaries. The tests support a contract-engine experiment, not a claim that a shared interpreter has been implemented or verified.

**GO for a minimal declarative contract engine, pending user review.** Use these two prewritten oracles and preserved replay artifacts as the acceptance bar for the next phase. The warehouse fixture still assumes definitive booking outcomes, one order, no concurrent actors, stable keys, and no late commits or crashes. Keep the full product paused.

## Third session — milestone 1 contract specification and validation

**Objective:** freeze and validate the declarative contract vocabulary before implementing the shared interpreter. The actual selected model identifier and reasoning effort still require manual confirmation. Neither was observable in this session. Codex used read-only workspace inspection, controlled edits, the shell for test and CLI verification, the locally available TypeScript compiler, and local Git. Implementation was performed in this session without delegation. Official lifecycle-stage names are still pending confirmation.

### Decisions and artifacts

- [Product requirements, architecture, and roadmap](product.md) distinguish milestone 1 from the planned interpreter, report, dashboard, and CI work. The internal submission target remains January 10, 2027.
- [Contract v1](contract-v1.md) freezes invocation precondition checks, the separation of effects and acknowledgments, shared operation identity and deduplication, named fault budgets, and explicit compensation and reconciliation. It specifies plain integer notation so rounding during JSON decoding cannot turn a fractional token into an apparently valid integer.
- `src/contract-schema.ts` is the authored structural definition and derives the TypeScript types. `src/contract-json.ts` checks bounded raw input before JSON decoding can discard duplicate keys. `src/contract-structure.ts`, `src/contract-semantics.ts`, `src/contract-diagnostics.ts`, and `src/contract.ts` handle validation and JSON Pointer diagnostics. `src/cli.ts` adds `schema` and `validate` while keeping legacy commands available.
- `fixtures/contracts/` contains seven declarative voucher and warehouse fixtures, including unsafe, repaired, and unknown guarantees. `test/contract.test.ts` adds 25 tests. No dependencies were introduced. Strict checking used TypeScript 6.0.3 already available in the VS Code installation and existing local Node type declarations.

### Commands and results

| Check | Observed result |
| --- | --- |
| `git status --short --branch`, `git log`, and inspection of `AGENTS.md` | Clean baseline on `main` at `0008c62`. |
| Baseline `node --test`, TypeScript API strict no-emit check, and the three legacy `node src/cli.ts replay` runs | 28 tests passed, eight TypeScript files passed, and all three legacy witnesses reproduced their invariant failures. |
| `node --test` after implementation | 53 passed, 0 failed, 0 skipped, including all 28 existing tests. |
| `for contract in fixtures/contracts/*.json; do node src/cli.ts validate "$contract"; done` and `node src/cli.ts schema` | Seven fixture validations succeeded. The CLI exported the v1 structural schema. Validation rejects byte, depth, and assumption cutoffs, ambiguous JSON keys and numbers, and invalid graph and tool relationships. |
| `git diff 0008c62 --exit-code -- src/explorer.ts src/voucher.ts src/warehouse.ts src/witness.ts docs/evidence` | No changes to the explorer, legacy adapters, replay core, or committed witnesses. All three legacy replays repeated their baseline checksums. |
| `git archive --format=tar b14ea4c` into an isolated temporary directory, followed by tests, strict no-emit check, seven fixture validations, schema emission, and three replays | 53 passed, 0 failed, 0 skipped. Strict TypeScript checking passed for 15 files. All seven fixtures validated, and the three legacy witnesses replayed with identical checksums. |

`7ebcfd0` records the approved requirements and contract decisions. `b14ea4c` records the validator, fixtures, tests, and run instructions. The local Git identity warning from the previous milestone still applies before publication.

**GO for implementing the shared interpreter after review.** Validation proves well-formed input and the specified static checks. It does not establish that declarative outcomes match the handwritten adapters or that any provider honors its guarantee. Keep both independent oracles and the legacy witnesses as the differential acceptance bar. Runtime state exhaustion, application effects, canonical analysis reports, and declarative replay are subsequent work. The contract language remains bounded and excludes concurrent calls, late commits, expiry, and crashes.

## Fourth session — milestone 2 shared declarative interpreter

**Objective:** interpret validated v1 contracts through the existing `StateModel` interface and initially verify the seven declarative fixtures. The selected model identifier and reasoning effort remain unobservable and require manual confirmation. Codex used workspace inspection and edits, local shell tests, the locally available TypeScript compiler, CLI runs, Git, and a temporary archive for independent clean-export verification. No dependencies were added and no modeled tools were executed.

### Implementation decisions and review

- `src/interpreter.ts` compiles current and historical facts, visible observations, operation-wide key sequences, step-local retry counts, fault pools, and fixed provider alternatives to `StateModel`. The router uses observations and retry state. World facts are visible to applicability checks, invariant checks, modeled effects, and the explicitly authoritative probe. An unknown probe emits `UNKNOWN`. The warehouse booking rejection is untagged and therefore consumes no compensation fault.
- Invocation preconditions run before deduplication. They can block a call without dispatching or charging a fault. Applying outcomes record request and operation membership, and known duplicate requests still use the selected observation and consume tagged faults. Compensators use an explicit write and preserve historical effects. The two return paths after a lost acknowledgment and before-effect timeout can therefore diverge when deduplication is absent and converge after a repair.
- Counter overflow and underflow leave the prior external world and observation intact and stop the path with an explicit diagnostic. The modeled attempt and tagged fault remain recorded. A live horizon, state cap, or incomplete runtime path blocks a pass. A discovered failure still survives an incomplete search. An overall violation can span different failing rules in different worlds. A rule witnessed in a subset of worlds is conditional.
- The state key includes persistent prior-violation history, preventing a recovered-looking state from merging into a valid completion if its path violated an invariant earlier. Terminal reachability is reported by assumption world. Review terminals never count as successful or compensated completion. Repaired warehouse cases can still reach review after compensation faults exhaust attempts.
- The explorer change is limited to optional retention of the first finding per caller-supplied group. The declarative caller groups by assumption world and rule. Admission, traversal, invariant evaluation, terminal collection, and legacy finding retention keep their existing behavior. This bounds redundant trace materialization without pruned outcomes.
- `src/declarative.ts` reports coverage and world-specific findings and binds the shortest exported witness to a normalized contract hash and interpreter semantics version `1.0.0`. Replay checks the transition snapshots and the named invariant. The digest checks integrity and is not a signature or an independent shortest-path search. `analyze-contract` and `replay-contract` are additive milestone CLI commands.

### Observed fixture results

All seven searches completed within their declared bounds. The observed verdicts and witness lengths matched the previously committed [voucher oracle](feasibility-experiment.md) and [warehouse oracle](warehouse-experiment.md). Initial verification does not establish full differential equivalence.

| Fixture | Declarative result | States, declarative / handwritten | First shortest witness |
| --- | --- | ---: | --- |
| Voucher unsafe | Violation | 7 / 7 | Duplicate voucher, 3 transitions |
| Voucher repaired | Pass within bounds | 6 / 7 | Both timeout histories can complete with one issuance |
| Voucher unknown | Conditional risk | 13 / 14 | Duplicate voucher in the absent alternative only, 3 transitions |
| Warehouse unsafe | Violation | 15 / 20 | Duplicate restock, 4 transitions |
| Warehouse repaired | Pass within bounds | 13 / 19 | Both first-timeout histories can compensate with one credit. Other histories reach review. |
| Warehouse unknown | Conditional risk | 28 / 39 | Duplicate restock in the absent alternative only, 4 transitions |
| Warehouse abort | Violation | 8 / 8 | Abort with residual hold, 3 transitions. A separate finding flags abort without a release acknowledgment. |

The handwritten adapters retain the first outcome for reporting, which keeps some converging histories as separate states. The declarative key omits that reporting-only label. It retains distinct worlds, current and historical facts, budgets, observations, operation identities, and prior violation history. Consequently, raw state and terminal counts differ. Both repaired timeout histories are exercised explicitly so convergence cannot hide a missed recovery. Full projected-state and path comparison remains a next-milestone task.

Exported and replayed the [duplicate voucher](evidence/declarative-voucher.json), [duplicate restock](evidence/declarative-warehouse-duplicate.json), and [residual hold](evidence/declarative-warehouse-residual.json) witnesses. The original three legacy witnesses and both adapter source files remain byte-for-byte at the baseline versions.

### Commands and verification

| Check | Observed result |
| --- | --- |
| `git status --short --branch`, `git log`, and review of `AGENTS.md`, `docs/product.md`, and `docs/contract-v1.md` | Clean baseline at `fd597bc`. |
| Baseline `node --test`, strict no-emit check, all seven `validate` calls, and three legacy `replay` calls | 53 tests passed. Strict TypeScript 6.0.3 passed for 15 files. The contracts validated and the three legacy hashes matched. |
| `node --test test/declarative.test.ts` during development and final `node --test` | Final total 76 passed, 0 failed, 0 skipped, including the 53 baseline tests and 23 interpreter tests. Controls include counter overflow and underflow, an unsupported position, horizon and state limits, fresh keys across two sites, and prior-violation merging. |
| Strict TypeScript 6.0.3 via the existing VS Code compiler API and existing Node declarations | Passed for all 18 TypeScript files. |
| CLI `analyze-contract` across all seven fixtures, and CLI `analyze` across the seven corresponding handwritten fixtures | Matched initial oracle verdicts and exit codes. Observed differences are recorded above. |
| CLI `analyze-contract --export` and `replay-contract` on three committed witnesses | Reproduced all three invariants. Tests rejected edited states, duplicate fields, contract and semantics-version mismatches, checksum changes, and export overwrites. |
| `git archive --format=tar 2754f6e`, temporary clean export, followed by tests, strict no-emit check, fixture validation and analysis, and six replays | 76 tests passed. All 18 files type-checked. Seven fixtures validated and analyzed, and all three declarative and three legacy witnesses replayed. |

`2754f6e` records the interpreter, reporting and replay slice, tests, and generated witnesses. The automatically derived local author identity remains subject to review before any public release.

**GO for comprehensive differential verification after review.** The first seven oracle checks support the shared interpreter. Complete equivalence, a third independently specified workflow, production CLI and reports, dashboard, and release gates are later work. Supported runs are finite, sequential, and assume the declared provider behavior. Concurrent calls, key expiry, late commits, and process crashes remain outside the v1 model.

## Fifth session — milestone 3 differential verification

**Objective:** compare the two reference adapters against the shared interpreter, audit state merging, and validate an unrelated synthetic registry workflow. The selected model identifier and reasoning effort were not observable and still require manual confirmation. Codex used local workspace inspection and editing, shell execution, test development, a bundled TypeScript compiler, local Git, and a clean archive. Sole project implementation ownership was preserved. The publication oracle was derived by hand separately from fixture execution. No independent human review or external usability feedback occurred.

### Coverage and findings

- The [differential method](differential-method.md) and [publication oracle](artifact-publication-oracle.md) were committed in `5b2ef43` before implementing or running the publication fixtures. The paired walk compared 553 history prefixes across 37 policy and boundary configurations. It separately compared the seven committed fixture pairs and native state-cap controls. Projections covered current and historical effects, applied-request identity and ordinal, observations, attempts, remaining faults, worlds, terminal classes, prior violations, and corresponding witnesses. The handwritten adapters and their oracles and witnesses were preserved.
- All 18 nontrivial merge groups in the five reduced fixtures preserved normalized state and labeled next choices. The groups account for 24 fewer reference states across those fixtures. An extended warehouse case also verified a nonterminal `F T` / `T T` merge with the hold still active, no historical restock credit, two attempts used, and one fault left. Fresh-key and non-deduplicating branches remain distinct when they produce different effects. The state-cap tests show why the same numeric cap can produce different coverage for different state keys. At cap six, the repaired voucher exhausts the six declarative classes while the seven-state reference graph remains incomplete. The declarative report also explicitly blocks an open horizon where the legacy `pass-within-bounds` verdict can coexist with a noted frontier.
- The publication fixture was expressed entirely through v1 JSON. Repaired explored nine states and passed, unsafe explored ten states and found duplicate publication, and unknown lookup explored six states and passed with timeout paths in review. The repaired oracle permits a forward retry after `NOT_APPLIED`, confirms `APPLIED` without another write, and leaves unavailable lookups unresolved. The [unsafe witness](evidence/declarative-artifact-publication.json) follows `TIMEOUT_APPLIED → APPLIED → ACK_APPLIED`, taking the historical publication count from zero to one to one to two.
- **Medium severity, signed-zero replay defect.** A valid `-0` counter produced a negative-zero initial witness value. Serializing that witness converted the value to `0`, so strict replay rejected its own export. Normalizing signed zero during bounded JSON decode fixes the round-trip and makes `-0` and `0` yield equal reports. The regression recreates a witness from the signed-zero contract, serializes it, and successfully replays it. No interpreter, explorer, legacy-adapter, or previous witness change was needed. No other correctness defect was established within the cases exercised.
- Adversarial checks include hidden-state equality of pre-lookup controller views, an already-applied unrelated operation, distinct operation identities using the same ordinal, forward reuse, unknown lookup and guarantee worlds, history and residual effects, terminal and initial invariant violations, overflow and underflow, state and horizon cutoffs, changed-bound witness rejection, and deterministic canonical output. Existing tests for these behaviors were rerun with added negative controls. The 16-world case retains every assumption and rejects a fifth unknown tool.

### Commands and observations

| Check | Observed result |
| --- | --- |
| Baseline `git status`, review of the approved specifications, `node --test`, strict no-emit check, CLI validation and analysis, and legacy/declarative replay | Clean at `e9d4a58`. 76 tests passed, 18 TypeScript files passed, all seven declarative contracts ran, and six witnesses replayed. |
| `node --test test/differential.test.ts test/artifact-publication.test.ts test/resource.test.ts` and the full `node --test` | The final suite passed 99 tests, 0 failed, 0 skipped. The 23 new tests include the differential matrix, exhaustive publication oracle checks, signed-zero regression, and resource controls. |
| TypeScript 6.0.3 strict no-emit check using the existing local compiler and Node types | Passed for 22 source, test, and benchmark files. No package was installed. |
| Legacy `analyze`, declarative `validate` and `analyze-contract`, and both replay commands | Analyzed all seven legacy fixtures and validated and analyzed all ten declarative fixtures. Replayed the six saved witnesses and the new publication witness. The seven original analyzed fixture pairs retain their expected verdicts. |
| `node scripts/benchmark.ts` | Wrote [measured results](evidence/m3-benchmark.json). Compared canonical results byte-for-byte across three warmups and 20 measured runs per contract. Benchmarks do not put time or memory fields into analyzer reports. |
| Inline fresh-process CLI timing and 13-level state-cap control | Ten CLI runs on the 1,023-state workload yielded identical outputs. A separate theoretical 16,383-state workload admitted 10,000 states in 126.266 ms and returned `incomplete`. The observed RSS samples were 92.188 MiB before and 144.547 MiB after the large run. Static validation rejected 10,001 as a configured cap. |
| `git archive --format=tar 5b4c40c` into a clean temporary directory | 99 tests passed, all 22 files type-checked, 7 legacy and 10 declarative fixtures analyzed, the 1,023-state workload ran, and all seven witnesses replayed. |

**Measured performance.** Apple M5, arm64, macOS 27.2.1, 10 logical CPUs, 16 GiB RAM, Node v24.22.0. In-process validation through report construction measured `p50 / p95` of 0.330 / 0.686 ms for voucher, 0.470 / 0.726 ms for warehouse, 0.230 / 0.349 ms for publication, and 5.501 / 6.462 ms for 1,023 states. On that workload, process RSS sampled at trial boundaries was 107.56 MiB before and at most 131.02 MiB in the sampled run. A separate 10-run fresh-process CLI check, including startup and output serialization, measured 114.220 ms median and 183.149 ms p95. These are measurements on this machine, not performance guarantees. The cap tests also show that a one-state-short budget is incomplete and a previously established failure survives a later cutoff.

`5b2ef43` freezes the oracle and method. `5b4c40c` records the verification suite, publication fixture and witness, signed-zero correction, and benchmark. The commits retain the existing local author identity; address that metadata before publication.

**GO for production CLI and portable report development after review.** The audited bounded workflow projections, replay, and resource controls support that next step. The results do not establish provider guarantees or equivalence beyond the tested workflow families, bounds, and policies. Late commits, concurrent requests, crash recovery, partial application, and key expiry remain outside v1. The production CLI, report package, dashboard, release CI, and any permitted usability feedback remain later work.

## Milestone 4 · Production CLI and portable reports

Turn the verified bounded interpreter into an offline CLI with portable reports, replay, and fail-closed process exits. Official lifecycle labels remain pending confirmation.

| Setting or capability | Recorded use |
| --- | --- |
| Model and reasoning effort | Both require manual confirmation. The selected model identifier and reasoning setting were not observable. |
| Codex workspace editing and shell execution | Implemented the CLI, closed report schema, bounded report reader, export handling, and evidence-based explanations. Ran tests, strict TypeScript checking, fixture comparisons, archive verification, and replay. |
| Local Git | Verified the clean baseline at `6032cc1`. Committed the CLI, tests, examples and documentation as `2687ae4`. Git used its machine-derived local author address. Review metadata before public release. |

The primary `analyze` and `replay` commands now accept declarative contracts. The legacy model dispatch and explicit prototype aliases retain their JSON output and original exit mapping. The existing breadth-first explorer, interpreter, handwritten adapters, checked-in contracts and saved witnesses were preserved. The shared declarative wrapper accepts smaller search ceilings and keeps witnesses bound to the original contract. The shared replay code now distinguishes an invalid witness from an unexpected failure.

| Command or check | Observed result |
| --- | --- |
| `node --test --test-reporter=dot` and strict TypeScript no-emit on baseline | 99 tests passed. TypeScript 6.0.3 passed for 22 files. |
| CLI validation, analysis and replay at baseline | All seven handwritten models and ten declarative contracts returned expected results. All seven existing witnesses replayed. The verification command uses the publication oracle's bounded pass for the unknown-lookup case. |
| `node --test --test-reporter=spec` after implementation | 120 passed, zero failed and zero skipped. The new CLI suite covers parser behavior, mixed verdicts, explicit completion, canonical output, old and new replay, tampering, no-overwrite exports, size limits and stdout failure. |
| Strict no-emit through the existing TypeScript 6.0.3 API on `src/*.ts test/*.ts scripts/*.ts`, and `git diff --check` | All 27 TypeScript files passed and the diff had no whitespace errors. No toolchain dependency was installed. An earlier check caught a constructor parameter property unsupported by Node's strip-only execution. It was replaced with an explicit property. |
| `node src/cli.ts analyze CONTRACT --json --gate --export-report FILE`, `validate --report FILE`, and `replay CONTRACT FILE --json` | Nine reports generated. All validated and matched fresh canonical output. All five embedded witnesses reproduced. The warehouse conditional fixture also produced identical bytes over ten runs and with reversed object-key order. |
| `analyze fixtures/benchmarks/branching-1023.json --gate --json` | A bounded pass over 1,023 states through the production interface. |
| `git diff 6032cc1 --exit-code -- src/explorer.ts src/interpreter.ts src/voucher.ts src/warehouse.ts fixtures docs/evidence` | No changes in the checked paths. |
| Clean temporary export from `git archive --format=tar 2687ae4` | Repeated all 120 tests and strict checking on 27 files. All 17 workflow fixture analyses, seven original witness replays, nine byte-matched reports, five embedded witness replays and the 1,023-state benchmark passed from the committed snapshot. |

| Contract variant | Unsafe | Repaired | Unknown |
| --- | --- | --- | --- |
| Voucher | Violation, 7 states, exit 1 | Pass, 6 states, exit 0 | Conditional risk, 13 states, exit 3 |
| Warehouse compensation | Violation, 15 states, exit 1 | Pass, 13 states, exit 0 | Conditional risk, 28 states, exit 3 |
| Artifact publication | Violation, 10 states, exit 1 | Pass, 9 states, exit 0 | Bounded pass with reachable review and success, 6 states, exit 0 |

[Portable report v1](portable-report-v1.md) defines report fields and limits. [Example reports](examples/reports) contain synthetic data only. The report carries one replayable witness and summarizes additional findings. Report validation checks structure and internal consistency. Replay checks the stored counterexample against the contract. Neither operation certifies all analysis claims in an externally supplied report. The completion gate is explicitly opt-in and existential per assumption world. File exports require a filesystem that supports hard links, and exports to two destinations are separate operations.

## Milestone 5 · Offline interactive dashboard

Add a browser console for inspecting the verified CLI reports. The opening voucher example makes the modeled effect visible beside the controller timeout. The timeline then leads to the violation, and comparison shows the analyzed repaired and unknown policies. Official lifecycle mapping remains pending confirmation.

| Setting or capability | Recorded use |
| --- | --- |
| Model and reasoning effort | Both require manual confirmation. The selected identifier and effort were not observable. |
| Codex workspace editing and shell execution | Extracted browser-compatible report validation, built the React dashboard, authored browser checks, and ran the CLI regressions, builds and replay checks. |
| Browser verification and image inspection | Ran Playwright with Chromium 151.0.7922.34 against the production preview and the loopback development URL. Captured and visually inspected real application screenshots. |
| Local Git | Baseline `64cd8c2`. Shared report validation in `bd53041`. Dashboard, lockfile, browser tests, screenshots and documentation in `3cb69ec`. Git used a machine-derived local author address. Review metadata before publishing. |

### Engineering decisions

- The dashboard shares the CLI's closed report schema, v1 validation and type. React and React DOM are the runtime dependencies. Vite serves and builds the static frontend. TypeScript, Playwright and axe-core are development dependencies. The package manifest pins direct dependencies and the lockfile pins the transitive dependency graph.
- Bundled views use the checked-in reports and their matching contracts. Imported reports expose the recorded path when a witness exists. The production import worker runs bundled code with a 4 MiB input ceiling, an eight-second validation budget, cancel-on-close, and no requests to an external service.
- The browser validates and displays report data. The CLI performs bounded analysis and semantic replay. A browser analysis port would need portable hashing and replay integration, isolated time and memory handling, and parity tests for canonical output and interruption. No explorer or interpreter logic changed.
- Vite registry lookup and localhost socket binding were blocked in the default sandbox. The authorized package installation and loopback checks ran with escalated permissions. The first dashboard type check identified a widened finding-classification type and the type was narrowed without changing emitted data. The browser runner initially found only an older cached Chromium revision. Installing the pinned runner's matching headless shell resolved startup.

| Command or check | Observed result |
| --- | --- |
| Baseline `node --test`, strict no-emit, CLI fixture analysis and replay at `64cd8c2` | 120 tests passed. TypeScript 6.0.3 passed on 27 files. All nine portable reports matched fresh CLI output, and all seven prior witnesses replayed. |
| `node --test --test-reporter=tap` and strict no-emit on `src/*.ts test/*.ts scripts/*.ts` after extraction | 120 passed, zero failed or skipped. TypeScript 6.0.3 passed on 28 files. |
| `npm --prefix dashboard run build` | Dashboard strict checking passed with locked TypeScript 5.9.3. Vite 8.4.3 generated the static HTML, CSS and JavaScript, including the inline import worker. |
| `npm --prefix dashboard run dev` and Chromium smoke check | `http://127.0.0.1:5173/` returned HTTP 200. The voucher graph displayed four declared nodes with no console or page errors. |
| `DASHBOARD_SCREENSHOTS=1 npm --prefix dashboard run test:browser` | Eight Playwright tests passed on the production build mounted under `/review/`. They checked all nine example results, timeline and graph navigation, comparisons, offline report import, incomplete results, invalid input rejection, safe markup rendering, desktop/mobile layout, and keyboard controls. Sampled axe WCAG 2/2.1 A and AA scans returned zero violations. No console errors or outbound requests were observed. |
| `git diff 64cd8c2 --exit-code -- src/explorer.ts src/interpreter.ts src/cli.ts src/voucher.ts src/warehouse.ts src/witness.ts fixtures docs/examples/reports` | No changes in the checked paths. |
| `git archive --format=tar 3cb69ec` into a temporary directory and `npm --prefix dashboard ci --offline --ignore-scripts --no-audit --no-fund` | Reinstalled from the lockfile and cache. The clean build's asset aggregate SHA-256 matched the working build at `35313a0cb6b1ae19de159174ea8152f3227efd9ce246d47846d5dc44ecb43ea6`. All eight browser tests, 120 core tests, both strict checks, all 17 legacy/declarative fixture analyses, seven existing witness replays, nine canonical reports, and five embedded replays passed again. |

[Desktop screenshot, 1440 × 1040](evidence/dashboard/desktop-overview.png) and [mobile screenshot, 390 × 1182](evidence/dashboard/mobile-counterexample.png) were captured from the production build using the real voucher witness. [Dashboard architecture](dashboard.md) documents report trust, browser scope, and setup.

## Milestone 6 · CI automation and reliability gates

Integrate the verified CLI with CI so a recovery policy can block a merge or release. Keep the test fixtures and their expected failures separate from the contracts required to pass the release gate. Official lifecycle mapping remains pending confirmation.

| Setting or capability | Recorded use |
| --- | --- |
| Model and reasoning effort | Both require manual confirmation. The selected model identifier and effort were not observable. |
| Workspace editing and shell execution | Added GitHub Actions configuration, a reusable composite action, a thin process gate, bounded fixture and gate checks, a path-free test reporter and consumer documentation. Executed the verification and release shell bodies locally. |
| Web research and static checks | Matched official GitHub Actions release tags to commit SHAs with `git ls-remote`, checked Node 24.22.0 release availability, reviewed GitHub's security guidance, and checked both workflows and the consumer example with checksum-verified actionlint 1.7.12. Evaluated the composite shell in a scratch consumer workspace. |
| Browser and release checks | Ran the existing Chromium suite against the production build. Repeated the workflow command bodies and release matrix from `git archive` with the locked toolchain and a cached Chromium installation. |
| Local Git | Baseline `91f4ffc`. CI implementation and integration guide in `895a7da`. Git used the machine-derived local author address. Review metadata before publishing. |

### Decisions and corrections

- Ordinary pull-request and main-branch push workflows use read-only repository permissions, SHA-pinned external actions, checkout without persisted credentials, and lockfile installs without package lifecycle scripts. Jobs and the subprocess are bounded. The composite action supplies input values as quoted arguments and the wrapper launches the existing CLI without a shell.
- The verification job asserts the exact exits for unsafe fixtures. The release matrix runs the three repaired policies with completion explicitly required. The gate depends on the process exit. A failed process can have a completed analysis report, so `exit.json` records the execution separately. Upload steps retain available diagnostics after failure and never set the gate step to continue on error.
- The installed Node types expose the test reporter stream through the public reporter signature. An initial strict check identified that the internal event-generator type was unavailable as a named export. The reporter now uses the public signature and writes only success and totals.
- Actionlint passed its built-in checks. The optional ShellCheck binary was unavailable, so the composite shell was also checked with `bash -n` and exercised directly with path values containing spaces. A local Actions runner was unavailable.

| Command or check | Observed result |
| --- | --- |
| Baseline `node --test`, strict no-emit, dashboard build, Chromium suite and CLI fixture checks at `91f4ffc` | 120 core tests and eight browser tests passed. Both type checks and the production build passed. Seven legacy analyses, ten declarative analyses, nine canonical report matches, and all seven saved witnesses were verified. |
| `node scripts/verify-ci.ts NEW_OUTPUT_DIRECTORY` | Seven legacy and ten declarative analyses verified, nine byte-matched portable reports, seven original witness replays, six generated standalone witnesses and six embedded replays. An intentionally mismatched replay exited `5`. The benchmark reached 1,023 states. |
| Actual gate subprocess results | Unsafe `1`. Repaired voucher, warehouse and publication `0` with completion required. Conditional `3`. Incomplete `4`. Invalid contract `2`. Review-only `0` with the default safety gate and `7` with explicit completion. Existing artifact directory `2` without changing its prior evidence. A non-writable CLI stdout caused execution exit `6` and preserved the generated analysis. |
| `actionlint -verbose`, `bash -n`, and the documented composite run outside the source repository | Zero static workflow errors. The vendored action returned `1` for unsafe and `0` for repaired, and replay reproduced the unsafe voucher violation in three transitions. |
| `git archive --format=tar 895a7da`, workflow shell bodies and release matrix | A clean lockfile install succeeded using the offline cache. All 120 core tests and eight browser tests passed, both strict checks passed with pinned TypeScript 5.9.3, all fixture and replay checks passed, and all three release policies exited zero with completion required. The static build matched the prior verified build, aggregate SHA-256 `35313a0cb6b1ae19de159174ea8152f3227efd9ce246d47846d5dc44ecb43ea6`. |
| `git diff 91f4ffc --exit-code -- src dashboard fixtures docs/examples/reports` | No changes to the production engine, CLI, dashboard, fixture contracts, or published reports. |

The clean export generated [gate exits](evidence/ci/gate-results.json), [fixture and replay results](evidence/ci/fixture-results.json), [core totals](evidence/ci/core-test-summary.json) and [browser totals](evidence/ci/browser-test-summary.json). See the [CI integration and security guide](ci-integration.md) for the reproduced consumer example. Hosted GitHub Actions execution, artifact upload, Ubuntu browser startup and required-check behavior remain pending once an authorized remote is available.

## Milestone 7 · Read-only local MCP integration

Expose existing contract validation and bounded analysis through local stdio. The MCP tool status distinguishes a completed request from the analyzer's safety verdict. Official lifecycle mapping remains pending confirmation.

| Setting or capability | Recorded use |
| --- | --- |
| Model and reasoning effort | Both require manual confirmation. The selected identifier and reasoning effort were not observable. |
| Web research and package inspection | Reviewed the official MCP 2026-07-28 release and TypeScript SDK stdio and protocol-version guidance. Checked public npm metadata and pinned `@modelcontextprotocol/server@2.5.0` and development-only `@modelcontextprotocol/client@2.5.0` in a separate lockfile. |
| Workspace editing and shell execution | Built the local adapter around the production CLI. Reused the report reader and moved the existing gate-exit table to a shared export. Executed protocol, core, browser, fixture and replay checks. |
| Official SDK client and raw stdio checks | Verified modern discovery, legacy initialization, tool listing and calls, cancellation, disconnect, malformed requests and frame limits. Captured the actual SDK voucher results. Verification used the official SDK and a raw protocol test peer. |
| Local Git | Baseline `a8a32a9`. Adapter, tests, lockfile, documentation and recorded responses in `a270f41`. Git used a machine-derived local author address. Review metadata before publication. |

### Architecture and boundaries

The adapter exposes `validate_contract` and `analyze_contract`. Each tool takes one inline JSON string. It launches the fixed Node executable and existing CLI with an argument array and an empty environment, writes one owner-only file in a private scratch directory, and admits one CLI subprocess at a time. The CLI owns deserialization, contract rules, exploration, verdicts, and canonical report generation. The adapter checks the result shape and CLI exit agreement, caps payload sizes, and waits for child close before removing scratch data. The production CLI deadline is 10 seconds.

The transport reserves stdout for protocol messages. The official SDK dropped syntactically invalid frames and rejected a malformed tool request with `-32602`. Its oversized-frame handling paused stdin but could leave the process waiting on an open peer pipe. The local wrapper destroys that pipe on close. The oversized regression now confirms clean exit without an analysis response. The initial PID check used `ps`, which was blocked by the sandbox. The final suite records real child PIDs in a test-only preload. It pauses real children for deterministic cancellation and disconnect checks. The timeout test starts the real CLI with a shortened test deadline.

| Command or check | Observed result |
| --- | --- |
| Baseline `node --test`, `npm run typecheck`, dashboard build and browser suite, and `node scripts/verify-ci.ts` at `a8a32a9` | 120 core and eight browser tests passed. Both strict checks, the production build, 17 fixture analyses, nine canonical reports and seven original witness replays passed. |
| `npm --prefix mcp run typecheck` and `npm --prefix mcp test` | Strict TypeScript 5.9.3 check passed. Twelve protocol and boundary tests passed. The official SDK negotiated `2026-07-28` and `2025-11-25`. Both paths discovered exactly two read-only tools. |
| Official client analysis and direct CLI comparison | Nine example results and a modified incomplete warehouse contract matched the CLI byte for byte. The embedded voucher witness replayed through the CLI. Conditional warehouse risk, repaired completion and artifact-publication reconciliation were checked. |
| Failure and cleanup tests | Oversized UTF-8 and disallowed arguments were rejected. A real child timed out without a report. Cancellation and disconnect reaped the observed child and removed scratch files. Malformed JSON and contradictory CLI results could not become passes. |
| `node mcp/demo.ts` | The captured modern-protocol response shows the unsafe voucher at exit `1`, seven states and a three-transition witness. The repaired one returned exit `0`, six states and violation-free completion within bounds. The reproducible response is in [voucher-demo.json](evidence/mcp/voucher-demo.json). |
| `git archive --format=tar a270f41` with clean offline installs from both lockfiles | All 120 core, eight browser and twelve MCP tests passed. All three strict TypeScript checks and the production build passed. The 17 fixture analyses, CI gate cases, seven original witness replays, six newly generated witness replays in each representation, and nine canonical report comparisons passed again. The MCP demo and dashboard build assets matched byte for byte. |

See [local MCP setup and security limits](mcp.md). AI host compatibility beyond the official SDK, non-macOS process behavior, abrupt parent termination cleanup, and hosted CI remain separate verification boundaries.

## Milestone 8 · Final security and release review

Independently recheck the release candidate, reproduce and correct verified defects, and identify the publication decisions that remain. The release recommendation is NARROW. The engineering evidence is ready for owner review. Publication depends on privacy, licensing, naming and competition decisions.

| Item | Recorded use |
| --- | --- |
| Model and reasoning effort | The selected model identifier and effort require manual confirmation. |
| Workspace, source and protocol review | Examined the engine, report validation, CLI I/O, dashboard worker and import lifecycle, SDK subprocess boundary, CI workflows, and both lockfiles. Used isolated CLI fixtures, an actual Chromium reproduction, the official SDK client, and source review to exercise the boundaries. |
| Dependency and release security | Ran full and production-only npm audits for both lockfiles, checked the manifest license inventory and browser runtime notice, reconfirmed three official Action tag SHAs, and linted both workflows with checksum-verified actionlint 1.7.12. |
| Privacy and capture | Ran redacted Gitleaks and a targeted scan of tracked files and 173 distinct historical text blobs at the baseline. Reviewed only the class and count of Git identity matches. Captured and visually inspected Chromium desktop and mobile images and checked their PNG metadata. |
| Local Git | Baseline `7638461`. Verified fixes, regression cases, runtime notices, CI checks, screenshots and readiness guide in `8d5f3e5`. The existing machine-derived Git identity remains a publication blocker. |

| Command or check | Result |
| --- | --- |
| Baseline `node --test`, dashboard and MCP suites, three strict checks, dashboard build and `scripts/verify-ci.ts` | 120 core, eight browser and 12 MCP tests passed. Canonical fixture reports, original replay and CI gate cases passed. |
| Targeted reproductions | A valid zero-transition horizon caused production CLI exit `6`. Report validation accepted a pass with a missing assumption alternative and a witness with an inconsistent world. The baseline reader accepted an escaped lone surrogate. Chromium reproduced a completed import overwriting the displayed verdict after the dialog closed. The final suite verifies each correction. |
| Isolated filesystem and MCP checks | The CLI refused existing output links, identical destinations reached through parent aliases, nonregular input, and a staging permission failure. MCP verified exact argv, empty child environment, scratch permissions, timeouts, cancellation, disconnect, and process cleanup. |
| npm audits, static CI checks and privacy screening | Four npm audits returned zero known advisories. The Action pins matched their release tags, and both workflows passed static lint. Gitleaks reported no credential matches. All 23 baseline commits exposed a machine-derived Git identity. No identity value was copied into this record. |
| `git archive --format=tar 8d5f3e5`, offline lockfile installs and local workflow command bodies | 128 core, nine Chromium and 12 MCP tests passed, with no failures or skips. All three strict TypeScript checks passed. The build matched the working production assets. All 17 fixture analyses, nine canonical reports, seven original witnesses, six new standalone and embedded witness replays, and CI gate cases passed. The MCP demo matched byte for byte. |
| Paired `scripts/benchmark.ts` and end-to-end CLI measurements against the baseline | All four report hashes matched. For 1,023 states, in-process p50/p95 were 2.992/3.893 ms versus 2.896/3.754 ms at baseline. The median end-to-end CLI run was 64.490 ms versus 64.997 ms. The benchmark is scoped to this environment and workload. |

[Release readiness, severity and ownership checklist](release-readiness.md) · [Benchmark evidence](evidence/release/benchmark-comparison.json) · [Desktop Chromium capture](evidence/release/desktop-overview.png) · [Mobile Chromium capture](evidence/release/mobile-counterexample.png)

Hosted CI, other browser engines, and named-host MCP interoperability remain separate verification items. The repository has no remote. The competition categories in the release review are internal, and official lifecycle labels and model settings require owner confirmation.

## Product enhancement phase 1 — browser engine parity

The objective was to execute the verified v1 analyzer in a real browser Worker and compare its canonical output with fresh CLI processes. The selected Codex model identifier and reasoning effort require owner confirmation. Codex used workspace inspection and editing, shell and TypeScript tools, local Git, Chromium automation through the installed Playwright package, and a temporary clean archive. Web platform documentation was checked for [Web Crypto SHA-256](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/digest) and [Worker termination](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate).

The baseline was clean at `b090284` with 25 commits. The 128 core tests, nine Chromium tests, 12 MCP tests, all strict type checks, the canonical CLI comparisons and existing witness replays passed. Chromium could launch with authorized local shell access after macOS denied its bootstrap in the default sandbox.

- `0f898ba` moved search summarization, witness layout, report assembly, and canonical output limits to shared modules. The original validator, interpreter and BFS are used by both runtimes. The synchronous CLI uses Node SHA-256 and retains Node semantic replay. The browser hashes the same ordered UTF-8 material with native Web Crypto.
- `81ec262` added the disposable analysis Worker, revision-bound controller, standalone production harness and Chromium suite. A run snapshots the input and settings. Cancel and timeout terminate the Worker and yield operational states. Stale completions are ignored. Authored search cutoffs still yield completed reports with incomplete coverage. The eight-second watchdog covers startup through artifact delivery. The existing production content security policy also applies to the harness.
- The harness is available at `analysis-spike.html` under the existing dashboard preview base. Run `npm --prefix dashboard run build` and `npm --prefix dashboard run preview`, then open `http://127.0.0.1:4173/analysis-spike.html`. Choose a local v1 contract file or leave the input empty for the bundled unsafe voucher. The completed report is available as a local download.

| Command or verification | Observed result |
| --- | --- |
| `node --test` and `node --test test/differential.test.ts` | 130 core tests passed, including all 128 baseline cases and two shared output-budget tests. All nine differential tests passed. The independently paired 553 prefixes across 37 policy and horizon combinations, fixture pairings, and merge checks still agree. |
| `npm run typecheck`, `npm --prefix dashboard run typecheck`, `npm --prefix mcp run typecheck` | All three strict checks passed. |
| `npm --prefix dashboard run build` and `BROWSER_ANALYSIS_EVIDENCE=FILE npm --prefix dashboard run test:browser` | The production build passed. All 19 Chromium tests passed, nine existing viewer checks and ten analysis tests. All 23 cases matched fresh CLI report bytes, including trailing newline. The working build and clean archive produced the same parity matrix and SHA-256 values. All ten authored fixtures also matched fresh output and exits from the original `b090284` CLI. |
| Browser-generated proof replay using `node src/cli.ts replay CONTRACT ARTIFACT --json` | Ten browser witnesses matched fresh CLI witness bytes. All ten replayed as standalone files and as embedded report entries, including the zero-transition initial violation. |
| `npm --prefix mcp test` | All 12 local protocol tests passed. |
| `node scripts/verify-ci.ts NEW_DIR` and the composite action shell with completion required | Seven legacy and ten declarative analyses, nine canonical example reports, seven original replays, six new CLI witnesses in both forms, 11 gate cases and the 1,023-state workload passed. The three repaired release gate scenarios also returned exit zero under the composite action shell. |
| `git archive --format=tar 81ec262` and `npm --prefix dashboard ci --offline --ignore-scripts --no-audit --no-fund` and the equivalent MCP install | The isolated archive reproduced both lockfiles, all 161 tests, all three strict checks, the production build, fixtures, gate scenarios, and replay. `diff -qr` confirmed byte-identical production build trees. All 25 baseline commits are ancestors of the verified commit. |

Chromium rejected malformed JSON, duplicate decoded keys, invalid UTF-8 and Unicode escapes, BOMs, oversized UTF-8 contract bytes, invalid schemas, invalid references, excessive assumption worlds and invalid effective bounds. The shared serializer tests constructed oversized artifacts at the output boundary and confirmed that even a bounded-pass verdict could not yield an oversized portable report. Browser lifecycle tests exercised constructor failure, a failing Worker script, a real insecure origin, real Worker cancellation at exploration, the eight-second watchdog, immutable submissions and late delivery after a newer run. The deadline and late-delivery tests held actual messages at the page boundary. The production harness also analyzed and downloaded offline with no HTTP requests after load. The test found empty browser storage and no cookies.

The clean export used Chromium 151 on macOS arm64 on an Apple M5. After three warmups, each workload ran 20 timed trials with a new Worker per trial. Timings are absent from the canonical report.

| Workload | Explored states | End-to-end p50 | End-to-end p95 |
| --- | ---: | ---: | ---: |
| Unsafe voucher | 7 | 3.5 ms | 4.0 ms |
| Unsafe warehouse | 15 | 3.8 ms | 6.2 ms |
| Repaired artifact publication | 9 | 3.3 ms | 3.6 ms |
| Binary branching benchmark | 1,023 | 6.5 ms | 6.8 ms |
| State ceiling workload | 10,000 | 37.6 ms | 38.6 ms |

Median worker startup was 1.8–2.2 ms. Median hashing and final assembly including serialization each took 0.1–0.2 ms. All ten cancellation trials called Worker termination and resolved with no report. Elapsed time from receipt of the exploration notice to a canceled result was at most 0.1 ms at the browser timer's resolution. This samples the controller's response to cancellation. The page lacks a reliable per-Worker memory API in this environment, so peak heap and OS teardown were unmeasured. The [parity matrix and measurements](evidence/browser-analysis-parity.json) preserve the exact report hashes, effective bounds, witness presence, and phase timings.

**NARROW for the next phase.** Desktop Chromium supports the current limits for the sampled contracts. Lower-memory phones, other browsers, background suspension and peak heap on wider legal searches remain unmeasured. Keep provider guarantees labeled as authored assumptions. Require mobile and cross-browser resource checks before offering broad browser support. The existing dashboard remains the portable report viewer, with the spike available as a separate route. Hosted CI remains pending. The local commits continue to use the existing machine-derived Git identity, so the publication review still applies.

## Product enhancement phase 2 — interactive playground

The objective was to deliver the desktop-first local product and verify its complete workflow from home through analysis, comparison, export, and CLI replay. The selected model identifier and reasoning effort require owner confirmation. Codex used workspace inspection and editing, shell commands, TypeScript checking, local Git, Playwright Chromium automation, axe-core, and visual review of actual browser screenshots.

The baseline at `471e90a` was clean with 28 commits. It passed 130 core, 19 Chromium and 12 MCP tests and the strict checks before edits. Product commit `8ea1594` adds the home and workspace navigation, raw editor, scoped voucher controls, report provenance, exact artifact export, pinned comparison, route graph updates, and step-specific counterexample status. The shared Worker, validator, interpreter, explorer, report and witness code, production content security policy, and dependency lockfiles are unchanged.

The draft keeps its original input text. The analyzed contract and canonical report and witness are snapshotted when a run completes. A revision and pending-run guard reject stale delivery after editing, cancellation or navigation. A saved result receives a stale notice when its analyzed text or settings differ from the current editor. Guided voucher changes format the JSON and preserve other contract values. The controls disable when the voucher retry target is inapplicable. Imported reports maintain separate provenance.

The graph keeps bounded retry loops outside the DAG layout and colors recorded edges by observation and destination. Exact witness transitions remain available through keyboard-accessible controls. The timeline distinguishes a path finding from the selected prefix and uses the witness's recorded violation history, including step zero. The browser comparison shows changed fields from the two analyzed submissions, including the declared provider assumption that determines whether a same-key retry can prevent duplicates.

Initial Chromium checks found implicit control labels that made the guidance selects hard to target precisely. The controls now use explicit label associations. Axe flagged example action names that omitted their visible wording. The accessible names now include that wording. The timeline status exposes an independently addressable value within the selected-step band. The corresponding tests passed after correction.

| Command or verification | Observed result |
| --- | --- |
| `node --test` and `node --test test/differential.test.ts` | All 130 core tests passed. The nine differential tests still passed, including 553 paired prefixes across 37 policy and horizon combinations. |
| `npm run typecheck`, `npm --prefix dashboard run typecheck`, and `npm --prefix mcp run typecheck` | All three strict checks passed. |
| `npm --prefix dashboard run build` and `npm --prefix dashboard run test:browser` | The production build passed. All 27 Chromium tests passed, covering the previous 19 viewer and Worker cases and eight product cases. The suite exercised the real journey through each example workflow and the actual browser watchdog. |
| `PLAYGROUND_SCREENSHOTS=DIR PLAYGROUND_EVIDENCE=FILE BROWSER_ANALYSIS_EVIDENCE=FILE2 npm --prefix dashboard run test:browser` | Captured ten screenshots and the measured product output. The 23 original Worker cases repeated their Phase 1 canonical report hashes and ten witness replays. Eight actual playground exports matched fresh CLI report bytes. Six witnesses matched standalone CLI bytes and replayed both standalone and within their reports. |
| `npm --prefix mcp test` | All 12 stdio protocol tests passed. |
| `node scripts/verify-ci.ts NEW_DIR` and the local composite action shell with completion required | Seven legacy and ten declarative fixture analyses, nine canonical examples, seven existing witness replays, six newly generated witnesses in both formats, and 11 CI gate cases passed. The three repaired release gate scenarios returned exit zero. |
| `git archive --format=tar 8ea1594`, offline `npm ci` for both lockfiles with scripts disabled, and `diff -qr` on the build trees | The isolated export reproduced the production build byte for byte. All 169 tests, three strict checks, fixtures, gate scenarios, and replay checks passed. All 28 baseline commits remain ancestors. |

The product suite exercised invalid JSON, duplicate decoded keys, oversized UTF-8 input, insecure HTTP, untrusted labels, cancellation on navigation, revision changes, and the eight-second watchdog. The cancellation tests held actual Worker replies at the page boundary to verify late delivery. Offline analysis made zero HTTP requests after application load. The test found empty local storage, session storage, IndexedDB and cookies. The Worker simulates declared outcomes and dispatches no modeled tools.

Keyboard checks covered entry into content and the editor, plus the existing report navigation and dialog flow. Sampled axe WCAG 2/2.1 A and AA scans reported zero violations. The test viewport at 390 × 844 contained page width and kept the graph scroll inside its panel. These are Chromium viewport checks.

The clean export used Chromium 151 on macOS arm64 on an Apple M5. The product measurement spans the actual Analyze click to the browser result appearing in the DOM. It uses three warmups and ten timed submissions per workload.

| Workload | Median | p95 |
| --- | ---: | ---: |
| Unsafe voucher | 20.2 ms | 21.1 ms |
| Unsafe warehouse | 19.9 ms | 22.4 ms |
| Repaired artifact publication | 19.2 ms | 19.6 ms |
| 1,023-state branching benchmark | 22.8 ms | 23.7 ms |

The [parity matrix and measurements](evidence/playground/results.json) record observed verdicts, effective bounds, artifact SHA-256 values, replay availability, and timing samples summarized by percentile. Browser responsiveness and memory behavior on physical phones, Safari and Firefox remain unverified.

### Product screenshots

| View | Capture |
| --- | --- |
| Home and editor | [Home](evidence/playground/home.png) · [Playground](evidence/playground/playground.png) |
| Actual browser analysis | [Unsafe](evidence/playground/result-unsafe.png) · [Repaired](evidence/playground/result-repaired.png) · [Conditional risk](evidence/playground/result-conditional.png) |
| Inspection and comparison | [Final violation](evidence/playground/counterexample.png) · [Workflow graph](evidence/playground/workflow.png) · [Before and after](evidence/playground/comparison.png) |
| Reference and responsiveness | [Integrations](evidence/playground/integrations.png) · [Emulated mobile editor](evidence/playground/mobile.png) |

The screenshots contain only the synthetic project UI. PNG inspection found no text or EXIF metadata chunks.

**NARROW for release preparation.** Prepare the desktop-first local package and demonstration. Broad browser support still needs physical-device, Safari, Firefox and resource-pressure verification. Public naming, licensing, identity handling, hosted CI, and publication approval remain covered by the [release checklist](release-readiness.md). The product commit uses the existing local Git identity.

## Trivunel branding and public release preparation

The owner rejected Faultoryx after the naming review identified Faultory’s active simulated IT incident labs. The replacement screening evaluated 28 names. Trivunel ranked first after exact and close-spelling product searches, zero GitHub repository results, public GitHub organization and npm 404 responses, 404 responses from the three domain registries, and a Vercel deployment-not-found response. IP Australia returned no result for Trivunel or the queried close spellings. The owner accepted the research for the competition entry and approved Trivunel. Worldwide trademark status, registrar purchase eligibility and Vercel alias claimability remain unverified. [Faultory incident labs](https://faultory.app/) · [GitHub search](https://api.github.com/search/repositories?q=trivunel+in%3Aname) · [npm](https://registry.npmjs.org/trivunel) · [Verisign RDAP](https://rdap.verisign.com/com/v1/domain/trivunel.com) · [.ai RDAP](https://rdap.identitydigital.services/rdap/domain/trivunel.ai) · [.dev RDAP](https://pubapi.registry.google/rdap/domain/trivunel.dev) · [IP Australia](https://search.ipaustralia.gov.au/trademarks/search/quick/result?q=trivunel)

Codex used local workspace editing, Git, shell commands, strict TypeScript checks, Chromium and Playwright screenshots, Gitleaks, programmatic history and PNG metadata checks, and source verification for licensing and hosting terms. Model and reasoning effort require owner confirmation.

Commit `668c6dc` applies Trivunel to the dashboard shell, home page, titles, custom SVG mark and favicon, CLI help and version, MCP server identity, package names, CI and integration guides. It adds the source-root `trivunel` launcher and preserves the direct TypeScript entry point. A temporary installed package smoke test showed that Node 24 declines type stripping under node_modules. The shipped source launcher passed from outside the checkout and emitted the same report as direct Node invocation. Schema annotations, formats, fixtures, historical evidence and all 30 baseline commits were preserved.

### Release regression

| Command or check | Observed result |
| --- | --- |
| Baseline at `5b19f24` | Clean working tree and 30 commits. The 130 core, 27 Chromium and 12 MCP tests, three strict TypeScript checks, production build, fixture analyses, canonical examples, witness replays and eleven gate cases passed. |
| `git archive --format=tar 668c6dc`, offline lockfile installs and `npm --prefix dashboard run build` | Clean production output matched the working build byte for byte. The executable launcher returned `Trivunel 0.4.0`. |
| `node --test`, `npm --prefix dashboard run test:browser`, and `npm --prefix mcp test` | All 169 tests passed again from the clean archive with no failures or skips. The normal Chromium suite verified the branded title, loaded SVG mark and favicon. |
| `npm run typecheck`, `npm --prefix dashboard run typecheck`, and `npm --prefix mcp run typecheck` | All three strict checks passed. |
| `node --test test/differential.test.ts` and `node scripts/verify-ci.ts NEW_DIRECTORY` | Nine differential tests, 17 workflow analyses, nine checked-in report comparisons, seven existing replays, six fresh witnesses replayed in both forms, 11 CI gate cases, and the 1,023-state benchmark passed. The three repaired release scenarios also passed through the composite action’s actual shell body. |
| Browser parity and `node mcp/demo.ts` | All 23 original Worker and eight playground report hashes matched their prior evidence and fresh CLI output. Ten Worker and six playground witnesses replayed in both forms. MCP demo output differed only in the advertised server name. |
| `PLAYGROUND_SCREENSHOTS=DIR PLAYGROUND_EVIDENCE=FILE BROWSER_ANALYSIS_EVIDENCE=FILE2 npm --prefix dashboard run test:browser` | Captured the branded [home](evidence/trivunel/home.png), [playground](evidence/trivunel/playground.png), and [unsafe analysis result](evidence/trivunel/result-unsafe.png) from the clean archive. Historical screenshots remain intact. |

### License, privacy, and release status

The [license proposal](license-proposal/README.md) includes an unmodified Apache 2.0 text and draft NOTICE. The lockfile inventory found MIT runtime code in the browser and Apache 2.0 and MIT runtime declarations for MCP. The SDK license also carries transition terms for legacy MIT contributions and a CC BY 4.0 statement for documentation contributions. The test and build dependency review identified MPL 2.0 among the development tools. The static output retains the MIT runtime notice file. The organizer’s public page did not specify licensing terms. License adoption, ownership and permitted attribution remain with the owner.

`gitleaks git --log-opts=--all --redact=100` and `gitleaks dir --redact=100` found zero leaks. A separate review enumerated all reachable revisions and unique Git blobs, scanned tracked and historical text and commit messages for private paths, email addresses, key markers, confidential labels and phone-like identifiers, and checked PNG text and EXIF chunks. It found no sensitive content matches. A visual review of the screenshots found synthetic app content. Benchmark files record CPU class, OS and architecture as performance context. Every baseline commit used the existing machine-derived author and committer address. The new local commits continue that identity, pending the owner’s approval. Two local tool refs were observed and are excluded by the planned publication branch allowlist.

The [publication plan](public-release.md) specifies a separate copy, exact owner-approved Git identity, preservation of messages and dates, commit mapping and verification before publication. Vercel Hobby is the preferred candidate subject to its terms and account settings, with Cloudflare Pages and GitHub Pages reviewed as alternatives. Hosted CI, deployed HTTPS and CSP, physical mobile and other browser engines, named MCP host verification and competition submission rules remain open. Local preparation is complete. Public publication remains pending owner approval.

## Premium dashboard design and visual verification

The objective was to make the local Trivunel demo easier to understand and operate while preserving its existing analysis behavior. The clean baseline at `1e14584` contained 32 commits. Codex used workspace inspection and editing, shell and Git, public-source design and font research, and Playwright-driven Chromium interaction, screenshot capture, and accessibility checks. Model and reasoning effort require owner confirmation.

The baseline walkthrough found a home hero dominated by explanation, a primary finding below the report metrics and trace, comparison values far apart, and mobile navigation that took up substantial vertical space. The visual references informed a quieter shell, legible technical typography, action placement and incident context. [Linear interface redesign](https://linear.app/now/how-we-redesigned-the-linear-ui) · [Vercel Geist typography](https://vercel.com/geist/typography) · [Raycast action panel](https://manual.raycast.com/action-panel) · [Sentry issue breadcrumbs](https://sentry.io/changelog/improved-breadcrumbs-on-issues/)

Commit `8644fa0` introduces neutral charcoal surfaces, restrained violet accents, Geist Sans and Mono, tabular values and reduced-motion styling. The home page previews the committed voucher witness and links to it. The playground makes the editable contract and draft state visible in a denser workspace. Report overview leads with the primary finding and its path. The graph and timeline retain their real modeled transitions, with a clearer route legend and selected-step state. Comparison aligns the two runs by field and identifies changes to findings and declared guarantees. Documentation and Integrations have shared section navigation and copyable commands and configuration.

Chromium screenshots from the first implementation pass prompted a neutral hero surface, more room for desktop navigation labels, a shorter mobile navigation, a quieter import action and a direct witness link. A browser regression also exposed duplicate rendering of imported finding text. The overview summary now shows trace metrics, with the full explanation available in Findings. The [before-and-after gallery](evidence/design-review/README.md) records 15 captures per build. The baseline and final browser walkthroughs each checked 11 views at 1,440, 1,280, 1,024, 768, 390 and 360 CSS pixels. Both found zero measured page-width overflows and clipped controls.

### Verification

| Command or check | Observed result |
| --- | --- |
| `git archive --format=tar 8644fa0`, dashboard and MCP `npm ci --offline --ignore-scripts --no-audit --no-fund`, and `npm --prefix dashboard run build` | The clean production dashboard matched the working build byte for byte. |
| `node --test`, `npm --prefix dashboard run test:browser`, and `npm --prefix mcp test` | 130 core, 28 Chromium and 12 MCP tests passed. All 169 existing tests and the new visual-system browser test passed with zero failures or skips. |
| `npm run typecheck`, `npm --prefix dashboard run typecheck`, and `npm --prefix mcp run typecheck` | All three strict checks passed. |
| `node --test test/differential.test.ts` | Nine differential tests passed, including 553 paired prefixes. |
| `node scripts/verify-ci.ts NEW_DIRECTORY` | 17 workflow analyses, nine canonical example comparisons, seven checked-in replays, six fresh witnesses, 11 reliability gate cases and the 1,023-state benchmark passed. |
| `BROWSER_ANALYSIS_EVIDENCE=FILE PLAYGROUND_EVIDENCE=FILE2 npm --prefix dashboard run test:browser` | The 23 Worker and eight playground parity entries matched fresh CLI bytes and prior matrices. Ten Worker and six playground witnesses replayed in standalone and embedded forms. |
| Chromium keyboard navigation, desktop and mobile axe audits, offline analysis and report import, production CSP, reduced motion and copy controls | All covered checks passed. Both bundled fonts loaded locally. The production policy allows same-origin fonts and continues to block outbound connections. |
| `git diff --exit-code 1e14584 -- src mcp fixtures docs/examples` | Core and MCP source, fixtures and canonical reports matched the baseline. |

### Production build size

Counts sum files in the Vite output. Gzip sizes use Node's gzip on each file independently. The totals include the separate test harness entry and static assets and therefore describe the distribution, rather than a first-route network measurement.

| Asset | Before raw | After raw | Before gzip | After gzip |
| --- | ---: | ---: | ---: | ---: |
| JavaScript | 396,956 B | 403,232 B | 106,700 B | 108,227 B |
| CSS | 26,184 B | 31,057 B | 6,522 B | 7,455 B |
| WOFF2 fonts | 0 B | 140,960 B | 0 B | 141,046 B |
| Other assets and notices | 5,250 B | 9,886 B | 2,270 B | 4,363 B |
| Total | 428,390 B | 585,135 B | 115,492 B | 261,091 B |

The main payload change is the two local WOFF2 fonts. They can add roughly 138 KiB to a cold visit when both are requested. JavaScript and CSS together grew by 2,460 gzip bytes. The Worker build artifact stayed byte-identical. No npm dependency or lockfile changed. The font files are unmodified from Geist 1.10.0, with the full SIL Open Font License 1.1 and attribution included in the static build. The project license proposal remains pending owner approval. [Geist font source](https://github.com/vercel/geist-font) · [Geist 1.10.0 release artifact](https://registry.npmjs.org/geist/-/geist-1.10.0.tgz)

Chromium used emulated viewport widths. Safari, Firefox, physical devices, assistive-technology use and hosted verification remain outside this pass. The working-tree design and before-and-after evidence are ready for owner review under the existing publication checklist.

## Final charcoal visual direction

The owner found the first design pass too close to a generic purple dashboard. The new objective was to give each screen a layout suited to its job and use violet only where it has a functional role. Codex used public-source design research, workspace editing, local Git and shell tools, and Playwright-driven Chromium walkthroughs, computed-style assertions, accessibility audits, and screenshot capture. Model and reasoning effort require owner confirmation.

Before edits, a production server ran a build exported from clean commit `e475643`. The browser walkthrough confirmed that the HTML, JavaScript and CSS responses matched the exported build on disk. The screenshots showed a boxed home hero, promotional text before the example, repeated grid cards for unrelated content, and tinted states competing with the graph and verdicts. Linear's recent interface refresh informed the lower emphasis on navigation. Vercel's typography guidance informed compact headings, secondary labels and tabular values. Raycast's contextual action panel informed action placement, and Stripe's API reference informed the separation between explanation, copyable examples and deeper reference. [Linear design refresh](https://linear.app/now/behind-the-latest-design-refresh) · [Vercel Geist typography](https://vercel.com/geist/typography) · [Raycast action panel](https://manual.raycast.com/action-panel) · [Stripe API reference](https://docs.stripe.com/api)

Design commit `7975205` removes the frame around the home introduction and leaves one framed area for the actual voucher trace. Example workflows use rows. Primary actions use high-contrast text and fill. The report overview has a ruled summary strip and flatter technical sections. Trace panes share neutral surfaces, with selection, verdict and evidence changes retaining explicit labels. The graph reserves violet for recorded routes and selected nodes. Documentation and Integrations use a reading column, compact section index and copyable code blocks.

A second critique used desktop and mobile screenshots of the first revision. The editor still showed two borders around the working area, the settings competed as stacked cards, and the example navigation used scarce width for fixture icons. The final pass uses an edge-to-edge editor, a ruled settings rail and text-only fixture entries. Shortening the secondary home action kept the example button prominent on small screens. Final screenshots were reviewed in Chromium. The [before-and-after gallery](evidence/visual-direction/README.md) contains 44 images from 11 views at 1,440 and 390 px.

| Token | Baseline computed token | Final rendered value |
| --- | --- | --- |
| Canvas | `#0b0c10` | `rgb(11, 12, 16)` |
| Surface | `#15161d` | `rgb(21, 22, 29)` |
| Accent | `#b6a0fa` | `rgb(167, 139, 250)` on the focus outline |
| Primary text | `#f4f4f5` | `rgb(244, 244, 245)` |
| Muted text | `#a0a6b5` | `rgb(156, 163, 175)` |
| Border | `#30323d` | `rgb(41, 42, 50)` on the top bar |

The [browser observations](evidence/visual-direction/browser-observations.json) record both builds' asset names, computed property values and layout results. Each build was checked across 66 views at 1,440, 1,280, 1,024, 768, 390 and 360 CSS pixels with zero measured page-level overflows or clipped controls. The JSON editor and graph retain contained scrolling.

| Command or check | Observed result |
| --- | --- |
| `node --test`, `npm --prefix dashboard run test:browser`, and `npm --prefix mcp test` | 130 core, 28 Chromium and 12 MCP tests passed with zero failures or skips. The browser tests assert the visible palette and focus color, existing clipboard interaction, keyboard navigation, reduced motion, CSP and offline behavior. The covered desktop and mobile axe scans passed. |
| `npm run typecheck`, `npm --prefix mcp run typecheck`, and dashboard `npm run build` | All three strict TypeScript checks and the production build passed. |
| `git archive 7975205`, then dashboard `npm ci --offline --ignore-scripts --no-audit --no-fund` and `npm run build` | The clean export's production assets matched the rendered build byte for byte. An initial install invoked from the original checkout with `--prefix` used the wrong workspace context. Running from the archive's dashboard directory passed. |
| `node --test test/differential.test.ts` and `node scripts/verify-ci.ts NEW_DIRECTORY` | Nine differential tests passed. The CI verification passed its 17 workflow analyses, nine checked-in reports, seven original replays, six fresh witnesses, 11 gate cases and the 1,023-state benchmark. |
| `BROWSER_ANALYSIS_EVIDENCE=FILE PLAYGROUND_EVIDENCE=FILE2 npm --prefix dashboard run test:browser` | Fresh CLI/browser parity passed for 23 Worker and eight playground report cases. Both matrices matched the previously recorded entries. Ten Worker and six playground witnesses replayed standalone and embedded. |
| Baseline artifact and scope comparison | The analyzer build artifact is byte-identical. Core, MCP, fixture, canonical example, CSP configuration, font and lockfile sources match the baseline. JavaScript and CSS together decreased from 115,682 to 115,267 gzip bytes when compressed per file. |

The visual review ran in Chromium at emulated viewport sizes. It leaves Safari, Firefox, physical-device, assistive-technology and hosted verification open. The PNGs depict synthetic product data and have no text or EXIF chunks. The changes are local pending owner visual approval.

## Product storytelling and motion design

The owner asked for a more expressive product experience after the charcoal refinement. The baseline was a local production build of `718292f`. Chromium checked that the served HTML, stylesheet and application script matched the production build, then followed the same analysis and report journeys used in the final pass. The baseline's voucher insight appeared as a static table and its product story relied heavily on text. The design references informed putting working product output in the hero, keeping secondary actions quiet, and pairing short explanations with developer examples. [Resend](https://resend.com/) · [Linear design refresh](https://linear.app/now/behind-the-latest-design-refresh) · [Raycast action panel](https://manual.raycast.com/action-panel) · [Stripe API reference](https://docs.stripe.com/api) · [Vercel typography](https://vercel.com/geist/typography)

Commit `7e5a30d` gives the home page a real voucher branching preview, selectively lit stage, and editorial showcase of the shortest witness, analyzed guarantee variants, and copyable CLI commands. The branch for acknowledged writes describes the declared route and reachable completion. The timeout branch reads the bundled witness and demonstrates a second issuance. The repaired result and unknown worlds remain qualified by the declared provider guarantees. The Playground and report get subtle depth and active-state feedback, with the existing six tokens, local Geist fonts and semantic verdict colors.

The graph and counterexample can play the existing witness from the initial state in its exact recorded order. The 850 ms cadence is for reading a completed trace. CSS/SVG adds a single finite highlight to each selected edge and stops when the animation ends. Leaving the view, pausing or manually selecting a step stops playback. On narrow screens, playback follows the active node inside the scrollable graph. Reduced motion disables nonessential animation and smooth scrolling while preserving user-initiated step playback. Analysis retains its real busy and cancellation states.

The first rendered critique found an awkward four-line headline and two branches that looked too similar at rest. A shorter headline, distinct route colors and a label for the example verdict improved the stage. The second rendered critique found that the mobile graph controls crowded the title and that playback could highlight a node off-screen. The final render gives the controls their own row and keeps the current node visible during playback. The broader regression run caught a temporary contrast loss during an opacity entrance and a duplicate React key in the report. Transform-only entrances and separate keys resolved both. Codex used public design research, workspace editing, local Git and shell tools, Playwright-driven Chromium, axe, screenshots, screen recording and browser timing instrumentation. Model and reasoning effort require owner confirmation.

The [desktop and mobile gallery](evidence/motion-design/README.md) contains 44 before-and-after screenshots, plus stills of the acknowledged branch and final graph transition. The [motion recording](evidence/motion-design/preview-and-playback.webm) shows actual branch switching and playback in Chromium. The [frame timing sample](evidence/motion-design/timings.json) recorded 47 intervals during branch switching and 163 during graph playback. Both had a p50 of 16.7 ms and a p95 of 16.8 ms. Maximum intervals were 16.9 ms and 17.5 ms, respectively, with zero intervals above 25 ms and zero observed long tasks. These are headless Chromium samples recorded during video capture at 1,440 × 900 CSS px. They do not measure GPU load or physical-device performance.

| Verification | Observed result |
| --- | --- |
| `node --test`, `npm --prefix dashboard run test:browser`, `npm --prefix mcp test` | 130 core, 29 Chromium, and 12 MCP tests passed. The new browser test covers branch selection, witness ordering, pause, navigation cleanup, mobile graph tracking and reduced motion. Existing desktop and mobile axe, keyboard, offline and CSP checks passed. |
| `npm run typecheck`, `npm --prefix mcp run typecheck`, dashboard `npm run build` | All three strict TypeScript checks and the production build passed. |
| `git archive 7e5a30d`, dashboard `npm ci --offline --ignore-scripts --no-audit --no-fund`, dashboard `npm run build` | The clean archive produced byte-identical static output. The analyzer artifact also matched the baseline byte for byte. |
| `node --test test/differential.test.ts` and `node scripts/verify-ci.ts NEW_DIRECTORY` | Nine differential tests, 17 workflow analyses, nine canonical reports, seven existing replays, six fresh witnesses, 11 CI gate cases, and the 1,023-state benchmark passed. |
| `BROWSER_ANALYSIS_EVIDENCE=FILE PLAYGROUND_EVIDENCE=FILE2 npm --prefix dashboard run test:browser` | 23 Worker and eight playground cases matched CLI output and the saved parity matrices. Ten Worker and six playground witnesses replayed standalone and embedded. |
| Chromium walkthrough at six requested widths | 66 checks per build with zero measured page overflows and clipped controls. The graphs and editor retain contained scrolling. |

The baseline JavaScript and CSS totaled 434,145 raw bytes and 115,267 per-file gzip bytes. They now total 443,421 raw bytes and 118,031 gzip bytes. The addition is 9,276 raw bytes and 2,764 gzip bytes. The fonts, dependencies, CSP configuration, fixtures, canonical reports and engine sources match the baseline. Physical-device behavior, Safari, Firefox, assistive technology and hosted verification remain open. Publication and license adoption remain pending owner approval.

## Final judge experience

The independent browser review scored the pre-polish dashboard 77/100 and recommended minor polish. Its five priorities were a direct demo path, result-first report hierarchy, mobile usability, clearer branch labeling, and predictable history. Commit `47d8594` addresses those priorities within the approved charcoal and violet palette, Geist typography, and motion system. Codex used workspace inspection and editing, Git, shell verification, Playwright-driven Chromium, axe, computed layout checks, screenshots, and a screen recording. Model and reasoning effort require owner confirmation.

| Review finding | Resolution and observed evidence |
| --- | --- |
| Three competing ways into the example | **Run voucher demo** starts a real Worker run using the unsafe contract. The visitor opens and plays the witness, pins the unsafe baseline, changes only declared deduplication from Absent to Guaranteed, and reruns. The first report explored seven states and found the duplicate. The rerun explored six states and returned Bounded pass. The dedicated in-memory demo leaves the regular Playground draft untouched. |
| Internal metadata and actions preceded the result | Report Overview leads with the finding and a primary witness action. For the voucher witness, the headline describes the observed duplicate retry. Bounded passes lead into declared guarantees, bounds and limitations. Compare puts the changed provider assumption and verdicts ahead of unchanged details. The technical sections and three export actions remain available. |
| Mobile navigation consumed space, and guided controls sat below the JSON | Compact navigation keeps the visible labels in their accessible names. The guided controls precede the editor on narrow viewports. The keyboard-operable graph fit toggle retains node selection and restores panning at native size. |
| Acknowledged branch label crossed the card boundary | The shorter label fits inside the node. The explanation distinguishes this reachable branch from the verdict across modeled outcomes. Chromium measured all six hero text labels within their nodes at each reviewed width and confirmed 19 edge labels fit within the three example SVGs. Long graph node labels can still use ellipses with full text in the node tooltip and detail view. |
| A documentation hash remained after leaving, and Back did not return to the visible page | Major views and report tabs have browser history entries. Leaving a reference view clears its hash. Back and Forward restore anchors, views and exact earlier in-memory reports. Drafts and runs stay in the current page session. Reloading or closing the page ends that session. |

### Fresh Chromium walkthrough

| Milestone | Interactions | Uninterrupted run | Recorded run with reading pauses |
| --- | ---: | ---: | ---: |
| Live violation displayed | 1 | 0.451 s | 6.113 s |
| Witness inspector opened | 2 | 0.489 s | 14.721 s |
| Playback reached duplicate issuance | 3 | 3.320 s | 24.046 s |
| Bounded pass and comparison displayed | 6 | 3.410 s | 45.203 s |

Timing started after the home page was visible. Interactions include the six button activations or select changes that advance the demo. The recorded run includes 42 seconds of planned reading time before the comparison and a final viewing hold. The uninterrupted run includes natural browser scheduling and the existing witness playback cadence. These are two scripted walkthroughs in Chromium using the live application. Device and visitor timings may vary.

[Before-and-after captures and walkthrough evidence](evidence/judge-experience/README.md) · [Recorded voucher demo](evidence/judge-experience/voucher-judge-demo.webm) · [Raw timing and viewport data](evidence/judge-experience/walkthrough.json)

### Verification

| Check | Observed result |
| --- | --- |
| `node --test`, `npm --prefix dashboard run test:browser`, and `npm --prefix mcp test` | **174 passed**, with zero failures or skips. This includes all 171 existing tests and three new browser cases for the guided workflow, session history, and graph fit. |
| `npm run typecheck`, `npm --prefix mcp run typecheck`, and `npm --prefix dashboard run build` | All three strict TypeScript checks and the production build passed. |
| `git archive 47d8594`, dashboard `npm ci --offline --ignore-scripts --no-audit --no-fund`, and dashboard `npm run build` | Clean production assets matched the captured build byte for byte. The analyzer artifact matched the previous release-preparation build. Its SHA-256 is `60d26a0d9bcb36a2cea4b688522cd4d49d52dc2e8c19f4b127adace7edca9b0d`. |
| `node --test test/differential.test.ts` and `node scripts/verify-ci.ts NEW_DIRECTORY` | Nine differential tests, 17 analysis runs, nine canonical report comparisons, seven existing replays, six fresh witnesses, 11 CI gate cases, and the 1,023-state benchmark passed. |
| `BROWSER_ANALYSIS_EVIDENCE=FILE PLAYGROUND_EVIDENCE=FILE2 npm --prefix dashboard run test:browser` | All 23 Worker and eight playground cases matched fresh CLI output and their previous parity matrices. Ten Worker and six playground witnesses replayed in both standalone and embedded forms. |
| Browser layout and interaction checks | 60 views at 360, 390, 768, 1024, and 1440 px. No measured page-level horizontal overflow or clipped button text. Desktop and mobile axe scans, reduced motion, keyboard interaction, offline analysis and report import, and production CSP passed in Chromium. |

The initial browser run caught two problems with the polish. Some shortened navigation labels did not match their accessible names, and the new finding hierarchy displaced the imported contract heading. The final labels include the visible text in the accessible name, and the contract heading remains available as secondary context. Browser checks used Chromium and emulated mobile viewports. Physical devices, Safari, Firefox, assistive technology, and hosted release checks remain open. Publication, deployment, and license adoption remain pending owner approval.

## Independent adversarial audit and remediation — 19 December 2026

The independent read-only audit at `6f8713ca5c69d07637781804d1eb110b7238d550` (40 commits) returned **HOLD**. It found one high-severity gate defect, three medium-severity evidence or comparison defects, and one low-severity imported annotation defect. The audit's direct declarative checker agreed with its independent path oracle across the tested contracts. Its HOLD decision is preserved as historical evidence and has not been superseded by an independent review of the remediation.

### Session and provenance

| Setting | Recorded value |
| --- | --- |
| Objective | Reproduce and remediate the five confirmed findings, preserve the audit privately, and re-verify the local release candidate offline. |
| Independent audit model and effort | Owner reports GPT-6.3 Astra with Extra High reasoning. The original audit recorded that its exact serving model and effort were not observable. |
| Remediation model | `gpt-6.2-sol`, identified by the runtime instructions for this turn. Selected reasoning effort and token usage were not exposed and require manual confirmation. |
| Session and thread | Both `01a28f4e-6e47-70f1-8ada-30014214d133`, read from the Codex environment. A distinct turn identifier was not exposed. |
| Timestamps | First remediation command on 19 December 2026 at 17:48:02 UTC. Baseline failures recorded before implementation. Clean archive verification and evidence capture completed through 17:55:37 UTC. |
| Environment | Local macOS arm64, Node 24.22.0, npm 11.19.1, TypeScript 5.9.3, Python 3.9.6 and Chromium 151.0.7922.34. |
| Capabilities | Filesystem and Git inspection, local commits, checksum verification, shell, Python and Node harnesses, TypeScript checks, offline locked installs, production Chromium through Playwright, SDK stdio subprocess checks, screenshots and redacted Git history scanning. |

The original report and ZIP were copied byte for byte into the private sibling directory `../Trivunel-Private-Audit-2026-12-19/`, outside the publication checkout. The original ZIP passed its integrity test and all **519** files listed in `SHA256SUMS` verified. The audit's frozen expectations were also re-generated in a separate disposable extraction.

| Private artifact | SHA-256 |
| --- | --- |
| `Trivunel-audit.md` | `e5eaff41a06c4fc969a5467c94e4d19746e82eadf6e22d867557a82882a98238` |
| `Trivunel-evidence.zip` | `82cd0c8de51b45f143a2dc3f36772844a592361c55e1708dd60048766bd0f4e2` |
| `Trivunel-remediation-evidence.zip` | `bf404a1c76f4a49731ff548c1f9a98658452ffb934d9cbf25e3033c6f900f5d1` |

The remediation ZIP contains 108 verified files plus its checksum manifest, including baseline failure logs, fresh test and parity results, the original audit harness output, cutoff report round trips, the adjusted browser harness with rejection assertions, before-and-after report mutation results, actual action-shell logs, the comparison screenshot and build hashes. The independent audit's report, original harness and oracle remain in the original ZIP. Both evidence archives were excluded from the publication checkout.

### Findings, independent expectations and observed remediation

Four core regressions in `test/audit-remediation.test.ts` and two production-browser regressions in `dashboard/tests/dashboard.browser.mjs` and `dashboard/tests/playground.browser.mjs` were written from the audit's frozen expectations. On the unmodified production implementation, all six failed as expected. After the fixes all six passed, alongside the existing tests.

| Finding | Baseline reproduction | Remediation and observed result |
| --- | --- | --- |
| **H1 · High** | Filesystem resolution of a symlink followed by `..` reached the unsafe voucher. Direct CLI exit 1, gate and composite action exit 0 on a different hash. A missing component followed by `..` also returned wrapper exit 0. | `scripts/ci-gate.ts` retains the contract argument and terminates options before passing it to the CLI in the inherited working directory. It creates the requested output directory using filesystem traversal before resolving the created directory. Direct CLI, wrapper and actual composite shell all returned 1 and both portable reports bound to `b4a85a082e89bfbd34a75cea2e44beabd83419a413108f3f82f9839a2295d036`. The missing path returned 2 without a report. Aliased output and dash-prefixed path controls passed. |
| **M1 · Medium** | Reader accepted a complete pass at depth zero, impossible terminal totals, an empty terminal inventory, a missing violated-terminal count, and a contradictory claimed shortest length. | `src/report-validation.ts` and `src/report-schema.ts` require correct initial-world admission and zero-horizon coverage, disjoint terminal/initial/frontier counts, nonempty consistent terminal declarations, and agreement of the final violated terminal and witness length with reported summaries. All six core mutant variants were rejected. Imported zero-horizon and impossible-total files produced an error offline while genuine bounded and incomplete reports remained usable. |
| **M2 · Medium** | Swapping the two unknown-provider assignments, changing the fault budget, guarantee declaration or declared state bound preserved successful replay (exit 0). | Shared `src/assumptions.ts` gives the interpreter and reader the same bounded, sorted world expansion. The initial snapshot's fault budgets must agree with the report. `src/report.ts` checks declared guarantees, world assignments, search limits and fault budgets against the original contract on replay. Swapped assignments and false budgets now return validation exit 2, replay exit 5. A plausible altered guarantee or declared limit can still satisfy structural consistency but replay against the original contract returns 5. |
| **M3 · Medium** | The compound comparison label for a legal observation named `Retry` collided with the automatic retry entry. Eight-state runs with safe success/review counts changing from 4/2 to 2/4 were displayed as unchanged. | `dashboard/src/RunComparison.tsx` prefixes authored routes with an explicit observation category that cannot collide with the retry, exhaustion, compensation or reconciliation labels. Comparison includes each terminal class and its violation-free and violating state counts. Chromium showed the route `record · Observation · Retry` changing from `done` to `manual` and both count changes. |
| **L1 · Low** | The report validated with a `TIMEOUT_NO_EFFECT` annotation on a `TIMEOUT_APPLIED` transition, although replay rejected it. | `src/witness-format.ts` decodes the transition format and both report assembly and report validation use it. A wrong, missing or inconsistent outcome or dispatch is rejected before import. The mutated report now returns validation exit 2 and replay exit 5. |

The reader checks structural and internal report consistency. Semantic replay checks path feasibility, model binding, rule and context. A fresh analysis is required to establish search coverage, shortestness and other report claims. The analyzer's search ordering, safety and completion semantics, bounds, portable report format and authored examples remain compatible.

### Re-verification at the remediation implementation tip

Implementation commits were `ec7f373d53f5fc66241b0eeaa7acf8d84025dbb0` (gate and report integrity, regression tests and report format documentation) and `65274a71cf3a115b1848d3975273ce4bd9f2f663` (comparison and browser regressions). The latter was the clean archive tip used below.

| Check | Observed result |
| --- | --- |
| Baseline regressions | 4 core and 2 browser cases failed against the audit baseline. The private evidence records their assertions. |
| `node --test`, `npm --prefix mcp test`, `npm --prefix dashboard run test:browser` | **180 passed**, 134 core, 12 MCP, 34 Chromium. Zero failures or skips. This includes all existing 174 tests and six new regressions. |
| Strict checks and build | `npm run typecheck`, `npm --prefix mcp run typecheck` and `npm --prefix dashboard run build` passed. Both dependency trees installed from cached lockfiles with scripts disabled. The clean archive and workspace build were byte-identical. |
| Fixture and CI commands | `node scripts/verify-ci.ts NEW_DIRECTORY` passed seven legacy and ten declarative analyses, nine canonical report comparisons, seven existing replays, six fresh witnesses in both forms, 11 gate cases and the 1,023-state benchmark. Unsafe/replay/repaired quick start gave 1/0/0. Repeat of the actual composite shell gave all repaired exits 0, unsafe 1, conditional 3 and aliased unsafe 1. |
| Existing browser parity | 23 Worker cases and eight Playground cases matched fresh CLI bytes, witness replay and both historical parity matrices. |
| Independent audit harness | Re-generated and matched 359 inputs (358 valid and one expected rejection), 49,678 path prefixes, 40,497 distinct states summed across runs and 182 fresh witnesses in both replay forms. The expected and observed result JSON digests remained exactly those from the audit. |
| Bounded-search sweep | All 5,709 limit checks passed again, with zero passes among 3,111 incomplete searches. The additional round-trip sweep serialized and validated all 5,709 produced reports successfully. |
| Independent boundary and browser checks | Nine added SDK wire analyses matched CLI reports; four invalid inputs produced MCP errors. The updated audit UI harness rejected all six contradictory imports and matched 14 additional offline CLI/Worker cases, with zero page errors and external requests. Browser keyboard, accessibility, stale result and cancellation checks passed in the existing suite. |
| Original report mutation harness | 14 of the 18 original mutations rejected structurally or for inconsistency. The remaining four, altered guarantee, declared bound, snapshot and checksum, fail semantic replay against the original contract, exit 5. Canonical key ordering, signed zero, edited and wrong-contract witness checks all passed. Legacy horizon behavior stayed as documented. |
| Supply chain and local security | Redacted Gitleaks 8.30.1 scan of 42 commits reported zero leaks. All 55 dashboard and 15 MCP nonroot lock entries still have npm registry URLs and SHA-512 integrity values, and direct versions are exact. Production CSP, local import, stdio limits, subprocess cleanup and output failure cases passed. Ruby YAML parsing and static assertions passed for both workflows and the composite action. The workflows and dependency lockfiles were unchanged. |

The executable browser bundle changed because report validation and comparison rendering changed. The shared browser-analysis bundle now has SHA-256 `6407feec95f3803e839fe9796737a0695705e73262bbaefe1980eb1a60f8594a`. No canonical analysis output changed in the 31 existing parity cases or independent path oracle runs. The two observed/expected oracle pairs have matching SHA-256 values `d89bb6f5a965c941f90f616ebce60a3d02d37e506c8073f98ace688189640150` and `afe9bcfd7dc00a1f8f2f648d1324f1da063aad913bd14927f1b1cabfe6c54860`. The current SDK demo matches the checked-in historical artifact after applying the already documented server name change.

### Remaining limitations and decision

The remediation addressed the five confirmed audit findings and passed local re-verification. The original audit's HOLD remains the independent historical decision. Request independent re-verification of the candidate using the same frozen evidence before changing that disposition.

Hosted CI and actual branch protection, provider conformance, other operating systems and browsers, named MCP hosts, physical devices, and independent human review remain unverified. No new registry advisory lookup or upstream action-reference verification was performed because this phase remained offline. Actionlint was unavailable locally. Static YAML and action-shell checks were run instead. The legacy prototype horizon behavior, fixture-directory build exposure and other documented model limits remain outside the five confirmed defect fixes. Publication, deployment, license adoption, identity strategy and public history changes remain for owner review.

## Independent re-verification HOLD and final report integrity remediation — 19–20 December 2026

The independent re-verification of `4626f1366bc5d96183ea800e52ce92fb0bc97544` (43 commits) returned **HOLD**. It closed the original high-severity wrong-contract gate defect and all five exact original reproductions. Its two residual medium-severity findings, RV1 and RV2, concern structural consistency of imported reports. The direct checker, CLI and release gate passed the independent verification. Both independent HOLD decisions, at `6f8713c` and `4626f13`, remain historical evidence. The work below is implementation-side remediation awaiting targeted independent re-verification.

### Session and preserved evidence

| Item | Recorded value |
| --- | --- |
| Objective | Derive necessary v1 report consistency constraints, enforce local witness integrity, and make report verification status explicit while retaining the existing interpreter, bounds, workflow scope and visual design. |
| Model | `gpt-6.2-sol`, identified in the session runtime instructions. Selected reasoning effort and token usage were unavailable and require manual confirmation. |
| Session and thread | Both `01a28f4e-6e47-70f1-8ada-30014214d133`. A distinct turn identifier was unavailable. |
| Timestamps | Began 19 December 2026 at 18:16:46 UTC. Independent regression expectations frozen at 18:19:43 UTC. Resumed following the owner's continuation on 20 December at 12:59:20 UTC. Final verification and evidence assembly on 20 December through 13:12 UTC. |
| Capabilities | Local file and Git inspection, disposable archived checkouts, frozen independent expectations, Node and Python harnesses, TypeScript, lockfile installs from cache, production Chromium and offline import, worker and SDK stdio parity, semantic replay, checksum verification, registry advisory refresh, redacted history scanning, and local commits. |

The complete independent report and evidence ZIP were preserved byte for byte in the existing private sibling directory `../Trivunel-Private-Audit-2026-12-19/`, outside the publication checkout. All **584** entries in the re-verification checksum manifest passed. The new supplementary ZIP contains **577** verified files plus its manifest, including failing baseline regressions, new verification results, scripts, mutation inputs, control reports, parity artifacts, screenshots, resource sweeps and advisory snapshots. Its archive contents and durable copy were checked independently of the tracked checkout.

| Private artifact | SHA-256 |
| --- | --- |
| `Trivunel-reverification.md` | `a28df3d816256478d5a7d33cc43e2d8efebbe60913035ad34460aeeedfac239e` |
| `Trivunel-reverification-evidence.zip` | `93a28f47017e3f23d05f466c3457eaab7b8294c1981086f820e8dd3e6636d97a` |
| `Trivunel-final-integrity-evidence.zip` | `eeda282fd06ac83c11071a25f40d3ea3d63e245d495f65bd922ba18adfc76ad2` |

### Reproduction and remediation

The frozen expectations for the new regressions are in the supplementary evidence ZIP as `regression-oracle.md` (SHA-256 `677b188f1bf924f68f361094f4109aee8f80bba3cb3605ec69ff6f7d6dc4a1fc`). Seven of eight new core test groups and both new browser tests failed when applied to the unmodified baseline. The eighth core group was a positive control. All ten passed on the candidate.

| Finding and archived variation | Baseline report validation | Candidate report validation |
| --- | ---: | ---: |
| RV1 · Medium — one step, ten reached states and nine terminal leaves | 0 | 2 |
| RV1 — 100 deduplications at horizon one | 0 | 2 |
| RV1 — 100 deduplications at full horizon on the six-state report | 0 | 2 |
| RV1 — empty declared tool table | 0 | 2 |
| RV2 · Medium — coordinated probe outcome and annotation edit APPLIED to FAULT, unchanged observation and uncharged budget | 0 | 2 |
| RV2 — fault balance increases | 0 | 2 |
| RV2 — undeclared fault pool inserted | 0 | 2 |
| RV2 — blocked dispatch retains applied terminal state | 0 | 2 |
| RV2 — unknown probe certainty with authoritative observation | 0 | 2 |
| RV1 — genuine eight-branch limit and genuine horizon merge | 0 | 0 |
| RV1 — archived model-specific unaccounted-states control | 0 | 0 |

The last acceptance follows the independent audit's written prediction correction. A live state at the horizon can have only previously admitted successors, so it need not count as a frontier. The archived control remains structurally feasible. Fresh analysis of the actual voucher at horizon one still exits 4 with two states and one frontier. The comparison harness evaluated all 27 archived variants and controls against both revisions, including canonical and reordered four-world assignments, zero-horizon partial initial admissions, and malformed probe labels. Every result matched the corrected independent expectation.

**RV1 root cause and decision.** Previous checks established minimum counts and the zero-depth special case. They did not constrain possible admissions and deduplicated edges at a positive horizon. `src/report-validation.ts` now checks the first-discovery forest with v1 maximum branching eight and the effective horizon. One root per admitted world bounds reachable states by the geometric tree size and leaf count by the corresponding power of eight. Terminal states, blocked rules, distinct runtime diagnostic ends and live horizon frontier leaves consume admissions, with per-world and aggregate constraints. The checks bound interior parent slots, minimum depth and witness prefix space, deduplicated edges plus new admissions, and an additional rejected unseen edge when the state cap is hit after all starts are admitted. Arithmetic saturates above the effective state cap. The schema and reader require a nonempty tool table including a write. The checks preserve convergence, genuine cutoffs, and distinct-state reporting.

**RV2 root cause and decision.** The original reader matched transition labels to call annotations but did not constrain their effects on successive snapshots. `src/report-witness-consistency.ts` checks controller position and observation, attempt ordinals, step and operation identity, declared fault pools and single-unit consumption, probe certainty and ledger-dependent observations, blocked and unavailable dispatches, fact names and types, historical counters, and scoped operation/request ledgers. Applying and non-applying write branches, fixed outcome definitions, key modes, tool effects, and declared deduplication alternatives must remain locally compatible across the recorded path. Terminal destinations, diagnostic and first-violation evidence are checked with the enclosing report. This conservatively permits alternatives where the trace lacks the authored effect or key definition. The existing test for a guaranteed provider paired with repeated same-key effects now expects structural rejection, with semantic replay still failing 5. Regression groups exercise coordinated edits with recomputed checksums, multiple horizons and worlds, resource and overflow boundaries, genuine probe outcomes and precondition blocks, and shared write definitions.

**Trust boundary.** The production import banner and guide explicitly identify structural and internal consistency checks and the need for the original contract to verify semantics. A fresh browser run generates a local analysis. Reproducing a canonical imported report requires the same original contract, analyzer/interpreter versions, effective bounds and completion setting, then matching the full canonical bytes. Witness replay verifies its specific path and context. Coverage and shortestness require a fresh search. Imported files remain labeled as imported even after someone externally reproduces them. The reader cannot establish omitted predicates, routes, effects, model provenance or actual search results. The existing engine and replay remain the only semantic implementation.

Implementation milestones:

- `cfcad0d85144f6c94eb8372320318485a1fdf68f` — v1 coverage and witness consistency, independent core regressions, report format documentation.
- `8204fc58a8743f54da776fbcf5d5faf55b1c0842` — provenance wording, documentation and Chromium regressions. This 45-commit revision was the final implementation tip for both clean build archives.

### Final implementation verification

| Check | Observed result |
| --- | --- |
| Full automated suites from clean archive | **190 passed**, 142 core via `node --test`, 12 MCP, 36 Chromium. Zero failures or skips. All 180 previous cases remain exercised, with 10 new regressions. |
| TypeScript and reproducibility | Core and MCP strict typechecks and dashboard strict check/production build passed. Both pinned lockfiles installed with lifecycle scripts disabled. Two clean archive builds matched byte for byte. |
| Published fixtures and release gate | `node scripts/verify-ci.ts` passed seven legacy and ten declarative analyses, nine canonical portable report comparisons, seven historical witness replays, six fresh witnesses in both forms, 11 gate cases and the 1,023-state benchmark. Documented quick start returned 0 (validation), 1 (unsafe), 0 (both replay forms) and 0 (repaired). The portable report matched the published example byte for byte. The real composite action shell again returned 0 for three repaired policies, 1 for unsafe, 3 for conditional, and 1 for the aliased unsafe contract with direct and wrapper model hashes matching. Missing-path and other gate variations retained their expected failure decisions. |
| CLI/browser parity | All 23 Worker and eight playground cases matched the historical parity matrices and fresh CLI output. Additional offline Chromium audit exercised 14 CLI/Worker cases and witness playback, rejected the original and residual contradictory report imports, accepted the documented structural control and displayed all three routing comparisons. Zero page errors and external requests. Existing keyboard, accessibility, CSP, offline and cancellation checks passed. |
| MCP and other boundaries | Official SDK demo matched its historical data after the previously recorded server-name change. Nine additional SDK wire analyses matched CLI results; four invalid inputs were rejected. |
| Independent path oracle | Re-generated 359 inputs (358 valid, one expected rejection), 49,678 path prefixes, 40,497 distinct states summed across runs and 182 fresh witnesses replayed in both forms. The two expected/observed JSON pairs matched their original SHA-256 digests `d89bb6f5a965c941f90f616ebce60a3d02d37e506c8073f98ace688189640150` and `afe9bcfd7dc00a1f8f2f648d1324f1da063aad913bd14927f1b1cabfe6c54860`. |
| Independent resource sweep | 5,709 bounded runs, including 3,111 incomplete searches and no bounded passes among those incomplete runs. All 5,709 produced reports passed report-reader round trips. |
| Original integrity harness | 16 of 18 original mutations now rejected by report validation. The two structurally plausible alterations (declared bound, witness checksum) failed original-contract replay with exit 5. The guarantee and snapshot mutations that previously needed replay also rejected structurally. Canonicalization and mismatched-model replay controls passed. |
| Archived variation comparison | All 27 variants and controls agreed with the corrected frozen expectations, including the nine originally accepted residual contradictions that now exit 2. Additional systematic mutations are in the eight new core tests. |
| Security and advisory snapshot | Gitleaks redacted history scan of 45 commits detected zero leaks. No workflow or lockfile diff versus `4626f13`. Both workflow and composite action YAML files parsed. Initial registry lookup in the restricted environment failed with DNS resolution errors. The subsequent authorized `npm audit --json` refresh on both complete pinned dependency trees exited 0 with zero advisories at every severity. Registry results are time-specific. |

The shared browser-analysis bundle SHA-256 is `f194718fa3e5db73d3cb8e7d8281ddf826cfaa1f09cc162d1a07644e22b05ea0` and the main viewer bundle SHA-256 is `d40821382c346d97761d8a96f7f138ac87deb4b318091169b0abce18de75e835`. Bundle changes reflect the shared report reader and trust wording. Canonical checker output, witness bytes and historical parity records stayed unchanged throughout the frozen corpus. The reader, evidence and UI changes leave the direct state exploration, gate and model semantics unchanged.

### Limits and owner review

The implementation-side verification supports targeted independent re-verification of RV1 and RV2. The original HOLD and re-verification HOLD remain recorded pending that assessment. Structural consistency provides necessary report and trace constraints under v1. Full report verification requires the original contract, settings and a fresh analysis. Witness checksums carry no authorship authentication. The direct analyzer remains limited to explicit modeled bounds and provider declarations, and completion means violation-free terminal reachability per world. Hosted CI and required checks, cross-platform and non-Chromium behavior, named MCP hosts, real provider conformance and independent human review remain outside the observed verification. Publication, deployment, license and public identity/history decisions remain with the owner.

## Targeted release blocker closure and report trust boundary — 20 December 2026

The independent targeted review at `1f607242d9ee401a2a7c77ff902d0918cf1d710a` (46 commits) returned **HOLD** for a remaining medium-severity write-only coverage contradiction. All nine preceding confirmed malformed examples were rejected, and direct analysis, CI and the independent corpus passed. Two additional findings concerned first-step assumption-world symmetry and blocked-write eligibility. Both were low severity. The original HOLD at `6f8713c`, the re-verification HOLD at `4626f13`, and the targeted HOLD at `1f60724` remain historical independent decisions. The work below is implementation-side remediation.

### Evidence preservation and session

| Item | Recorded value |
| --- | --- |
| Objective | Enforce the three independently identified v1 consistency relationships and qualify imported results visibly as unverified claims. Preserve genuine reports and existing canonical analysis outputs. |
| Model | `gpt-6.2-sol` from the remediation runtime instructions. Selected reasoning effort, token usage and distinct turn ID were unavailable. The independent targeted report recorded `gpt-6.3-astra` as its runtime model. |
| Session and thread | Both `01a28f4e-6e47-70f1-8ada-30014214d133` from the Codex environment. |
| Time | First inspection 20 December 2026 at 13:34:55 UTC. Baseline reproductions and independent expectations recorded before implementation at 13:35:34 UTC. Final verification and evidence assembly through 13:56:10 UTC on the same date. |
| Environment | macOS arm64, Node 24.22.0, npm 11.19.1, Python 3.9.6, TypeScript 5.9.3, Chromium 151.0.7922.34. |
| Capabilities | Read-only baseline archives, local commits, SHA-256 and ZIP integrity checks, frozen expectations, Node and Python oracle harnesses, cached lockfile installation, strict typechecks, local CI shell and CLI, SDK stdio, offline Chromium and screenshots, redacted history scanning, durable private evidence. |

The complete independent targeted report, evidence archive, consistency experiment (`necessary.mjs`), checksum manifest and session metadata are recorded byte for byte under the existing private sibling directory `../Trivunel-Private-Audit-2026-12-19/targeted-verification/`, outside the publication checkout. All **760** evidence manifest entries, ZIP CRC and the original top-level report/archive checksums passed. The earlier preserved audits remain in the parent directory.

| Private artifact | SHA-256 |
| --- | --- |
| `targeted-verification/Trivunel-targeted-verification.md` | `5849c3a3ff77d20abcbb940e39b817d0d0016535d86a2a25be92dc2f671645d7` |
| `targeted-verification/Trivunel-targeted-verification-evidence.zip` | `7a6e6602fe0b8413f83ea2b27a06dd97eec3f6a2ec5128de846361e4b4a53f9a` |
| `targeted-verification/necessary.mjs` | `3239573378c7cc7675aea6924a973c77400f87f08a70cf48c97f980dbc9bd4e5` |
| `targeted-verification/session.json` | `87d1af38be4a244c93aa9d8068e73eeec04a02abc9ad0d2adf54097969ee6aee` |
| `Trivunel-release-blocker-closure-evidence.zip` | `c2d537067dc371287c8b200f8fb48d4a60677ce8ebe6990b602ca0abcdc06444` |

The supplemental remediation ZIP includes 711 verified files plus its own checksum manifest. The preserved evidence includes the independent expectation file and timestamp, baseline and final regression logs, current archived mutation results, adapted independent experimental scripts, clean-archive checks, parity matrices, screenshots and reproduction instructions.

### Findings and closure

All seven newly accepted mutations, all four additional hidden-frontier reports and the previously disputed archived unaccounted-states report validated with exit 0 at the pinned baseline. Both altered blocked traces failed replay with exit 5. The genuine controls validated at the baseline. Four new core regression groups and one new browser case failed before the corresponding fixes. The existing imported-viewer assertions were updated to require qualified reported verdicts instead of the same presentation as a local run.

| Finding | Baseline | Candidate | Root cause and remediation |
| --- | --- | --- | --- |
| RV1 write-only horizon coverage (medium) | Shortened voucher, removed probe declaration, hidden frontier, disputed archived report and four depth-series mutations validated 0. | All validate 2. Genuine cutoffs, eight-way limits and the probe convergence control validate 0. | The geometric bound permitted a live horizon visit to close through merging even for a write-only model. For a complete write-only pass every live state has cumulative write attempts equal to its depth. A further write increments them or produces a distinct blocked position, so a live horizon state always contributes frontier. The total states minus terminal visits must fit the geometric sum through H−1 across admitted worlds. The reader uses the existing saturated parent bound for this proven case. |
| First-step assumption-world symmetry (low) | Altered terminal distribution and odd duplicate count validated 0. | Both validate 2. Cap-truncated search and genuine first-layer alternatives remain accepted. | Each initial world has the same empty ledger and starting values. Provider deduplication is inert on the first dispatch. At effective horizon one without cap refusal, admissions and duplicate transitions must be divisible by the number of worlds and each terminal's safe and unsafe counts must match across worlds. The comparison is by terminal ID. |
| Blocked write eligibility (low) | Both unchanged-fact retry witnesses validated 0, replay 5. | Validation 2 and replay 5. Genuine blocked retries with changed current facts or history validate and replay. | Fixed tool preconditions inspect only world facts and history. A blocked call with the same facts and history as any earlier eligible dispatch of that tool contradicts the recorded path. The reader compares the pre-dispatch snapshots from its existing write evidence. |

For the four independent delayed-branch controls at horizons one through four, respectively 1, 8, 64 and 512 live frontier states were concealed. Each altered import now rejects. The genuine cutoff analyses exit 4 and next-horizon analyses expose the predicted violations (exit 1). All 27 earlier archived variants and controls now match the targeted auditor's corrected expectations, including the formerly disputed write-only control. The independent probe-based horizon merge retains its three reached states, one terminal and bounded pass.

The production checks were derived from `docs/contract-v1.md` and inspection of the auditor's experiment, explorer and interpreter. I reran the separate necessary-condition experiment on the frozen 5,709 genuine report corpus, including 88 write-only passes, 120 uncapped first-layer multi-world cases and 424 previously eligible dispatch followed by block cases. It found zero false rejections and separately flagged all twelve residual inputs, which the candidate also rejected. No change to the explorer, interpreter, canonical format, fault budgets, gate or assumption-world enumeration was required.

### Trust boundary

The viewer now identifies every imported report as unverified across its tabs, with a persistent prominent notice and reported-result heading. The verdict badge uses a neutral warning presentation, and the gate explicitly reads as a reported and unverified gate outcome. Findings, coverage and completion sections identify their source as the report. The import dialog describes the assurance. A structurally plausible report with a substituted canonical hash remains importable and displays **Reported bounded pass** and **Reported gate passed · unverified**. This demonstrates the trust boundary on a file that cannot be authenticated by the local reader.

Fresh browser analysis and the curated examples retain their existing verdict presentation. Local-run comparison remains tied to two browser analyses, while the bundled comparison uses checked-in example results. Imported files cannot be pinned, compared as local runs or exported through the viewer. The portable report and witness exports retain canonical bytes, model identity and exact analysis settings. The original contract should travel with the report. A reimport is unverified, even if the bytes came from an earlier export. The human report-validation command also explains the unverified status. Its JSON validity response and process codes retain their meaning.

The existing engine establishes semantic verification through full analysis with the original contract, matching versions, effective bounds and completion settings, followed by full report comparison. Replay establishes the witness path and context. Coverage and shortestness require a fresh full search. The viewer has no trusted evidence of an external reproduction and does not promote imported claims on the basis of structural validity or witness replay. The report wire format carries no authenticated provenance.

Implementation commits:

- `c6b0655f44ac82adfa59e0e37e88027010168c54` — write-only coverage bounds, first-step symmetry, blocked eligibility and four core regression groups.
- `a556af8bbc1ea9ed6cd4f4f361d9de889e6883d9` — unverified report presentation, CLI human validation wording, documentation and browser cases. The latter was the 48-commit implementation tip used for the clean archives.

### Verification results

| Check | Observed result |
| --- | --- |
| Complete automated suite | **195 tests passed**, comprising 146 core, 12 MCP and 37 Chromium, zero failures or skips in the final clean-archive runs. All 190 prior tests remain exercised and five regression groups/cases were added. |
| Archived and targeted mutation suites | All 27 archived variants/controls met corrected expectations. 90/90 targeted malformed reports rejected, including all seven previously accepted. All four additional hidden-frontier reports rejected. The targeted original-contract replay failures remain 5. A fresh run of the 246-control harness accepted every genuine report, matched baseline analysis bytes and replayed all 15 witnesses in both forms. All 56 mutated witnesses failed original-contract replay. |
| Independent frozen oracle | 359 inputs regenerated byte for byte, 358 valid and one expected rejection, 49,678 prefixes and 40,497 distinct states summed across runs. 182 witnesses reproduced in both forms. Expected and observed digests match the historical values `d89bb6f5a965c941f90f616ebce60a3d02d37e506c8073f98ace688189640150` and `afe9bcfd7dc00a1f8f2f648d1324f1da063aad913bd14927f1b1cabfe6c54860`. |
| Resource-bound reports | 5,709 searches and report round trips (1,542 state caps and 4,167 horizons). No pass among 3,111 incomplete runs. Both result files matched the frozen hash `021ed7caf0fb1a239607fd72fc43a72f317409d384ca99782d1d2cf9d04b3475`. |
| Published fixtures, gate and replay | Seven legacy and ten declarative analyses, nine canonical reports, seven historical replays, six fresh witnesses in both forms, 11 CI gates and the 1,023-state benchmark passed. Actual composite action shell gave 0 for three repaired models, 1 unsafe, 3 conditional and 1 aliased unsafe. Eight additional gate variations matched expected decisions. The alias report was byte-identical across the CLI, wrapper and composite action. |
| Production browser and comparison | 23 Worker and eight playground parity cases matched the historical matrices. The additional offline audit rejected 27 contradictory imports and accepted four genuine control imports with explicit provenance. A separate plausible unverified pass displayed a qualified gate and verdict. It also matched 14 offline Worker reports, 10 witness strings and three routing comparisons, with zero page errors and external requests. The full browser suite retained export, replay, reimport, keyboard, accessibility, cancellation, CSP and mobile tests. |
| MCP | 12 protocol cases passed, the official SDK demo matched historical data after the previously documented server rename, nine additional wire analyses matched CLI output and four invalid inputs failed. The original mutation harness still rejected 16 of 18 structurally, with the two plausible declared-bound/checksum changes failing replay. |
| Typechecks and clean build | Core, MCP and dashboard strict TypeScript checks passed. Pinned lockfiles installed offline with lifecycle scripts disabled and two clean builds reproduced all 11 distribution files byte for byte. Shared analyzer SHA-256 `f194718fa3e5db73d3cb8e7d8281ddf826cfaa1f09cc162d1a07644e22b05ea0`, main viewer `9f08aa59c4ab9cba8bd839f86712738f416daaba5300981409ffc69f2735025d`. |
| Local integrity | Full Git object check, whitespace check and redacted Gitleaks scan (48 commits at implementation tip, zero leaks) passed. Workflows and lockfiles have no diff against targeted baseline. No fresh external advisory request was performed in this offline phase. |

The first parallel workspace browser run encountered timeouts during browser interactions, the parity run and the keyboard/axe case. A rerun of all 37 tests from the clean archive with test-file concurrency one passed using the existing test deadlines. The initial fresh targeted harness required the preserved merge-control file; pointing it at the original archive resolved that input omission. Both initial logs are available alongside the final evidence. Production analyzer output and historical parity bytes stayed identical. The report reader's rejection of the newly identified contradictions, the human validation wording and the imported result presentation are intentional changes.

### Remaining limits and owner decision

The three confirmed findings are closed in implementation-side local verification. The targeted auditor's **HOLD** remains preserved pending owner review and narrowly scoped acceptance. Structural validation tests known necessary consistency relationships. An imported report can remain structurally plausible while making false claims about an omitted model or search. Full reproduction with the original contract establishes the modeled result, and the imported UI treats claims as unverified. Real providers, unmodeled behavior, universal safety, hosted CI/required checks, additional browsers and operating systems, named MCP hosts and physical devices remain outside observed verification. The owner retains publication, deployment, license and public identity/history decisions.

## Release acceptance and hosted verification

The preceding entries retain the decisions and open questions at each milestone. Independent Codex acceptance on 20 December 2026 returned **GO** at the original `fc1b015` after the three historical HOLD decisions. All ten acceptance criteria passed. The checks included 195 automated tests, 359 oracle contracts and 5,709 resource-bound report round trips, with zero incorrect passes among 3,111 incomplete searches. This was independent engineering verification using Codex and separate expectations, with no human developer validation claimed.

The [accepted public product tree](https://github.com/Preethamn15/trivunel/commit/bb76a3f) was followed by a [release documentation commit](https://github.com/Preethamn15/trivunel/commit/44d36057108582f12a282e7076fba807112803fa). The [publication disclosure](publication-history-disclosure.md) explains the identity-only transformation. Organizer confirmation remains pending.

On 25 December 2026, [Verification](https://github.com/Preethamn15/trivunel/actions/runs/51750381168) and the [Workflow reliability gate](https://github.com/Preethamn15/trivunel/actions/runs/51750381052) passed at `44d3605`. Two deployment attempts stopped when Vercel selected Node 26.15.1. A cache-free build pinned Node 24.22.0 and all 11 served files matched the approved hashes. The [live dashboard](https://trivunel.vercel.app/) completed the voucher walkthrough offline after load in desktop and mobile Chromium emulation. These checks apply to the published baseline.

## Competitive improvements and model decisions

The owner supervised the work. An external ChatGPT planning assistant helped select milestones and settings. The following prospective choices were recorded before the work. Runtime settings refer to supervising Codex turns. Separate ephemeral CLI sessions requested Sol Medium and recorded tool or command events and usage without resolved model and effort fields.

| Work | Requested GPT-6.2 Sol effort and rationale | Recorded supervising runtime | Outcome |
| --- | --- | --- | --- |
| 01 · Host integration | Medium for an existing adapter | GPT-6.2 Sol Medium | [Nine Codex CLI MCP calls](mcp.md#codex-cli-host-verification), including a successful invocation with a blocked gate. |
| 02 · Reusable skill | Medium for packaging verified workflows | GPT-6.2 Sol Medium | [Repository skill](codex-workflow-review.md) discovered and invoked. Eight analyses matched expectations. Both ordinary and skill-assisted reviews found the new kit duplicate. |
| 03 · Comparative experiment | High for fairness, independent expectations and semantic equivalence | GPT-6.2 Sol Medium | [Benchmark](../benchmarks/recovery/README.md) matched the frozen expectations. The requested and recorded efforts differed. |
| 05A · Integration | Medium for combining verified files and updating documentation | GPT-6.2 Sol Medium | Local integration passed 146 core, 12 MCP and 37 serial Chromium tests, all three TypeScript checks and 31 parity cases. The fresh build matched all 11 baseline asset hashes. Hosted review requires separate authorization. |

The escalation conditions were unresolved compatibility, interpretation, oracle, integration, privacy or regression issues. The work stopped after verification. Sprint 04 human validation was skipped because participants were unavailable. No developer feedback is claimed. The benchmark compares synthetic policies under declared assumptions. Human authoring time was unmeasured. The runtime comparison applies only to the in-memory experiment.
