# Declarative contract v1

A contract describes a finite, sequential workflow. The version is `schemaVersion: 1`. `id`, `facts`, `tools`, `start`, `steps`, `terminals`, `invariants`, and `bounds` are required. The authoritative structural schema and derived TypeScript types are in `src/contract-schema.ts`. `node src/cli.ts schema` emits the editor-readable JSON Schema. Run `node src/cli.ts validate CONTRACT.json` for structural and semantic validation. Validation never explores outcomes or invokes tools.

## State and tool behavior

- **Facts.** `bool` has a Boolean initial value. `counter` has an integer initial value and finite nonnegative `max`. A `historical: true` counter starts at zero and only accepts positive additions. History is never erased to make current state look safe.
- **Predicates.** A list is a conjunction. Tuples are `["eq", fact, literal]`, `["gte", counter, integer]`, and `["lte", counter, integer]`. Equality is typed and never coerces values. An invariant can compare `$observation` with a declared observation or `NONE`. A tool precondition can inspect external facts only. Routing uses observations and retry state only.
- **Write effects.** The finite operations are `["set", bool, boolean]` and `["add", counter, signedInteger]`. Each fact is updated at most once per list. Evaluate updates from pre-call facts and apply the list atomically. An enabled effect that exceeds a counter domain must produce an incomplete path diagnostic in the interpreter. It may not saturate the value or discard the outcome.
- **Outcomes and acknowledgments.** Each ordered outcome has a unique `id`, visible `observe` token, Boolean `apply`, and optional `fault`. `apply` describes the external effect. A response name, including `ACK`, has no built-in success meaning. Two outcomes may emit the same observation and disagree about the effect. `NONE` is reserved for initial observation. Apply and acknowledgment are never inferred from each other.
- **Invocation preconditions.** Check `requires` before enumerating any outcome, including a possible deduplicated retry. A reachable invocation with a false precondition is an applicability violation with no modeled effect. Authors must allow a legitimate retry explicitly. For example, warehouse release requires no courier booking and does not require the hold still to be active.
- **Fault accounting.** Each invocation is one transition and each outcome naming a fault pool spends one unit, even when deduplication suppresses the effect. A spent pool disables the tagged outcomes. Each write must have at least one untagged outcome. An untagged business rejection is still an outcome. In the warehouse fixture, booking rejection spends no release fault budget. Routing is total even for outcomes disabled by a particular bound.

## Identity, routing, and recovery

- **Operation owner.** Every write names a logical `operation`. An operation has one owner step that structurally dominates all forward references to it. All write sites sharing it use the same tool, key mode, and compensation target. The logical payload is fixed by that pairing. Use collision-free internal request keys based on the operation and key mode rather than concatenating authored identifiers. `same` preserves one key. `fresh` uses the base key on the first dispatch and a unique key from the operation-wide attempt ordinal thereafter. A write without `retry` uses `same`.
- **Deduplication.** The applying request records its scoped key and operation. `guaranteed` prevents any later applying outcome for that key from repeating the effect. Keep the chosen observation, including a lost reply. A non-applying outcome neither writes a key nor removes one from a previous attempt. `absent` applies effects on each applying request. Each `unknown` write tool contributes two provider alternatives, fixed for the full execution. A guarantee is an authored assumption for the whole modeled run.
- **Routing and retries.** `start` names a step. `on` and `retry.on` are disjoint and cover exactly the tool's distinct observations. A retry repeats the current write until `maxAttempts` including the first dispatch is exhausted, then takes `exhausted`. Probes have no automatic retry. All explicit step destinations form a DAG. Structural reachability and dominance use all explicit edges, independent of preconditions and budgets. Unused facts, tools, and fault pools are rejected.
- **Compensation.** `compensates` annotates an explicit write and names a distinct, dominating operation. The compensator has its own effects, possible outcomes, and identity. The link documents intent and creates no automatic rollback. A failed or ambiguous compensation stays visible to the controller and invariants.
- **Reconciliation.** A probe step uses `reconciles` to name a dominating write operation. An authoritative probe maps the operation's cumulative application record to `APPLIED` or `NOT_APPLIED`. With an optional `fault` pool, it admits an additional budgeted `UNKNOWN`. A probe with unknown certainty emits unbudgeted `UNKNOWN` only and cannot declare a fault pool. `NOT_APPLIED` is definitive only under the authored no-late-commit assumption. A forward write site may reuse the operation after the lookup. The probe measures historical application, not whether a current effect remains after compensation.
- **Terminal rules.** A terminal class is `success`, `compensated`, `review`, or `stopped`. A terminal is a classification rather than proof of completion. An invariant without `at` applies to every reached state, including the initial state. An invariant with `at` applies only at that terminal. The interpreter must preserve path-level violation history so a later good-looking terminal does not make an earlier unsafe path count as valid completion.

## Validation, ceilings, and reporting

Read at most 256 KiB of strict UTF-8 JSON. Reject a BOM, duplicate keys after decoding JSON escapes, malformed JSON, and container depth above 16. Paths use JSON Pointer, with the empty string for the root. Lexical diagnostics may include a zero-based offset in decoded UTF-16 code units. Identifiers and logical operation IDs have separate restricted ASCII patterns and lengths. Reserved prototype-related names are invalid. Tool, step, terminal, invariant, and fault references are data labels only. Reject unsupported keys, ranges, graph shapes, and guarantee expansion rather than silently dropping alternatives.

| Ceiling | Limit |
| --- | ---: |
| Facts, tools, steps, terminals, invariants | 32, 24, 64, 64, 64 respectively |
| Outcomes per write | 8 |
| Predicates per list, effects per list, named fault pools | 32 each |
| Unknown deduplication worlds | 16 total, or four unknown write tools |
| Attempts per write site and units per fault pool | 8 and 32 respectively |
| Transitions and distinct states per search | 32 and 10,000 respectively |
| Counter maxima and absolute integer literals | 1,000,000 each |

Outcomes and invariants preserve authored array order. The interpreter will use fixed alternative ordering and canonical map keys. Later reports must distinguish witnessed violations, conditional risks, coverage, and completion reachability. Horizon frontiers, resource cutoffs, and out-of-domain effects cannot grant a default CI pass. A valid contract gives no assurance that a real provider meets its assumptions.

The validated v1 fixtures encode the voucher and warehouse oracle scenarios. No semantic equivalence is claimed before differential verification. Concurrency, late effects, partial atomic updates, crashes, dynamic payloads, key expiry, and provider inconsistency remain outside v1.
