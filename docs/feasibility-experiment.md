# Voucher recovery feasibility experiment

## Model fixed before implementation

The order `O-17` starts unprepared with an empty synthetic voucher ledger. `prepareOrder` succeeds once. `issueVoucher` has the same payload on both attempts. An acknowledged application guarantees that the operation has one recorded issuance for that key if deduplication is declared, or appends an issuance on every applied request if deduplication is absent. The workflow observes only `ACK` or `TIMEOUT`. Both `TIMEOUT_NO_EFFECT` and `TIMEOUT_APPLIED` look like `TIMEOUT` to the workflow.

An issuance call consumes one attempt. A timeout also consumes one fault. The second attempt must acknowledge if the one-fault budget has been spent. An acknowledgment ends the workflow in `COMPLETE`. Depending on the policy, a timeout can lead to a bounded retry with the same or a fresh key, or end in `REVIEW_REQUIRED`. Revisiting an already used key under the declared per-run, same-payload provider contract acknowledges the original issuance. For an unknown contract, consider both possible provider behaviors fixed from the start of each modeled run.

The model allows two attempts, one fault, four transitions, and 100 distinct states. Preparation and each issuance attempt count as one transition each. The issue decision following a timeout is part of the issuance transition. There is one order and one controller. Late commits, expired keys, concurrent callers, and provider bugs are outside this fixture.

## Independent expected-outcome oracle

Let `P` denote preparation, `A` an acknowledged issuance, `B` a timeout before an effect, and `L` a timeout after an effect. These histories and ledger counts were derived by hand before implementing the checker. The first request uses `voucher:O-17`. The fresh-key variant uses `voucher:O-17:2` on retry. The count refers to historical issuances, including any duplicate already created.

| Policy and provider | Normal | Before-effect timeout | After-effect timeout | Expected safety and completion |
| --- | --- | --- | --- | --- |
| Retry same key, no deduplication | `P A` → 1 | `P B A` → 1 | `P L A` → 2 | Violation. All three histories reach completion. |
| Retry same key, declared deduplication | `P A` → 1 | `P B A` → 1 | `P L A` → 1 | Bounded pass. All three histories reach completion. |
| Retry same key, unknown deduplication | `P A` → 1 in both worlds | `P B A` → 1 in both worlds | `P L A` → 1 with deduplication, 2 without | Conditional risk. All three histories reach completion in both worlds. |
| Stop for review, unknown deduplication | `P A` → 1 in both worlds | `P B` → 0 in both worlds | `P L` → 1 in both worlds | Bounded pass for safety under both modeled behaviors. Both timeout paths end in review. |
| Retry with a fresh key, declared deduplication | `P A` → 1 | `P B A` → 1 | `P L A` → 2 | Violation despite deduplication. All three histories reach completion. |

The invariants are at most one historical voucher issuance and completion implies an acknowledged, externally recorded effect. Check them even when the workflow reaches a completed state. A violated path can reach completion, which does not make that path a successful recovery.

The shortest violation has exactly three transitions. Preparation and a first issuance cannot issue twice. A before-effect timeout leaves zero issuances. Only an after-effect timeout followed by a second applied effect can violate the invariant in this fixture. The witness must expose world counts `0 → 0 → 1 → 2` and the observation `TIMEOUT` at count `1`.

## Acceptance checks

- A one-state cap makes the search incomplete. Omitted branches cannot be called unreachable or safe.
- With a two-transition horizon, the known duplicate witness is outside the requested analysis. Report that the search reached a live frontier and that coverage stops at the bound.
- Repeating identical input produces identical structured output. Export and replay reproduce the same invariant failure and reject a mismatched model, malformed data, edited steps, or a non-violating history.
- Completion must be observable on both repaired timeout paths. Stop-for-review remains a separate safety result with unresolved recovery on those paths.
