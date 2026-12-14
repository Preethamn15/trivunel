# Artifact publication oracle

This paper oracle is derived from the following synthetic registry rules before authoring or executing the declarative fixtures. No interpreter output or external reviewer contributed to the oracle.

## System under test

One immutable artifact, `build-21`, starts absent from an empty registry. A single controller issues `publish`, with a historical publication count. The registry has no deduplication guarantee and every applying request makes a new publication, including repeated requests with the same key. One optional publication fault may affect either write. There are no late commits, concurrent publishers, crashes, or stale authoritative responses.

| Symbol | Outcome | World effect |
| --- | --- | --- |
| `A` | Publication acknowledged | Add one publication. |
| `B` | Visible publication timeout before the effect | No publication. Spend the publication fault. |
| `L` | The same visible timeout after the effect | Add one publication. Spend the publication fault. |
| `P` | An authoritative lookup reports applied | Read-only confirmation that this operation has applied. |
| `N` | An authoritative lookup reports not applied | Read-only confirmation that this operation has not applied. |
| `U` | Lookup unavailable or certainty unknown | No facts change. An authoritative lookup can spend its separate lookup fault for this outcome. A probe with unknown certainty returns this outcome without a fault charge. |

The first acknowledged publication ends at `published`. After a timeout, the repaired controller queries the operation. `P` ends at `confirmed`. `N` permits one forward write using the original logical operation and the same key. `U` routes to `review`. The forward write is acknowledged in these bounded paths because the first timeout spent the only publication fault. Its timeout still has an explicit review route. The unsafe policy sends both `P` and `N` to the forward write. The unknown-lookup policy routes every timeout lookup to `review`.

At most one historical publication is permitted. `published` requires an acknowledgment and a publication. `confirmed` requires `APPLIED` and a publication. A review with zero or one publication is unresolved rather than successful. The horizon is three transitions and the cap is 64 states. Each publication is one transition and each lookup is one. At most two writes and one lookup occur on a path.

## Expected complete path set

The count below is historical. There is no physical publication count supplied by an external service.

| Policy | Path | Terminal | Count | Expected result |
| --- | --- | --- | ---: | --- |
| Repaired, unsafe, unknown | `A` | `published` | 1 | Valid completion. |
| Repaired, unsafe | `B N A` | `published` | 1 | Valid completion after confirmed absence and one forward attempt. |
| Repaired, unsafe | `B U` | `review` | 0 | Lookup failure cannot establish absence. |
| Repaired | `L P` | `confirmed` | 1 | Valid completion without another write. |
| Unsafe | `L P A` | `published` | 2 | Duplicate violation, with a shortest witness of three transitions. |
| Repaired, unsafe | `L U` | `review` | 1 | Lookup failure cannot establish success. |
| Unknown | `B U` | `review` | 0 | Unknown certainty is unbudgeted and cannot support a retry. |
| Unknown | `L U` | `review` | 1 | Unknown certainty is unbudgeted and cannot support a success claim. |

All three models should exhaust their bounded graphs. Repaired and unknown-lookup policies should satisfy the invariants. Unknown lookup should expose review on both timeout histories and have no `confirmed` terminal. Only the unsafe policy admits the duplicate. Its witness must show publication counts `0 → 1 → 1 → 2` and observations `NONE → TIMEOUT → APPLIED → ACK`. Different logical operations using a shared deduplicating tool remain separate in the general model. Two sites reusing this fixture's logical operation intentionally use the same key.
