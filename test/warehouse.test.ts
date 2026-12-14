import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { analyzeVoucher, replayVoucher } from "../src/voucher.ts";
import { analyzeWarehouse, parseWarehouseModel, replayWarehouse, warehouseMachine } from "../src/warehouse.ts";
import type { WarehouseModel } from "../src/warehouse.ts";

const fixture = "fixtures/warehouse.json";
const base = parseWarehouseModel(JSON.parse(readFileSync(fixture, "utf8")));
const repaired = { ...base, releaseDeduplication: "declared" } as const;
const unknown = { ...base, releaseDeduplication: "unknown" } as const;
const abort = { ...repaired, recovery: "abort-on-failure" } as const;

const release = {
  A: "ACK_APPLIED",
  F: "REJECTED_NO_EFFECT",
  T: "TIMEOUT_NO_EFFECT",
  L: "TIMEOUT_APPLIED",
} as const;
type Symbol = keyof typeof release;

// Hand-derived fixture expectations from docs/warehouse-experiment.md.
const oracle = [
  ["A", "ABORTED", 1, 1],
  ["FA", "ABORTED", 1, 1], ["TA", "ABORTED", 1, 1],
  ["FF", "REVIEW_REQUIRED", 0, 0], ["FT", "REVIEW_REQUIRED", 0, 0],
  ["TF", "REVIEW_REQUIRED", 0, 0], ["TT", "REVIEW_REQUIRED", 0, 0],
  ["FL", "REVIEW_REQUIRED", 1, 1], ["TL", "REVIEW_REQUIRED", 1, 1],
  ["LF", "REVIEW_REQUIRED", 1, 1], ["LT", "REVIEW_REQUIRED", 1, 1],
  ["LA", "ABORTED", 1, 2], ["LL", "REVIEW_REQUIRED", 1, 2],
] as const;
const observation = { A: "RELEASE_ACK", F: "RELEASE_REJECTED", T: "RELEASE_TIMEOUT", L: "RELEASE_TIMEOUT" };

function witnessFor(model: WarehouseModel) {
  const witness = analyzeWarehouse(model).safety.counterexample;
  assert.ok(witness);
  return witness;
}

function follow(model: WarehouseModel, booking: string, sequence = "", provider = model.releaseDeduplication) {
  const machine = warehouseMachine(model);
  const initial = machine.initial.find((candidate) => candidate.world.provider === provider);
  assert.ok(initial);
  let state = initial;
  const ids = ["reserve", `book/${booking}`, ...[...sequence].map((symbol, index) =>
    `release/${index + 1}/${release[symbol as Symbol]}`)];
  for (const id of ids) {
    const next = machine.successors(state).find((transition) => transition.id === id);
    assert.ok(next, id);
    state = next.state;
  }
  return state;
}

test("warehouse normal path fulfills with a booking, inventory held, and no restock history", () => {
  const fulfilled = follow(base, "ACK");
  assert.equal(fulfilled.controller.phase, "FULFILLED");
  assert.equal(fulfilled.controller.observation, "BOOKING_ACK");
  assert.deepEqual(fulfilled.world, { provider: "absent", available: 0, reservationActive: true, courierBooked: true });
  assert.deepEqual(fulfilled.history.restockKeys, []);
  assert.equal(analyzeWarehouse(base).completion.fulfillment, "reachable");
});

