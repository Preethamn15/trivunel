import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { explore } from "../src/explorer.ts";
import { analyzeVoucher, parseVoucherModel, replayVoucher, voucherMachine } from "../src/voucher.ts";
import type { VoucherModel } from "../src/voucher.ts";

const model = parseVoucherModel(JSON.parse(readFileSync(new URL("../fixtures/voucher.json", import.meta.url), "utf8")));
const repaired = { ...model, deduplication: "declared" } as const;
const unknown = { ...model, deduplication: "unknown" } as const;

function terminalSummary(input: VoucherModel) {
  return analyzeVoucher(input).completion.terminals.map(({ provider, firstOutcome, outcome, voucherCount }) =>
    [provider, firstOutcome, outcome, voucherCount]);
}

function counterexample(input = model) {
  const witness = analyzeVoucher(input).safety.counterexample;
  assert.ok(witness);
  return witness;
}

test("a normal run prepares and completes with one acknowledged issuance", () => {
  const machine = voucherMachine(model);
  const [prepare] = machine.successors(machine.initial[0]);
  const acknowledged = machine.successors(prepare.state).find(({ id }) => id === "issue/1/ACK_APPLIED");
  assert.equal(prepare.id, "prepare");
  assert.ok(acknowledged);
  assert.equal(acknowledged.state.controller.observation, "ACK");
  assert.deepEqual(acknowledged.state.world.issuedKeys, ["voucher:O-17"]);
  assert.equal(machine.terminal(acknowledged.state), "COMPLETE");
  assert.deepEqual(machine.violations(acknowledged.state), []);
  assert.equal(analyzeVoucher(model).completion.reachability, "reachable");
});

test("a lost acknowledgement observes a timeout after a voucher is issued", () => {
  const [, lost] = counterexample().trace.steps;
  assert.equal(lost.transition, "issue/1/TIMEOUT_APPLIED");
  assert.equal(lost.state.controller.observation, "TIMEOUT");
  assert.equal(lost.state.controller.phase, "ISSUE");
  assert.deepEqual(lost.state.world.issuedKeys, ["voucher:O-17"]);
});

test("blind retry produces the oracle's shortest duplicate witness", () => {
  const result = analyzeVoucher(model);
  const witness = counterexample();
  assert.equal(result.safety.status, "violation");
  assert.equal(witness.invariant, "AT_MOST_ONE_VOUCHER");
  assert.deepEqual(witness.trace.steps.map(({ transition }) => transition),
    ["prepare", "issue/1/TIMEOUT_APPLIED", "issue/2/ACK_APPLIED"]);
  assert.deepEqual(witness.trace.steps.map(({ state }) => state.world.issuedKeys.length), [0, 1, 2]);
  assert.deepEqual(terminalSummary(model), [
    ["absent", "ACK_APPLIED", "COMPLETE", 1],
    ["absent", "TIMEOUT_NO_EFFECT", "COMPLETE", 1],
    ["absent", "TIMEOUT_APPLIED", "COMPLETE", 2],
  ]);
});

test("declared same-key deduplication completes after either timeout without duplication", () => {
  const result = analyzeVoucher(repaired);
  assert.equal(result.safety.status, "pass-within-bounds");
  assert.equal(result.safety.counterexample, null);
  assert.equal(result.search.horizonFrontier, 0);
  assert.deepEqual(terminalSummary(repaired), [
    ["declared", "ACK_APPLIED", "COMPLETE", 1],
    ["declared", "TIMEOUT_NO_EFFECT", "COMPLETE", 1],
    ["declared", "TIMEOUT_APPLIED", "COMPLETE", 1],
  ]);
  assert.equal(result.completion.terminals.every(({ violations }) => violations.length === 0), true);
});

test("a timeout before any effect and a lost acknowledgement look identical to the controller", () => {
  const machine = voucherMachine(repaired);
  const [prepare] = machine.successors(machine.initial[0]);
  const [, beforeEffect, afterEffect] = machine.successors(prepare.state);
  assert.equal(beforeEffect.id, "issue/1/TIMEOUT_NO_EFFECT");
  assert.deepEqual(beforeEffect.state.controller, afterEffect.state.controller);
  assert.equal(beforeEffect.state.world.issuedKeys.length, 0);
  assert.equal(afterEffect.state.world.issuedKeys.length, 1);
  const [retry] = machine.successors(beforeEffect.state);
  assert.equal(retry.id, "issue/2/ACK_APPLIED");
  assert.equal(retry.state.world.issuedKeys.length, 1);
});

