# Portable analysis report v1

The canonical representation is a UTF-8 JSON object followed by a newline. The CLI emits the report schema using `schema --report` and checks report input using `validate --report FILE`. Structural validation and internal consistency checks cover format, bounds, canonical assumption world assignments, and necessary relationships among coverage, findings, completion, the gate and embedded witness snapshots. Reproduce the analysis with the original contract before relying on an imported verdict.

| Field | Meaning |
| --- | --- |
| `reportVersion`, `versions` | Wire format version and analyzer and interpreter versions. A consumer must reject an unsupported report version. Replay also checks the existing witness version bindings. |
| `contract` | Contract ID, schema version, and SHA-256 of the strictly decoded contract with recursively sorted object keys. Authored arrays retain their order. |
| `verdict`, `gate` | Safety verdict and gate result. The gate records whether the caller required completion and the condition that determines its exit. |
| `coverage` | Admitted states explored, duplicate transitions skipped, live horizon states counted at the transition cutoff, and whether the distinct-state cap prevented admission. A live frontier or runtime diagnostic makes coverage incomplete. Counts describe the admitted model search. |
| `bounds` | Declared and effective state and transition limits, and the declared per-path fault budget. Command overrides narrow the search. They leave contract identity and witness binding to the original contract intact. |
| `assumptionWorlds`, `declaredGuarantees` | Expanded alternatives for unknown write deduplication, and the authored write/probe guarantees. An unknown probe stays unknown in its modeled observations. |
| `excludedBehaviors` | Model limitations defined by contract v1, including real provider conformance. |
| `findings`, `conditionalFindings` | Observed failing rules, classification and affected worlds, shortest length per rule, and explanations. Conditional findings are an index of rule IDs. The overall verdict may be `violation` even when individual rules are conditional if every world has some witnessed failure. Under incomplete coverage, a world without a witness can still contain a violation. |
| `completion`, `reviewOutcomes` | Per-world, per-terminal distinct state counts for paths with and without prior violations. The completion summary requires a reachable violation-free success or compensated terminal in every world. Review outcomes remain visible independently. Absence under a cutoff is undetermined. |
| `runtimeDiagnostics` | Modeled runtime failures and affected worlds, including effects outside the declared counter domain. |
| `counterexamples` | Empty or one entry, the first shortest witness under the established search order, with call annotations in transition order. |

## Counterexamples and explanation

The embedded `witness` has the same format as a standalone declarative witness. Its `proof.trace.initial` is the starting snapshot. Each ordered `proof.trace.steps` item provides the transition ID and post-transition state. Pair entries by index with `calls` for step, tool, dispatch kind, outcome, logical operation, compensated operation, and reconciled operation where applicable. A blocked precondition names the candidate tool without modeling a dispatch.

Each snapshot stores the controller observation, location, and cumulative operation attempts. The separate world snapshot stores current facts, historical counters, applied operations, and the request ledger. `remainingFaults` belongs to the path. The proof names the violated invariant or precondition and the initial assumption world. Use `assumptionWorlds` and `declaredGuarantees` to resolve the provider assumptions.

The reader checks the local relationships that follow from v1 semantics. Initial histories and attempts start empty or at zero. Fact names and types remain stable, historical counters cannot decrease, and fault pools retain their keys with at most one unit charged per transition. A write increments exactly its operation's attempt count, preserves the ledger, and can append only its own scoped request key. The observed write evidence must be compatible with a fixed outcome, key mode, tool effects and the declared deduplication alternative. The reader uses possible values when the trace does not identify the authored apply flag, key mode or effect. A probe preserves world facts and write attempts, derives its observation from its outcome and declared certainty, and charges one unit for FAULT. A blocked or unavailable dispatch preserves the world, observation, budgets and attempts while reaching the corresponding diagnostic position. Retry ordinals, step and operation annotations, terminal rows and the first violation must agree with the recorded path.

Findings are derived from states reached by the verifier. The repeated-write recommendation appears when a counterexample shows a second application of the same logical write crossing a historical counter's invariant limit. Using a stable key additionally requires a verified provider deduplication guarantee. Recommendations for terminal evidence come from explicit observation predicates or required facts at a compensated terminal. Other rules receive generic explanations where there is insufficient semantic information. Reanalyze any edited contract to evaluate the proposed change.

Replay with the original contract checks transitions, snapshots, the stated rule and witness checksum. Report replay also checks call annotations, declared guarantees, canonical assumption assignments, declared search limits and fault budgets against that contract. A bounded witness can replay under the original declared limits because the effective limits only restrict search.

## Verification status

The browser distinguishes three sources of evidence.

- Browser analysis runs the local engine on the submitted contract and records its exact bounds and settings.
- Reproduced analysis runs the original contract with the same analyzer/interpreter versions, effective limits and completion requirement. Matching the full canonical report bytes establishes reproducibility under those declared assumptions. The reproduced report can be inspected as a new result.
- A file imported into the viewer has passed structural and internal consistency checks. Its semantic verification status is external to the viewer, including when someone previously reproduced the file. It remains labeled as an imported report.

For a canonical imported report, regenerate it using the effective values recorded in its `bounds` and the `gate.requireCompletion` setting. For example, if its effective limits are eight transitions and 100 states and completion is required, run the following with its actual original contract.

```sh
node src/cli.ts analyze CONTRACT.json --gate --json --max-transitions 8 --max-states 100 --require-completion > reproduced.json
cmp reproduced.json imported.json
```

Omit `--require-completion` when the original setting is false. An unsafe, conditional or incomplete result can produce a report with a nonzero exit, so compare the file separately and preserve that exit as the fresh gate decision. For a noncanonical representation compare the parsed report data with the fresh canonical result.

Witness replay checks a particular path. A fresh full analysis is needed for coverage, shortestness and other search claims. Without the original contract the reader cannot reconstruct unobserved routes, predicates, effect lists, exact key policy, fault tags or counter maxima, nor establish the model binding or actual search results. Checksums are not signatures and neither validation, replay nor reproduction authenticates authorship. The result applies to the modeled contract and bounds.

## Determinism and resource limits

The same decoded contract, effective bounds and completion requirement produce the same report bytes. Reports exclude timestamps, machine paths, and performance timings. The CLI accepts only local regular input files. Contract input is capped at 256 KiB, witness data at 1 MiB, and report data at 4 MiB. The raw JSON reader rejects duplicate keys, unsupported numeric tokens, invalid UTF-8, and container depth over 16. The interpreter bounds exploration and the report materializes at most one witness. An artifact budget failure blocks the gate. A caller should also bound process time and memory for untrusted workloads in its own runtime.

The reader uses the first-discovery forest of the bounded search to check necessary state and edge limits. With at most eight successors per expanded state, each admitted world starts from a unique root and can admit at most the geometric tree size through the effective horizon. Declared terminals, distinct blocked rules and runtime diagnostics are separate leaves. A live frontier is also a leaf in the admitted forest. Per-world terminal counts cannot exceed the leaf bound, and the sum of admissions beyond the initial states and deduplicated transitions cannot exceed the number of possible expanded parents times eight. A state cap with all starts admitted requires at least one further refused edge. Bounds use saturation above the effective state cap to avoid overflow. These checks allow a horizon step whose successors were all already seen to coexist with complete coverage.

Export files use exclusive creation. Each file is staged in its destination directory and linked into place after a complete write. The filesystem must support same-directory hard links. A report and witness written together are separate publications. If a later write fails, an earlier successful write can remain. The CLI returns a failure in that case. An incomplete run can export a report even when a requested witness is unavailable.
