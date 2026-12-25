# Recovery policy benchmark

**All three methods caught all ten unsafe policies.** The hand-authored tests exercised 91 of 109 schedules and exposed 21 of 29 failing schedules. Systematic fault injection exercised all 109 and exposed all 29. Trivunel completed every bounded search and produced a replayable shortest witness for each unsafe policy. Its coverage is inferred from the matched finite models. Its reports do not enumerate every failing schedule.

The practical distinction is how developers express the problem. A conventional suite specifies concrete fault histories or implements a generator. A Trivunel contract specifies effects, observations, provider guarantees, recovery routes and invariants. The existing analyzer explores those combinations and reports affected assumption worlds. Developers still have to author and maintain an accurate model.

## Run

From the repository root with Node.js 24.22.0, run:

```sh
node benchmarks/recovery/run.mjs
node benchmarks/recovery/maintenance.mjs
```

The first command prints a fresh temporary output directory containing contracts, analyses, per-path oracle results, test outcomes and raw timing samples. To choose a destination, append a new directory path whose parent exists. The second command prints line counts and the maintenance comparison. No installation, network access or real dispatch is required.

[Protocol and predeclared expectations](PROTOCOL.md) · [Independent path oracle](oracle.mjs) · [Policy inputs](policies.mjs) · [Fault tests](fault-tests.mjs) · [Contract builder](contracts.mjs) · [Runner](run.mjs) · [Recorded results](results.json)

## Observed outcomes

Six valid and ten unsafe policies. The separate extension C8 is excluded from primary totals.

| Method | Unsafe detected | Missed policies | False alarms | Schedules | Failing schedules observed | Reproduced failures |
|---|---:|---:|---:|---:|---:|---:|
| A. Representative | 10/10 | 0 | 0/6 | 91/109 | 21/29 | 10/10 |
| B. Systematic | 10/10 | 0 | 0/6 | 109/109 | 29/29 | 10/10 |
| C. Trivunel | 10/10 | 0 | 0/6 | 109 inferred | One witness per unsafe policy | 10/10 |

A and B reinject one failing schedule per unsafe policy. C replays its shortest witness against the original contract. The harness checks conventional outcomes against an independent path table, then compares Trivunel's verdicts, affected worlds, reported rules, shortest lengths, reachable terminal safety classes and witnesses. A path that violates two rules counts once. State merging can combine histories, so state counts are excluded from schedule totals.

Publication P0 republishes after a lost reply and authoritative confirmation. P1 confirms instead, keeping provider behavior unchanged. All methods detected the P0 duplicate. For C2, the same key suppresses duplicate credits only in the guaranteed world. The absent world fails after a lost reply and acknowledged retry. C3 routes either timeout to review, avoiding duplicate credits while leaving the hold potentially active. C4 demonstrates that a fresh key defeats same-key protection even with a guarantee.

The representative suite missed eight failing schedules, all mixed timeouts BL or LB in C5–C7. It still detected each affected policy through repeated timeouts of the same kind. This suite was designed with knowledge of the fault domain. Its detection rate cannot estimate how often developers miss defects in practice.

## Maintenance and runtime

C8 adds business rejection to C2. Per provider world the representative list grows from 5 to 7 cases and systematic expansion from 7 to 10. Across the two worlds that is 14 versus 20 schedules. The existing conditional risk remains. The shared policy row changes by one deletion and one insertion. The pretty-printed JSON grows from 143 to 149 lines with eight insertions and two deletions, including the ID and punctuation. The mock handles rejection in three source lines, each case-selection method uses one additional branch, and the contract builder has a four-line rejection block. These are structural counts, including formatting, with no measured human authoring time.

The authored modules contain 19 policy lines, 62 conventional test and mock lines, 77 contract builder and analyzer adapter lines, 40 oracle lines, 120 runner lines and 39 measurement lines. Counts exclude blank and standalone comment lines. They exclude the existing engine and fixtures and do not measure total implementation cost.

In-process milliseconds per 16-policy suite, Node 24.22.0, Darwin 27.3.0 arm64. Five warmups and 30 samples per method with rotating order. Quartiles use the median of each half.

| Method | Median ms | Q1–Q3 ms |
|---|---:|---:|
| A | 0.0116 | 0.0104–0.0136 |
| B | 0.0157 | 0.0133–0.0192 |
| C | 1.714 | 1.633–1.797 |

Inputs were preloaded. C includes contract validation, hashing, state exploration and witness creation. A and B use a small in-memory mock. Timing excludes replay, oracle checks, I/O and startup. The conventional tests were faster on these tiny workflows. Machine load, JIT behavior and the unequal work performed make these results unsuitable for predicting production latency.

## Limits

The same policy descriptions drive both implementations. The separate oracle reduces shared translation errors but shares the authored scenario assumptions. The benchmark covers selected mutations in two finite sequential workflows. It does not validate provider behavior, integration code, concurrent writes, stale lookups, late commits, crashes or key expiry. Completion is informational. Conventional tests can directly exercise real application code and provider adapters, which this mock comparison does not do. Use those tests to check implementation and provider conformance alongside a reviewed contract.
