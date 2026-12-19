# Portable analysis report v1

The canonical representation is a UTF-8 JSON object followed by a newline. The CLI emits the report schema using `schema --report` and checks report input using `validate --report FILE`. Structural validation and consistency checks cover format, bounds, canonical assumption world assignments, and agreement among coverage, findings, completion, the gate and embedded witness snapshots. For example, a zero-transition search admits only initial states, and terminal counts must fit alongside the initial states and live frontier. A valid report can still contain claims that only a fresh analysis can establish. Reproduce the analysis with the original contract before relying on an imported verdict.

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

Findings are derived from states reached by the verifier. The repeated-write recommendation appears when a counterexample shows a second application of the same logical write crossing a historical counter's invariant limit. Using a stable key additionally requires a verified provider deduplication guarantee. Recommendations for terminal evidence come from explicit observation predicates or required facts at a compensated terminal. Other rules receive generic explanations where there is insufficient semantic information. Reanalyze any edited contract to evaluate the proposed change.

Replay with the original contract checks transitions, snapshots, the stated rule and witness checksum. Report replay also checks call annotations, declared guarantees, canonical assumption assignments, declared search limits and fault budgets against that contract. The report reader checks the outcome and dispatch encoded in each transition and the witness length against the reported finding minima. Shortestness, full coverage and the other search claims require a fresh analysis. Replay does not authenticate authorship. A bounded witness can replay under the original declared limits because the effective limits only restrict search.

## Determinism and resource limits

The same decoded contract, effective bounds and completion requirement produce the same report bytes. Reports exclude timestamps, machine paths, and performance timings. The CLI accepts only local regular input files. Contract input is capped at 256 KiB, witness data at 1 MiB, and report data at 4 MiB. The raw JSON reader rejects duplicate keys, unsupported numeric tokens, invalid UTF-8, and container depth over 16. The interpreter bounds exploration and the report materializes at most one witness. An artifact budget failure blocks the gate. A caller should also bound process time and memory for untrusted workloads in its own runtime.

Export files use exclusive creation. Each file is staged in its destination directory and linked into place after a complete write. The filesystem must support same-directory hard links. A report and witness written together are separate publications. If a later write fails, an earlier successful write can remain. The CLI returns a failure in that case. An incomplete run can export a report even when a requested witness is unavailable.