test("all retry histories and the explorer's terminal projection match the prewritten oracle", () => {
  for (const model of [base, repaired, unknown, { ...repaired, recovery: "fresh-key" } as const]) {
    const machine = warehouseMachine(model);
    const expected = new Set<string>();
    for (const { world: { provider } } of machine.initial) {
      expected.add(JSON.stringify([provider, null, "FULFILLED", "BOOKING_ACK", 0, 0, true, true, 0]));
      for (const [history, outcome, keyedCredits, unguardedCredits] of oracle) {
        const credits = provider === "declared" && model.recovery === "same-key" ? keyedCredits : unguardedCredits;
        const last = history.at(-1) as Symbol;
        const first = history[0] as Symbol;
        const state = follow(model, "REJECTED_NO_EFFECT", history, provider);
        const actual = [provider, state.analysis.firstReleaseOutcome, state.controller.phase,
          state.controller.observation, state.controller.releaseAttempts, state.world.available,
          state.world.reservationActive, state.world.courierBooked, state.history.restockKeys.length];
        const row = [provider, release[first], outcome, observation[last], history.length, credits, credits === 0, false, credits];
        assert.deepEqual(actual, row, `${model.recovery}/${provider}/${history}`);
        assert.deepEqual(machine.violations(state), credits === 2 ? ["NO_DUPLICATE_RESTOCK"] : []);
        expected.add(JSON.stringify(row));
      }
    }
    const result = analyzeWarehouse(model);
    const reached = result.completion.terminals.map((t) => JSON.stringify([
      t.provider, t.firstReleaseOutcome, t.outcome, t.observation, t.attempts, t.available,
      t.reservationActive, t.courierBooked, t.restockCredits,
    ]));
    assert.deepEqual(reached.sort(), [...expected].sort());
  }
});

test("release acknowledgment confirms a compensated abort; exhausted failures require review", () => {
  const released = follow(repaired, "REJECTED_NO_EFFECT", "A");
  assert.equal(released.controller.phase, "ABORTED");
  assert.equal(released.world.reservationActive, false);
  assert.equal(released.world.available, 1);
  const failed = follow(repaired, "REJECTED_NO_EFFECT", "FF");
  assert.equal(failed.controller.phase, "REVIEW_REQUIRED");
  assert.equal(failed.world.reservationActive, true);
  assert.equal(failed.history.restockKeys.length, 0);
  const ambiguous = follow(repaired, "REJECTED_NO_EFFECT", "LF");
  assert.equal(ambiguous.controller.phase, "REVIEW_REQUIRED");
  assert.equal(ambiguous.world.reservationActive, false);
  assert.equal(ambiguous.history.restockKeys.length, 1);
});

test("first timeout observations match despite distinct worlds; equivalent terminal paths converge", () => {
  const machine = warehouseMachine(repaired);
  const before = follow(repaired, "REJECTED_NO_EFFECT", "T");
  const after = follow(repaired, "REJECTED_NO_EFFECT", "L");
  assert.deepEqual(before.controller, after.controller);
  assert.notEqual(machine.key(before), machine.key(after));
  assert.equal(before.world.reservationActive, true);
  assert.equal(after.world.reservationActive, false);
  assert.equal(machine.key(follow(repaired, "REJECTED_NO_EFFECT", "LT")),
    machine.key(follow(repaired, "REJECTED_NO_EFFECT", "LL")));
  assert.equal(analyzeWarehouse(repaired).search.deduplicatedTransitions, 1);
});

test("unsafe release retry discovers the shortest duplicate-credit witness and survives replay", () => {
  const result = analyzeWarehouse(base);
  const witness = witnessFor(base);
  assert.equal(result.safety.status, "violation");
  assert.equal(witness.invariant, "NO_DUPLICATE_RESTOCK");
  assert.deepEqual(witness.trace.steps.map(({ transition }) => transition), [
    "reserve", "book/REJECTED_NO_EFFECT", "release/1/TIMEOUT_APPLIED", "release/2/ACK_APPLIED",
  ]);
  assert.deepEqual(witness.trace.steps.map(({ state }) => state.history.restockKeys.length), [0, 0, 1, 2]);
  assert.equal(witness.trace.steps[2].state.controller.observation, "RELEASE_TIMEOUT");
  assert.equal(replayWarehouse(base, witness).status, "reproduced");
  const limitedHorizon = analyzeWarehouse({ ...base, bounds: { ...base.bounds, maxTransitions: 3 } });
  assert.equal(limitedHorizon.safety.counterexample, null);
  assert.equal(limitedHorizon.search.horizonFrontier, 3);
});