test("unknown deduplication produces a conditional risk and explores both fixed provider behaviors", () => {
  const result = analyzeVoucher(unknown);
  assert.equal(result.safety.status, "conditional-risk");
  assert.deepEqual(result.safety.failingProviders, ["absent"]);
  const witness = counterexample(unknown);
  assert.equal(witness.basis, "modeled-alternative");
  assert.equal(witness.trace.initial.world.provider, "absent");
  assert.deepEqual(terminalSummary(unknown).filter(([, first]) => first === "TIMEOUT_APPLIED"), [
    ["declared", "TIMEOUT_APPLIED", "COMPLETE", 1],
    ["absent", "TIMEOUT_APPLIED", "COMPLETE", 2],
  ]);
  assert.equal(replayVoucher(unknown, witness).status, "reproduced");
});

test("stop-for-review preserves safety but does not complete either timeout path", () => {
  const stopped = { ...unknown, retry: "stop-for-review" } as const;
  assert.equal(analyzeVoucher(stopped).safety.status, "pass-within-bounds");
  const terminals = terminalSummary(stopped);
  assert.equal(terminals.length, 6);
  assert.equal(terminals.filter(([, , outcome]) => outcome === "COMPLETE").length, 2);
  assert.deepEqual(terminals.filter(([, first]) => first !== "ACK_APPLIED"), [
    ["declared", "TIMEOUT_NO_EFFECT", "REVIEW_REQUIRED", 0],
    ["declared", "TIMEOUT_APPLIED", "REVIEW_REQUIRED", 1],
    ["absent", "TIMEOUT_NO_EFFECT", "REVIEW_REQUIRED", 0],
    ["absent", "TIMEOUT_APPLIED", "REVIEW_REQUIRED", 1],
  ]);
});

test("a fresh retry key defeats declared deduplication", () => {
  const fresh = { ...repaired, retry: "fresh-key" } as const;
  assert.equal(analyzeVoucher(fresh).safety.status, "violation");
  assert.deepEqual(counterexample(fresh).trace.steps.at(-1)?.state.world.issuedKeys,
    ["voucher:O-17", "voucher:O-17:2"]);
  const unknownFresh = analyzeVoucher({ ...fresh, deduplication: "unknown" });
  assert.equal(unknownFresh.safety.status, "violation");
  assert.deepEqual(unknownFresh.safety.failingProviders, ["declared", "absent"]);
});

test("one-state cap reports incomplete safety and undetermined completion", () => {
  const limited = analyzeVoucher({ ...repaired, bounds: { ...model.bounds, maxStates: 1 } });
  assert.equal(limited.search.statesExplored, 1);
  assert.equal(limited.search.stateLimitReached, true);
  assert.equal(limited.safety.status, "incomplete");
  assert.equal(limited.completion.reachability, "undetermined");
});

test("transition, attempt, and fault bounds restrict enabled paths", () => {
  const horizon = analyzeVoucher({ ...model, bounds: { ...model.bounds, maxTransitions: 2 } });
  assert.equal(horizon.search.horizonFrontier, 2);
  assert.equal(horizon.safety.status, "pass-within-bounds");
  assert.equal(horizon.safety.counterexample, null);

  const oneAttempt = analyzeVoucher({ ...model, bounds: { ...model.bounds, maxAttempts: 1 } });
  assert.equal(oneAttempt.completion.terminals.every(({ attempts }) => attempts === 1), true);
  assert.equal(oneAttempt.completion.terminals.filter(({ outcome }) => outcome === "REVIEW_REQUIRED").length, 2);

  const noFault = analyzeVoucher({ ...model, bounds: { ...model.bounds, maxFaults: 0 } });
  assert.deepEqual(noFault.completion.terminals.map(({ firstOutcome }) => firstOutcome), ["ACK_APPLIED"]);
});

