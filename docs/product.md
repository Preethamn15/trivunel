# Product and architecture

## Who it serves

AgentPreflight helps maintainers review a workflow that changes external state through tools. Authors define a small workflow, provider assumptions, and invariants. Reviewers inspect what the world did alongside what the controller observed. Maintainers edit a recovery policy and use a repeatable gate in CI. The product is a local pre-execution analysis tool. It accepts bounded models and never dispatches the modeled tools.

## Requirements

| ID | Requirement and acceptance gate | Status |
| --- | --- | --- |
| AP-F01 | Validate versioned contracts and report useful JSON Pointer diagnostics for malformed, ambiguous, ill-typed, or unsupported input. All checked-in declarative fixtures validate. | Implemented in milestone 1 |
| AP-F02 | Analyze both prototypes and a third workflow specified against a precommitted oracle through the same finite interpreter. Require differential verification and preserve the legacy artifacts. | Bounded differential suite and artifact publication verified against their documented oracle cases. |
| AP-F03 | Expose observations, effects, and uncertain guarantees. A duplicate possible only under an unknown guarantee is reported as conditional. | Implemented in milestone 2 |
| AP-F04 | Distinguish fulfilled, compensated, and review outcomes. Show whether a path ever violated an invariant. | Implemented in milestone 2 |
| AP-F05 | Export and replay reproducible witnesses. Reject changed models and altered or nonviolating paths. | Production CLI replays standalone and embedded witnesses in milestone 4. |
| AP-F06 | Produce a portable JSON report and an offline browser viewer for assumptions, bounds, findings, and transition snapshots. | Portable CLI report implemented in milestone 4. Offline report dashboard implemented in milestone 5. |
| AP-F07 | Gate CI using the same local CLI. A violation, conditional risk, incomplete analysis, or unexplored frontier blocks the default gate. | Reusable CI gate and workflows implemented in milestone 6. Hosted execution pending an authorized remote. |
| AP-F08 | Expose inline contract validation and bounded analysis to a local MCP client through the same CLI. Verify result parity and subprocess cleanup. | Implemented in milestone 7 with the official SDK client. |
| AP-F09 | Run bounded analysis from the browser, export canonical artifacts and compare the exact submitted contracts and effective settings. | Implemented in product enhancement phases 1 and 2. |
| AP-N01 | Produce byte-identical canonical results over ten identical declarative runs. Leave timings and machine paths outside canonical output. | Verified for the benchmark and reordered representative contracts. |
| AP-N02 | Enforce input and assumption limits before exploration. Measure performance on the 1,023-state benchmark and report the timed scope. | In-process and end-to-end timings are recorded separately for the release baseline. |
| AP-N03 | Keep core execution offline and dependency-light. Reject untrusted structural inputs, interpret data only, and use synthetic public examples. | Milestone 1 and ongoing |
| AP-N04 | Ask an eligible independent author to model a third workflow after the contract is frozen. Target 30 minutes to a meaningful analysis and record where they needed help. Confirm competition rules before external feedback. | Planned |

## Boundaries and decisions

- **Local analysis.** The static React dashboard runs the verified shared analyzer in a browser Worker and retains the portable report viewer. The Node 24 CLI remains synchronous and supports semantic replay.
- **Data contract before interpretation.** Keep one authored structural schema. Derive TypeScript types from it and expose a machine-readable JSON Schema. Semantic checks handle facts, graph routing, and operation ownership before interpretation.
- **Preserve the explorer and evidence.** Compile valid contracts to `StateModel` for the existing breadth-first search. Legacy prototype replay remains available. Declarative witnesses bind versioned semantics and validated contract content.
- **MVP.** Closed JSON vocabulary, sequential workflows with bounded retries, explicit effect and observation modeling, key assumptions, compensation, read-only reconciliation, invariants, portable reports, an offline reviewer dashboard, and a CI example. Local MCP is an optional adapter for validation and analysis. Drag-and-drop authoring, translating arbitrary code into contracts, and workflow generation are out of scope.
- **Unsupported.** No live action execution, unbounded or parallel workflows, late commits, crash recovery, expiry of deduplication keys, partial application within one outcome, dynamic payloads, or inference of real provider conformance. See [Contract v1](contract-v1.md) for what the model can express.

## Module responsibilities and milestones

| Order | Deliverable | Dependency and exit check |
| --- | --- | --- |
| 1 | Contract schema, types, reader, semantic validator, and CLI validation | Approved vocabulary. Verify positive, negative, and boundary fixtures and rerun all legacy tests and witnesses. |
| 2 | Shared interpreter and invariant evaluator | Validated contracts compile to the existing explorer interface. Check key scope, fault use, observations, and path-aware completion. |
| 3 | Differential verification | Compare both adapter workflows by outcomes, effects, completion, and witnesses. Freeze the independently derived oracle for a third workflow before implementing or running it. |
| 4 | Declarative CLI analysis, replay, and portable reports | Freeze report semantics and revalidate existing replay artifacts. Fail closed on cutoffs and conditional findings. |
| 5 | Offline dashboard | Render a portable result and inspect its state, observations, and assumptions. Browser verification precedes packaging. |
| 6 | CI gate | Demonstrate unsafe, repaired, and incomplete cases using the same CLI. |
| 7 | Optional read-only MCP | Start only with schedule room after the gate. It runs analysis, never modeled tools. |
| 8 | Release and evidence | Clean-export tests, replay, packaging, reviewer instructions, and evidence index. Target verification by January 9, 2027 and internal submission on January 10. Drop MCP and trim the dashboard before cutting verification. |

The contract layer is independent of the explorer. The CLI remains the analysis boundary for CI and local MCP. The browser uses a dedicated Worker to run the shared analyzer and renders the resulting portable reports alongside the validated contracts. See the [dashboard architecture](dashboard.md). Public naming, repository creation, and deployment remain separately approved decisions. Use the supplied rubric and wait for official lifecycle labels before tagging the evidence.
