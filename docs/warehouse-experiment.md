# Warehouse compensation experiment

## Model fixed before implementation

Order `W-21` has one available unit, no inventory hold, no courier booking, and an empty history of restock credits. Reserving the unit always succeeds, takes stock from one to zero, and activates a hold. Courier booking either succeeds with a confirmed booking and finishes fulfillment, or returns a definitive rejection with no booking. A rejected booking requires compensating the inventory reservation.

The modeled legacy release endpoint combines clearing the hold with an inventory credit. If its operation key has already been applied and the provider deduplicates matching keys and payloads, it repeats the outcome without another credit. Otherwise an applied call credits stock again, even if the hold is already clear. This intentionally models a delta-style API whose release implementation needs a duplicate safeguard. The controller cannot read the actual hold, stock count, provider guarantee, or history.

| Symbol | Release outcome in the model | What the controller observes |
| --- | --- | --- |
| `A` | Applied, or returned the original result when deduplicated | `RELEASE_ACK` |
| `F` | Rejected before any new effect | `RELEASE_REJECTED` |
| `T` | Timed out before any new effect | `RELEASE_TIMEOUT` |
| `L` | Applied or deduplicated, but the acknowledgment was lost | `RELEASE_TIMEOUT` |

A rejection proves only that the particular call did not apply. It leaves any earlier ambiguous call unresolved. Count one compensation fault per `F`, `T`, or `L`. Bound the standard model to two release attempts, two compensation faults, four total transitions, 128 distinct search states, and one order. Reservation and booking each consume one transition. The independent booking outcome does not spend the compensation fault budget. The fixture excludes concurrent changes, late commits, booking uncertainty, key expiry, and crashes.

The `same-key` and `fresh-key` policies retry up to the attempt bound, then end in `REVIEW_REQUIRED` on any non-acknowledged release. `stop-for-review` ends in review on the first non-acknowledgment. The intentionally unsafe `abort-on-failure` policy claims abort even when the release is unconfirmed. All policies move to `ABORTED` on a release acknowledgment. The stable key is `release:W-21`, and a fresh retry uses `release:W-21:2`. Unknown deduplication means two fixed provider alternatives, with and without the guarantee, throughout each run.

## Invariants and completion

- `NO_DUPLICATE_RESTOCK` requires at most one historical credit for the reservation.
- `ABORT_WITHOUT_RESIDUAL_EFFECTS` requires no active hold and no booking at `ABORTED`.
- `ABORT_REQUIRES_RELEASE_ACK` requires a confirmed release at `ABORTED`.
- `FULFILLMENT_REQUIRES_BOOKING_AND_HOLD` requires an acknowledged courier booking and the active inventory hold at `FULFILLED`.

Successful fulfillment and confirmed compensated abort are separate reachable outcomes. `REVIEW_REQUIRED` is neither. Review may retain a hold or an unconfirmed release without making a false completion claim. A terminal state reached by violating a rule still counts as a terminal for analysis and does not count as a valid completion.

## Independent expected-outcome oracle

These outcomes were worked out before writing the warehouse adapter. Let `R` be reservation and `B+` or `B-` be confirmed courier success or rejection. `R B+` always yields `FULFILLED` with stock zero, an active hold, a booking, and no restock credit. Every recovery row begins `R B-`, with zero stock, an active hold, and no booking. On a recovery path, current stock equals the number of applied credits, and the hold is active exactly when there are zero credits. The booking remains absent.

For a retrying policy, the following exhausts the possible suffixes at the standard bounds. The first `A` ends the workflow. On a retry, the last observed result alone determines whether the workflow says `ABORTED` or requires review.

| Release history | Terminal state | Credits with declared same-key deduplication | Credits without deduplication or with a fresh retry key |
| --- | --- | ---: | ---: |
| `A` | `ABORTED` | 1 | 1 |
| `F A` or `T A` | `ABORTED` | 1 | 1 |
| `F F`, `F T`, `T F`, or `T T` | `REVIEW_REQUIRED` | 0 | 0 |
| `F L`, `T L`, `L F`, or `L T` | `REVIEW_REQUIRED` | 1 | 1 |
| `L A` | `ABORTED` | 1 | 2 |
| `L L` | `REVIEW_REQUIRED` | 1 | 2 |

The shortest duplicate witness is `R B- L A`, with credit counts `0 → 0 → 0 → 1 → 2` from the initial state. `R B- L L` also violates the duplicate invariant despite ending in review. Stable ordering is `A`, `F`, `T`, `L`. The repaired same-key policy cannot duplicate a credit. Both first-timeout worlds can reach a confirmed compensated abort on a subsequent acknowledgment. Some paths still need review after two faults.

For `stop-for-review`, `A` gives confirmed abort. `F` and `T` stop for review with an active hold and zero credits, and `L` stops for review with no active hold and one credit. This preserves the invariants in both provider alternatives. For `abort-on-failure`, `F` and `T` falsely claim abort with a residual hold, violating both abort rules. `L` falsely claims a confirmed abort with no residual hold, violating the acknowledgment rule alone. The shortest residual witness is `R B- F`.

Unknown deduplication with same-key retry yields a conditional duplicate finding in the non-deduplicating alternative. The declared alternative remains safe for the explored histories. A two-transition horizon leaves the compensation branch unexamined. A one-state cap reports incomplete analysis and cannot establish either terminal completion. With the declared provider, the last `T` and `L` after an initial `L` have identical future-independent evidence and external state, so merging those two terminal visits is valid. The two first-timeout states must remain distinguishable despite identical controller observations.