test("unsafe abort leaves a residual hold, or falsely claims an unacknowledged release", () => {
  const result = analyzeWarehouse(abort);
  const witness = witnessFor(abort);
  assert.equal(result.safety.status, "violation");
  assert.equal(witness.invariant, "ABORT_WITHOUT_RESIDUAL_EFFECTS");
  assert.deepEqual(witness.trace.steps.map(({ transition }) => transition), [
    "reserve", "book/REJECTED_NO_EFFECT", "release/1/REJECTED_NO_EFFECT",
  ]);
  const failure = witness.trace.steps.at(-1)?.state;
  assert.equal(failure?.controller.phase, "ABORTED");
  assert.equal(failure?.world.reservationActive, true);
  const lost = result.completion.terminals.find((t) => t.firstReleaseOutcome === "TIMEOUT_APPLIED");
  assert.deepEqual(lost?.violations, ["ABORT_REQUIRES_RELEASE_ACK"]);
  assert.equal(lost?.reservationActive, false);
  assert.equal(result.completion.compensatedAbort, "reachable"); // The acknowledged path remains valid.
  assert.equal(replayWarehouse(abort, witness).status, "reproduced");
});

test("same-key repair passes the bounded check and both first-timeout paths can recover", () => {
  const result = analyzeWarehouse(repaired);
  assert.equal(result.safety.status, "pass-within-bounds");
  assert.equal(result.safety.counterexample, null);
  assert.equal(result.search.horizonFrontier, 0);
  assert.equal(result.completion.compensatedAbort, "reachable");
  for (const outcome of ["TIMEOUT_NO_EFFECT", "TIMEOUT_APPLIED"]) {
    const completions = result.completion.terminals.filter((t) => t.firstReleaseOutcome === outcome && t.outcome === "ABORTED");
    assert.equal(completions.length, 1);
    assert.equal(completions[0].restockCredits, 1);
    assert.deepEqual(completions[0].violations, []);
  }
  assert.ok(result.completion.terminals.some(({ outcome }) => outcome === "REVIEW_REQUIRED"));
});

test("fresh keys defeat deduplication, while an unknown guarantee exposes conditional risk", () => {
  const fresh = { ...repaired, recovery: "fresh-key" } as const;
  assert.equal(analyzeWarehouse(fresh).safety.status, "violation");
  assert.deepEqual(witnessFor(fresh).trace.steps.at(-1)?.state.history.restockKeys, ["release:W-21", "release:W-21:2"]);
  const conditional = analyzeWarehouse(unknown);
  assert.equal(conditional.safety.status, "conditional-risk");
  assert.deepEqual(conditional.safety.failingProviders, ["absent"]);
  const witness = witnessFor(unknown);
  assert.equal(witness.basis, "modeled-alternative");
  assert.equal(witness.trace.initial.world.provider, "absent");
  assert.equal(replayWarehouse(unknown, witness).status, "reproduced");
});

test("stop for review does not claim compensation from either timeout under unknown guarantees", () => {
  const result = analyzeWarehouse({ ...unknown, recovery: "stop-for-review" });
  assert.equal(result.safety.status, "pass-within-bounds");
  const recovery = result.completion.terminals.filter((t) => t.firstReleaseOutcome !== null);
  assert.equal(recovery.length, 8);
  for (const terminal of recovery) {
    const acknowledged = terminal.firstReleaseOutcome === "ACK_APPLIED";
    const applied = acknowledged || terminal.firstReleaseOutcome === "TIMEOUT_APPLIED";
    assert.equal(terminal.outcome, acknowledged ? "ABORTED" : "REVIEW_REQUIRED");
    assert.equal(terminal.reservationActive, !applied);
    assert.equal(terminal.restockCredits, applied ? 1 : 0);
  }
});