test("repeated analysis and reordered input produce byte-identical results", () => {
  const first = JSON.stringify(analyzeVoucher(model));
  for (let run = 0; run < 8; run++) assert.equal(JSON.stringify(analyzeVoucher(model)), first);
  const reordered = Object.fromEntries(Object.entries(model).reverse());
  assert.equal(JSON.stringify(analyzeVoucher(reordered)), first);
});

test("generic exploration deduplicates convergent paths and retains the shortest witness", () => {
  const graph = { start: ["next", "failed"], next: ["failed"], failed: [] } as const;
  type State = keyof typeof graph;
  const result = explore({
    initial: ["start"] as State[],
    key: (state) => state,
    successors: (state) => graph[state].map((target) => ({ id: `${state}/${target}`, state: target })),
    terminal: (state) => state === "failed" ? "done" : null,
    violations: (state) => state === "failed" ? ["FAILED"] : [],
  }, { maxTransitions: 3, maxStates: 10 });
  assert.equal(result.search.statesExplored, 3);
  assert.equal(result.search.deduplicatedTransitions, 1);
  assert.deepEqual(result.findings[0].trace.steps, [{ transition: "start/failed", state: "failed" }]);
});

test("CLI exports and replays a counterexample, rejects edited steps and preserves existing exports", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "agentpreflight-test-"));
  context.after(() => rmSync(directory, { recursive: true }));
  const path = join(directory, "witness.json");
  const original = "fixtures/voucher.json";
  const exported = spawnSync(process.execPath, ["src/cli.ts", "analyze", original, "--export", path], { encoding: "utf8" });
  assert.equal(exported.status, 1, exported.stderr);
  const bytes = readFileSync(path, "utf8");
  const witness = JSON.parse(bytes);
  assert.deepEqual(witness, JSON.parse(exported.stdout).safety.counterexample);

  const replay = spawnSync(process.execPath, ["src/cli.ts", "replay", original, path], { encoding: "utf8" });
  assert.equal(replay.status, 0, replay.stderr);
  assert.deepEqual(JSON.parse(replay.stdout), { status: "reproduced", counterexample: witness });

  const overwrite = spawnSync(process.execPath, ["src/cli.ts", "analyze", original, "--export", path], { encoding: "utf8" });
  assert.equal(overwrite.status, 2);
  assert.equal(readFileSync(path, "utf8"), bytes);

  witness.trace.steps[1].transition = "issue/1/TIMEOUT_NO_EFFECT";
  const tamperedPath = join(directory, "tampered.json");
  writeFileSync(tamperedPath, JSON.stringify(witness));
  const rejected = spawnSync(process.execPath, ["src/cli.ts", "replay", original, tamperedPath], { encoding: "utf8" });
  assert.equal(rejected.status, 2);
  assert.match(rejected.stderr, /does not reproduce transition 2/);
});

test("replay rejects the wrong model, invalid metadata, and tampered world state", () => {
  const original = counterexample();
  assert.throws(() => replayVoucher(repaired, original), /mismatched model/);
  assert.throws(() => replayVoucher(model, { ...original, checksum: "edited" }), /checksum/);
  assert.throws(() => replayVoucher(model, { ...original, invariant: "missing" }), /does not violate/);

  const tampered = structuredClone(original);
  tampered.trace.steps[1].state.world.issuedKeys = [];
  assert.throws(() => replayVoucher(model, tampered), /does not reproduce transition 2/);
  const nonviolating = { ...original, trace: { ...original.trace, steps: original.trace.steps.slice(0, 2) } };
  assert.throws(() => replayVoucher(model, nonviolating), /does not violate/);
  assert.throws(() => replayVoucher(model, { ...original, trace: "invalid" }), /Invalid witness/);
});

test("model validation rejects invalid guarantees, additional fields, and out-of-range bounds", () => {
  assert.throws(() => analyzeVoucher({ ...model, deduplication: true }), /deduplication/);
  assert.throws(() => analyzeVoucher({ ...model, extra: "ignored?" }), /documented fields/);
  assert.throws(() => analyzeVoucher({ ...model, bounds: { ...model.bounds, maxStates: 10_001 } }), /maxStates/);
});
