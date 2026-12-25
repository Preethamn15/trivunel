# Frozen protocol | Recovery policy comparison

Compare safety detection for two synthetic, sequential workflows at product revision 44d3605. The unit is a policy under its stated provider assumptions. A conditional violation counts as unsafe. A valid policy has no invariant violation in any modeled world. Gate on safety alone. A review terminal may leave work unresolved. All runs must be complete, and an invalid input, incomplete search or oracle disagreement stops the experiment. No real services are invoked.

## Publication

Start with the existing artifact-publication fixtures and the independent paper oracle in docs/artifact-publication-oracle.md. Each publication applies once on ACK (A), times out before the effect (B), or applies then times out (L). Both timeouts look identical. At most one publication fault and one lookup fault. The authoritative lookup after a timeout returns N (not applied), P (applied) or U (unavailable). There are no late effects. A retry must acknowledge because the only write fault is spent. Deduplication is absent. Horizon 3, cap 64. At most one publication. Published requires ACK and a publication. Confirmed requires APPLIED and a publication. Review has no completion claim.

Use these eight variants, in order. R = retry, C = confirmed, H = review. Keep the original two fixtures byte-for-byte. Remove unused nodes and their scoped invariants for new variants. Each has exactly five schedules, A, BN, BU, LP, LU, with A appended to each R route.

| ID | P | N | U | Expected failing schedules |
|---|---|---|---|---|
| P0 unsafe | R | R | H | LPA |
| P1 repaired | C | R | H | none |
| P2 review applied | H | R | H | none |
| P3 review absent | C | H | H | none |
| P4 confirm absent | C | C | H | BN |
| P5 confirm unknown | C | R | C | BU, LU |
| P6 retry unknown | C | R | R | LUA |
| P7 conservative | H | H | H | none |

## Compensating a cancelled reservation

A deterministic acknowledged reservation creates a hold. Cancellation immediately calls a compensating release. The release clears the hold and adds a historical credit, even if the hold has already cleared. No precondition blocks a retry. The starting credit count is zero with maximum two. A, B and L have the same meanings for release as for publication. At most two release faults and two attempts, with the initial reservation consuming one transition. Horizon 3, cap 64. A reaches compensated. Timeout either goes to review immediately or retries; a second timeout goes to the exhaustion destination. Compensated requires no active hold, one credit and ACK. At most one credit on any path. No automatic rollback. A same key suppresses repeat application only in the guaranteed world. A fresh key never suppresses it. Unknown means both worlds, fixed throughout a run.

| ID | Deduplication | Key | Timeout | Exhaustion | Expected failing schedules |
|---|---|---|---|---|---|
| C0 | absent | same | retry | review | LA, LL |
| C1 | guaranteed | same | retry | review | none |
| C2 | unknown | same | retry | review | LA, LL in absent only |
| C3 | unknown | same | review | unused | none |
| C4 | guaranteed | fresh | retry | review | LA, LL |
| C5 | guaranteed | same | retry | compensated | BB, BL, LB, LL |
| C6 | unknown | same | retry | compensated | BB, BL, LB, LL in both, plus LA in absent |
| C7 | absent | same | retry | compensated | BB, BL, LB, LL, LA |
| C8 extension of C2 | unknown | same | retry | review | LA, LL in absent only |

C8 adds an explicit business rejection D with no effect, no fault charge and immediate review at either attempt. It adds D, BD and LD per world. This is a paired maintenance example, counted separately from the 16 primary policies. C3 has A, B, L per world. Other base compensation cases have A, BA, BL, BB, LA, LB, LL per world. The reservation prefix is implicit.

## Methods and measurements

A uses representative hand-authored fixtures. Cover all five publication schedules because both timeout histories and both lookup outcomes fit a small suite. For compensation, cover clean ACK, both timeout histories with acknowledged retry and repeated timeouts of each kind. Use A, BA, LA, BB, LL, or A, B, L if no retry. For the extension include D and LD to check first rejection and rejection after an applied write. Exercise both provider worlds where unknown. B expands the full outcome product subject to the same constraints. Both use one conventional mock controller and identical assertions. C validates each v1 contract and runs the existing in-process analyzer, with its normal witness generation. The oracle independently enumerates complete paths and checks effects, observations and terminals. It uses no analyzer or mock imports. Freeze the policy list, expected failures and protocol before implementation or measurement.

Count detected unsafe policies, misses and valid policies flagged. Also count failing schedules detected and distinct complete schedules exercised per policy and world. Deduplicate identical schedules only within a policy/world. For C report modeled schedule coverage inferred from complete search over the matched contract, with independent path counts, terminal checks and witness cross-checks. Do not treat state counts as schedule counts or claim independent instrumentation of every explored path. Replay one failure per unsafe policy per method, matching its world, outcome sequence and invariant against the oracle. Compare all conventional paths to the oracle. Record shortest witness lengths for C including reservation. A conventional test is allowed to find a longer path.

Measure C2 to C8 changes as inserted and deleted nonblank, non-comment lines in the actual case definitions, schedule lists and rendered JSON, with one array entry per line for the contract delta. Separate shared infrastructure and any common mock changes. Count source lines in the authored modules as structural proxies. No measured human authoring time. Report runtime only for in-process evaluation of all 16 base policies, with preloaded inputs, fresh mock state, contract validation included, no file I/O, replay, process startup or oracle in the timed region. Use 5 warmups and 30 samples per approach, rotating order, one full suite per sample, median and interquartile range. Record runtime, platform and raw samples. Do not generalize speed from this microbenchmark.