test("small warehouse bounds distinguish incomplete search, horizon, and attempt exhaustion", () => {
  const capped = analyzeWarehouse({ ...repaired, bounds: { ...base.bounds, maxStates: 1 } });
  assert.equal(capped.search.stateLimitReached, true);
  assert.equal(capped.safety.status, "incomplete");
  assert.equal(capped.completion.fulfillment, "undetermined");
  assert.equal(capped.completion.compensatedAbort, "undetermined");
  const cappedUnknown = analyzeWarehouse({ ...unknown, bounds: { ...base.bounds, maxStates: 1 } });
  assert.equal(cappedUnknown.safety.status, "incomplete");
  assert.deepEqual(cappedUnknown.safety.failingProviders, []);

  const horizon = analyzeWarehouse({ ...repaired, bounds: { ...base.bounds, maxTransitions: 2 } });
  assert.equal(horizon.search.horizonFrontier, 1);
  assert.equal(horizon.completion.fulfillment, "reachable");
  assert.equal(horizon.completion.compensatedAbort, "not-reached-within-bounds");

  const oneAttempt = analyzeWarehouse({ ...repaired, bounds: { ...base.bounds, maxReleaseAttempts: 1, maxReleaseFaults: 1 } });
  assert.equal(oneAttempt.completion.terminals.filter((item) => item.outcome === "REVIEW_REQUIRED").length, 3);
  const noFaults = analyzeWarehouse({ ...repaired, bounds: { ...base.bounds, maxReleaseFaults: 0 } });
  assert.deepEqual(noFaults.completion.terminals.map(({ outcome }) => outcome), ["FULFILLED", "ABORTED"]);
});

test("warehouse evidence is deterministic and rejects edits and mismatched models", () => {
  const serialized = JSON.stringify(analyzeWarehouse(base));
  for (let run = 0; run < 8; run++) assert.equal(JSON.stringify(analyzeWarehouse(base)), serialized);
  const reordered = Object.fromEntries(Object.entries(base).reverse());
  assert.equal(JSON.stringify(analyzeWarehouse(reordered)), serialized);

  const witness = witnessFor(base);
  const edited = structuredClone(witness);
  edited.trace.steps[2].state.world.available = 0;
  assert.throws(() => replayWarehouse(base, edited), /does not reproduce transition 3/);
  assert.throws(() => replayWarehouse(repaired, witness), /mismatched model/);
  assert.throws(() => replayWarehouse(base, { ...witness, checksum: "edited" }), /checksum/);
  assert.throws(() => replayWarehouse(base, { ...witness, invariant: "ABORT_WITHOUT_RESIDUAL_EFFECTS" }), /does not violate/);
});

test("shared CLI exports and replays warehouse evidence while preserving the original voucher artifact", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "agentpreflight-warehouse-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "witness.json");
  const analyze = spawnSync(process.execPath, ["src/cli.ts", "analyze", fixture, "--export", path], { encoding: "utf8" });
  assert.equal(analyze.status, 1, analyze.stderr);
  const witness = JSON.parse(readFileSync(path, "utf8"));
  const replay = spawnSync(process.execPath, ["src/cli.ts", "replay", fixture, path], { encoding: "utf8" });
  assert.equal(replay.status, 0, replay.stderr);
  assert.deepEqual(JSON.parse(replay.stdout), { status: "reproduced", counterexample: witness });

  const voucherModel = JSON.parse(readFileSync("fixtures/voucher.json", "utf8"));
  const voucherWitness = readFileSync("docs/evidence/voucher-counterexample.json", "utf8");
  assert.equal(`${JSON.stringify(analyzeVoucher(voucherModel).safety.counterexample, null, 2)}\n`, voucherWitness);
  assert.equal(replayVoucher(voucherModel, JSON.parse(voucherWitness)).status, "reproduced");
  assert.throws(() => replayWarehouse(base, JSON.parse(voucherWitness)), /mismatched model/);
});

test("warehouse model validation rejects unknown policies, skipped guarantees, and invalid bounds", () => {
  assert.throws(() => analyzeWarehouse({ ...base, recovery: "skip" }), /recovery/);
  const { releaseDeduplication: _guarantee, ...noGuarantee } = base;
  assert.throws(() => analyzeWarehouse(noGuarantee), /documented fields/);
  assert.throws(() => analyzeWarehouse({ ...base, bounds: { ...base.bounds, maxReleaseFaults: 3 } }), /maxReleaseFaults/);
});
