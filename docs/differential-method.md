# Differential verification method

Freeze the normalization and comparison rules before running the differential suite. The handwritten voucher and warehouse adapters, their paper oracles, and their saved witnesses are reference artifacts. Their subject is the synthetic model, not behavior on a real provider. The new publication fixture uses its [separate paper oracle](artifact-publication-oracle.md).

## Comparable semantics

| Aspect | Normalization and reason |
| --- | --- |
| World and history | Voucher preparation has happened whenever the reference has left `PREPARE`. Voucher issue count and warehouse restock count are the lengths of the reference histories. Warehouse availability, active hold, and courier booking remain separate facts. |
| Keys and attempted actions | Decode the legacy suffix and the declarative tuple to an ordinal within the one tested effectful operation. Compare the set of applied ordinals and the historical multiplicity count separately. Check the deterministic preparatory, reservation, and booking ledger entries against their observable state changes. This preserves which keys can suppress a later effect without requiring equal serialization. |
| Controller | Map legacy phases to the corresponding declarative step or terminal. Map voucher preparation's `NONE` to declarative `PREPARED` only on the prepared, unattempted issue state. All recovery observations must otherwise agree. Compare cumulative attempts for issuance or release, and the in-step count when retrying. |
| Fault budgets and assumptions | Subtract reference faults used from the configured budget. Map `declared` to `guaranteed` and preserve `absent`. Match worlds by their effective provider guarantee without assuming that their internal IDs agree. |
| Violations and completion | Compare mapped invariant IDs, terminal kind, and any violation encountered along the full path. The reference fixture invariants either describe historical duplicates or apply at a terminal. They do not heal on a later step. The separate sticky-history control covers a recoverable fact violation. |
| Transition and witness labels | Compare normalized operation and declared outcome rather than internal transition strings, attempt suffixes, checksums, or format versions. Check shortest length and cross-walk each available first witness against actual reference and declarative paths. |

The comparison walks paired path prefixes in matching worlds and pairs transitions by normalized labels. It compares enabled actions and normalized successor states without relying on either engine's visited-state key for the walk. Horizons bound the prefix walk. For each replayed declarative key, compare the independent reference signature of its terminals, current findings, and labeled futures against prior arrivals at the same key. Also compare the actual next declarative keys, which prevents a first-step observation match from masking differing future behavior. A merge is allowed only when these agree. First-outcome reporting labels remain available to identify which reference paths were merged. An exact state cap applies to each implementation's own state classes, so equal numeric caps can expose different frontiers. Verify common cutoffs and document any representation-sensitive boundary explicitly rather than asserting equal visitation counts.

Run same-key retry, fresh-key retry, and stop-for-review under all three guarantees for both domains. Also exercise premature abort for warehouse, plus one-attempt, zero-fault, and extended three-attempt variants, short horizons, small state caps, and a discovered violation with a later cutoff. For three attempts, raise the synthetic historical and stock ranges to three in the declarative models, so the differential comparison measures retries rather than a deliberately smaller counter domain. Separately check overflow and underflow fail closed. Compare verdicts and reachability only within the established coverage for each bounded run.

## Observed merge audit

The suite compared 553 paired history prefixes across 37 policy and horizon combinations, and separately checked the seven committed reference pairs and state-cap controls. Each grouping by a production key compares the same external state, controller, budgets, effective guarantee, violations, and labeled successors. The nonterminal check also compares successor production keys, so equality at one step cannot hide a later divergence. Every reported state-count reduction was accounted for by a group containing distinct legacy keys and matching semantic signatures.

| Fixture | Legacy states → declarative states | Nontrivial merge groups |
| --- | ---: | ---: |
| Voucher repaired | 7 → 6 | 1 |
| Voucher unknown | 14 → 13 | 1 |
| Warehouse repaired | 19 → 13 | 4 |
| Warehouse unsafe | 20 → 15 | 4 |
| Warehouse unknown | 39 → 28 | 8 |

For the guaranteed voucher provider, `P B A` and `P L A` reach `complete` with an acknowledgment, two attempts, no faults left, and exactly one historical issuance under the same key. Without deduplication, the second history instead issues twice and retains its own violating state. For warehouse, the audit also exercises a nonterminal merge under three attempts and three faults. Both `R B- F T` and `R B- T T` remain at release with the same timeout observation, active hold, zero credits, two attempts used, one fault left, and no prior violation. The next call has identical enabled outcomes and successor signatures. At a cap of six states, the repaired voucher declarative graph exhausts the six semantic classes while the seven-state reference graph reports a cutoff. This is a consequence of budgeting graph states rather than histories.

## Correctness finding

**Medium severity — signed-zero witness round-trip.** An accepted contract with a `-0` counter retained a host-language signed zero in its initial witness state. JSON export serialized the same value as `0`, which failed replay's strict snapshot comparison. The shared bounded decoder now normalizes signed zero to mathematical zero for both declarative contracts and witnesses. The regression verifies equal normalized reports and replay after export. This clarifies number normalization within v1 integer semantics. The original adapters and all prior witness files are unchanged.
