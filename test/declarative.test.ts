import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { validateContract } from "../src/contract.ts";
import { analyzeDeclarative, replayDeclarative } from "../src/declarative.ts";
import { explore } from "../src/explorer.ts";
import { compileContract } from "../src/interpreter.ts";
import type { InterpretedState } from "../src/interpreter.ts";

const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const fixture = (name: string) => readFileSync(new URL(`../fixtures/contracts/${name}.json`, import.meta.url));
// Plain JSON makes it possible to construct invalid-input and policy controls.
const edit = (name: string) => JSON.parse(fixture(name).toString());

function compile(input: Uint8Array) {
  const result = validateContract(input);
  assert.ok(result.ok, JSON.stringify(result));
  return compileContract(result.contract);
}

function follow(machine: ReturnType<typeof compile>, initial: InterpretedState, ...ids: string[]) {
  let state = initial;
  for (const id of ids) {
    const successor = machine.successors(state).find((transition) => transition.id === id);
    assert.ok(successor, `Enabled transition: ${id}`);
    state = successor.state;
  }
  return state;
}

const prepared = "prepare/outcome/PREPARED";
const noVoucher = "issue/outcome/TIMEOUT_NO_EFFECT";
const lostVoucher = "issue/outcome/TIMEOUT_APPLIED";
const acknowledgedVoucher = "issue/outcome/ACK_APPLIED";
const courierReject = ["reserve/outcome/RESERVED", "book/outcome/REJECTED_NO_EFFECT"];

test("warehouse compiles typed current and historical facts, a controller, and a separate fault budget", () => {
  const machine = compile(fixture("warehouse-repaired"));
  assert.deepEqual(machine.worlds, [{ id: "world-1", guarantees: {} }]);
  assert.deepEqual(machine.initial[0], {
    assumptionWorld: "world-1",
    world: { facts: { available: 1, courierBooked: false, holdActive: false }, history: { restockCredits: 0 }, appliedOperations: [], appliedRequests: [] },
    controller: { position: { kind: "step", id: "reserve", attempts: 0 }, observation: "NONE", operationAttempts: {} },
    remainingFaults: { release: 2 },
    hasViolation: false,
  });
  const fulfilled = follow(machine, machine.initial[0], "reserve/outcome/RESERVED", "book/outcome/ACK");
  assert.equal(machine.terminal(fulfilled), "success");
  assert.deepEqual(fulfilled.world.facts, { available: 0, courierBooked: true, holdActive: true });
  assert.deepEqual(machine.violations(fulfilled), []);
});

test("both voucher timeouts have the same controller state and different external effects", () => {
  const machine = compile(fixture("voucher-repaired"));
  const before = follow(machine, machine.initial[0], prepared, noVoucher);
  const after = follow(machine, machine.initial[0], prepared, lostVoucher);
  assert.deepEqual(before.controller, after.controller);
  assert.equal(before.controller.observation, "TIMEOUT");
  assert.deepEqual(before.remainingFaults, { issue: 0 });
  assert.deepEqual(after.remainingFaults, { issue: 0 });
  assert.deepEqual([before.world.history.issued, after.world.history.issued], [0, 1]);
  assert.notEqual(machine.key(before), machine.key(after));
  assert.deepEqual(machine.successors(before).map(({ id }) => id), [acknowledgedVoucher]);
  assert.deepEqual(machine.successors(after).map(({ id }) => id), [acknowledgedVoucher]);
});

test("same-key retry completes both voucher timeout histories and deduplicates their converging states", () => {
  const machine = compile(fixture("voucher-repaired"));
  const before = follow(machine, machine.initial[0], prepared, noVoucher, acknowledgedVoucher);
  const after = follow(machine, machine.initial[0], prepared, lostVoucher, acknowledgedVoucher);
  assert.equal(machine.terminal(before), "success");
  assert.equal(after.controller.operationAttempts["voucher:O-17"], 2);
  assert.equal(before.world.history.issued, 1);
  assert.equal(after.world.history.issued, 1);
  assert.deepEqual(after.world.appliedRequests.filter((key) => key.includes("voucher:O-17")), ['["voucher:O-17",1]']);
  assert.equal(machine.key(before), machine.key(after));
  const result = analyzeDeclarative(fixture("voucher-repaired"));
  assert.equal(result.coverage.deduplicatedTransitions, 1);
  assert.equal(result.completion[0].terminals.find(({ terminal }) => terminal === "complete")?.validCompletion, true);
});

test("warehouse booking rejection costs no release fault; a deduplicated lost reply still costs one", () => {
  const machine = compile(fixture("warehouse-repaired"));
  const rejected = follow(machine, machine.initial[0], ...courierReject);
  assert.deepEqual(rejected.remainingFaults, { release: 2 });
  const afterLoss = follow(machine, rejected, "release/outcome/TIMEOUT_APPLIED");
  const nextLoss = follow(machine, afterLoss, "release/outcome/TIMEOUT_APPLIED");
  assert.equal(nextLoss.controller.observation, "RELEASE_TIMEOUT");
  assert.equal(nextLoss.remainingFaults.release, 0);
  assert.equal(nextLoss.controller.operationAttempts["release:W-21"], 2);
  assert.equal(nextLoss.world.history.restockCredits, 1);
  assert.equal(machine.terminal(nextLoss), "review");
});

test("acknowledged warehouse compensation clears the hold without erasing the reservation history", () => {
  const machine = compile(fixture("warehouse-repaired"));
  for (const first of ["TIMEOUT_NO_EFFECT", "TIMEOUT_APPLIED"]) {
    const state = follow(machine, machine.initial[0], ...courierReject, `release/outcome/${first}`, "release/outcome/ACK_APPLIED");
    assert.equal(machine.terminal(state), "compensated");
    assert.deepEqual(state.world.facts, { available: 1, courierBooked: false, holdActive: false });
    assert.deepEqual(state.world.history, { restockCredits: 1 });
    assert.deepEqual(state.world.appliedOperations, ["hold:W-21", "release:W-21"]);
    assert.equal(state.hasViolation, false);
  }
});

test("an unknown tool guarantee stays fixed for every retry in its assumption world", () => {
  const machine = compile(fixture("voucher-unknown"));
  const terminal = machine.initial.map((state) => follow(machine, state, prepared, lostVoucher, acknowledgedVoucher));
  assert.deepEqual(machine.worlds, [
    { id: "world-1", guarantees: { issueVoucher: "guaranteed" } },
    { id: "world-2", guarantees: { issueVoucher: "absent" } },
  ]);
  assert.deepEqual(terminal.map((state) => [state.assumptionWorld, state.world.history.issued]), [["world-1", 1], ["world-2", 2]]);
  const report = analyzeDeclarative(fixture("voucher-unknown"));
  assert.equal(report.safety.status, "conditional-risk");
  assert.deepEqual(report.safety.findings[0].worlds, ["world-2"]);
  assert.equal(report.safety.counterexample?.proof.trace.initial.assumptionWorld, "world-2");
});

test("two unknown write tools form four fixed assumptions, not a choice on each invocation", () => {
  const contract = edit("voucher-unknown");
  contract.tools.prepareOrder.deduplication = "unknown";
  const machine = compile(bytes(contract));
  assert.deepEqual(machine.worlds.map(({ guarantees }) => guarantees), [
    { issueVoucher: "guaranteed", prepareOrder: "guaranteed" },
    { issueVoucher: "guaranteed", prepareOrder: "absent" },
    { issueVoucher: "absent", prepareOrder: "guaranteed" },
    { issueVoucher: "absent", prepareOrder: "absent" },
  ]);
  const report = analyzeDeclarative(bytes(contract));
  assert.deepEqual(report.safety.findings[0].worlds, ["world-3", "world-4"]);
});

test("different rules can fail in each world while the overall workflow has a violation in every world", () => {
  const model = edit("voucher-unknown");
  model.tools.issueVoucher.outcomes = [{ id: "ACK", observe: "ACK", apply: true }];
  model.steps.issue.retry = { on: ["ACK"], maxAttempts: 2, key: "same", exhausted: "complete" };
  model.steps.issue.on = {};
  delete model.terminals.review;
  delete model.bounds.faults.issue;
  model.invariants = [
    { id: "EXACTLY_ONE", at: "complete", require: [["eq", "issued", 1]] },
    { id: "EXACTLY_TWO", at: "complete", require: [["eq", "issued", 2]] },
  ];
  const report = analyzeDeclarative(bytes(model));
  assert.equal(report.safety.status, "violation");
  assert.deepEqual(report.safety.findings, [
    { rule: "invariant/EXACTLY_TWO", classification: "conditional-risk", worlds: ["world-1"], shortestTransitions: 3 },
    { rule: "invariant/EXACTLY_ONE", classification: "conditional-risk", worlds: ["world-2"], shortestTransitions: 3 },
  ]);
});

function withProbe(key = "same") {
  const model = edit("voucher-repaired");
  const original = model.steps.issue;
  original.retry = { on: ["TIMEOUT"], maxAttempts: 1, key, exhausted: "lookup" };
  model.tools.lookupTool = { kind: "probe", certainty: "authoritative", fault: "lookup" };
  model.bounds.faults.lookup = 1;
  model.steps.lookup = { tool: "lookupTool", reconciles: "voucher:O-17", on: {
    APPLIED: "verified", NOT_APPLIED: "issueAgain", UNKNOWN: "review",
  } };
  model.steps.issueAgain = { ...original, retry: { ...original.retry, exhausted: "review" } };
  model.terminals.verified = "success";
  model.invariants.push({ id: "VERIFIED_APPLIED", at: "verified", require: [["eq", "$observation", "APPLIED"], ["gte", "issued", 1]] });
  return model;
}

test("an authoritative probe resolves either timeout and its unavailable result spends only its own pool", () => {
  const machine = compile(bytes(withProbe()));
  const applied = follow(machine, machine.initial[0], prepared, lostVoucher, "lookup/probe/APPLIED");
  assert.equal(machine.terminal(applied), "success");
  assert.equal(applied.controller.observation, "APPLIED");
  assert.equal(applied.world.history.issued, 1);
  assert.equal(applied.controller.operationAttempts["voucher:O-17"], 1);
  const absent = follow(machine, machine.initial[0], prepared, noVoucher, "lookup/probe/NOT_APPLIED", "issueAgain/outcome/ACK_APPLIED");
  assert.equal(machine.terminal(absent), "success");
  assert.equal(absent.world.history.issued, 1);
  assert.equal(absent.controller.operationAttempts["voucher:O-17"], 2);
  const unavailable = follow(machine, machine.initial[0], prepared, lostVoucher, "lookup/probe/FAULT");
  assert.equal(machine.terminal(unavailable), "review");
  assert.equal(unavailable.controller.observation, "UNKNOWN");
  assert.deepEqual(unavailable.remainingFaults, { issue: 0, lookup: 0 });
});

test("an unknown probe conveys no certainty and does not spend a fault pool", () => {
  const model = withProbe();
  model.tools.lookupTool = { kind: "probe", certainty: "unknown" };
  delete model.bounds.faults.lookup;
  model.steps.lookup.on = { UNKNOWN: "review" };
  delete model.steps.issueAgain;
  delete model.terminals.verified;
  model.invariants.pop();
  const machine = compile(bytes(model));
  for (const first of [noVoucher, lostVoucher]) {
    const input = follow(machine, machine.initial[0], prepared, first);
    assert.deepEqual(machine.successors(input).map(({ id }) => id), ["lookup/probe/UNKNOWN"]);
    const reviewed = follow(machine, input, "lookup/probe/UNKNOWN");
    assert.equal(machine.terminal(reviewed), "review");
    assert.equal(reviewed.controller.observation, "UNKNOWN");
    assert.deepEqual(reviewed.world, input.world);
    assert.deepEqual(reviewed.remainingFaults, input.remainingFaults);
  }
});

test("fresh-key controls use the operation-wide ordinal even after a probe and forward write", () => {
  for (const mode of ["same", "fresh"]) {
    const model = withProbe(mode);
    model.steps.lookup.on.APPLIED = "issueAgain";
    delete model.terminals.verified;
    model.invariants.pop();
    const machine = compile(bytes(model));
    const state = follow(machine, machine.initial[0], prepared, lostVoucher, "lookup/probe/APPLIED", "issueAgain/outcome/ACK_APPLIED");
    assert.equal(state.controller.operationAttempts["voucher:O-17"], 2);
    assert.equal(state.world.history.issued, mode === "fresh" ? 2 : 1);
    assert.equal(state.world.appliedRequests.includes('["voucher:O-17",2]'), mode === "fresh");
  }
  const retryOnly = edit("voucher-repaired");
  retryOnly.steps.issue.retry.key = "fresh";
  assert.equal(analyzeDeclarative(bytes(retryOnly)).safety.status, "violation");
});

test("an invocation precondition is checked even for a same-key repeat", () => {
  const model = edit("voucher-repaired");
  model.tools.issueVoucher.requires.push(["eq", "issued", 0]);
  const machine = compile(bytes(model));
  const before = follow(machine, machine.initial[0], prepared, lostVoucher);
  const blocked = follow(machine, before, "issue/precondition");
  assert.deepEqual(blocked.world, before.world);
  assert.equal(blocked.controller.operationAttempts["voucher:O-17"], 1);
  assert.deepEqual(blocked.remainingFaults, before.remainingFaults);
  assert.deepEqual(machine.violations(blocked), ["precondition/issue"]);
  assert.equal(analyzeDeclarative(bytes(model)).safety.counterexample?.proof.invariant, "precondition/issue");
});

test("an ACK label does not imply application, and terminal-scoped invariants still run", () => {
  const model = edit("voucher-repaired");
  model.tools.issueVoucher.outcomes[0].apply = false;
  const machine = compile(bytes(model));
  const state = follow(machine, machine.initial[0], prepared, acknowledgedVoucher);
  assert.equal(state.controller.observation, "ACK");
  assert.equal(state.world.history.issued, 0);
  assert.equal(machine.terminal(state), "success");
  assert.deepEqual(machine.violations(state), ["invariant/COMPLETION_REQUIRES_ACKNOWLEDGED_EFFECT"]);
  const success = analyzeDeclarative(bytes(model)).completion[0].terminals.find(({ terminal }) => terminal === "complete");
  assert.ok(success && success.unsafeStates > 0);
});

test("recovered and previously unsafe paths cannot merge even when terminal facts and observations agree", () => {
  const model = {
    schemaVersion: 1, id: "transient-breach", facts: { stock: { type: "counter", initial: 1, max: 2 } },
    tools: {
      debit: { kind: "write", requires: [], deduplication: "guaranteed", effects: [["add", "stock", -1]],
        outcomes: [{ id: "ACK", observe: "ACK", apply: true }, { id: "MISSING", observe: "MISSING", apply: false }] },
      credit: { kind: "write", requires: [], deduplication: "absent", effects: [["add", "stock", 1]],
        outcomes: [{ id: "ACK", observe: "ACK", apply: true }] },
    },
    start: "debitFirst",
    steps: {
      debitFirst: { tool: "debit", operation: "hold", on: { ACK: "credit", MISSING: "credit" } },
      credit: { tool: "credit", operation: "restock", on: { ACK: "debitAgain" } },
      debitAgain: { tool: "debit", operation: "hold", on: { ACK: "done", MISSING: "review" } },
    },
    terminals: { done: "success", review: "review" },
    invariants: [{ id: "STOCK_POSITIVE", require: [["gte", "stock", 1]] }],
    bounds: { maxStates: 30, maxTransitions: 4, faults: {} },
  };
  const machine = compile(bytes(model));
  const finish = ["credit/outcome/ACK", "debitAgain/outcome/ACK"];
  const safe = follow(machine, machine.initial[0], "debitFirst/outcome/MISSING", ...finish);
  const unsafe = follow(machine, machine.initial[0], "debitFirst/outcome/ACK", ...finish);
  assert.deepEqual(unsafe, { ...safe, hasViolation: true });
  assert.deepEqual(machine.violations(unsafe), []);
  assert.notEqual(machine.key(safe), machine.key(unsafe));
  const done = analyzeDeclarative(bytes(model)).completion[0].terminals.find(({ terminal }) => terminal === "done");
  assert.deepEqual([done?.safeStates, done?.unsafeStates], [1, 1]);
});

test("an overflow or underflow preserves the entire prior world and cannot give a pass", () => {
  const model = edit("warehouse-repaired");
  model.facts.restockCredits.max = 0;
  const machine = compile(bytes(model));
  const prior = follow(machine, machine.initial[0], ...courierReject);
  for (const outcome of ["ACK_APPLIED", "TIMEOUT_APPLIED"]) {
    const result = follow(machine, prior, `release/outcome/${outcome}`);
    assert.equal(result.controller.position.kind, "incomplete");
    assert.deepEqual(result.world, prior.world);
    assert.equal(result.controller.observation, prior.controller.observation);
    assert.equal(result.controller.operationAttempts["release:W-21"], 1);
    assert.equal(result.remainingFaults.release, outcome === "TIMEOUT_APPLIED" ? 1 : 2);
  }
  const report = analyzeDeclarative(bytes(model));
  assert.equal(report.safety.status, "incomplete");
  assert.ok(report.coverage.runtimeDiagnostics.some(({ diagnostic }) => diagnostic.code === "counter-out-of-domain" && diagnostic.attemptedValue === 1));

  const underflow = edit("warehouse-repaired");
  underflow.tools.reserveStock.effects[0][2] = -2;
  const negative = analyzeDeclarative(bytes(underflow));
  assert.equal(negative.safety.status, "incomplete");
  assert.equal(negative.coverage.runtimeDiagnostics[0].diagnostic.attemptedValue, -1);
});

test("state and transition cutoffs are not passing results and cannot erase an admitted violation", () => {
  const model = edit("warehouse-abort");
  model.bounds.maxStates = 7;
  const boundedViolation = analyzeDeclarative(bytes(model));
  assert.equal(boundedViolation.coverage.stateLimitReached, true);
  assert.equal(boundedViolation.safety.status, "violation");
  assert.equal(boundedViolation.coverage.complete, false);
  const horizon = edit("warehouse-repaired");
  horizon.bounds.maxTransitions = 2;
  const truncated = analyzeDeclarative(bytes(horizon));
  assert.equal(truncated.safety.status, "incomplete");
  assert.equal(truncated.coverage.horizonFrontier, 1);
  assert.equal(truncated.completion[0].terminals.find(({ terminal }) => terminal === "aborted")?.reachableWithoutViolation, "undetermined");
  const unknown = edit("voucher-unknown");
  unknown.bounds.maxStates = 1;
  const cappedWorlds = analyzeDeclarative(bytes(unknown));
  assert.equal(cappedWorlds.assumptions.length, 2);
  assert.equal(cappedWorlds.coverage.statesExplored, 1);
  assert.equal(cappedWorlds.safety.status, "incomplete");
});

test("an unsupported internal position is an explicit incomplete diagnostic, not a discarded outcome", () => {
  const machine = compile(fixture("voucher-repaired"));
  const start = machine.initial[0];
  const [transition] = machine.successors({ ...start, controller: {
    ...start.controller, position: { kind: "step", id: "missing", attempts: 0 },
  } });
  assert.equal(machine.terminal(transition.state), "incomplete");
  assert.deepEqual(transition.state.controller.position, { kind: "incomplete", diagnostic: {
    code: "unsupported-runtime", step: "missing", message: "Tool is missing",
  } });
  assert.deepEqual(transition.state.world, start.world);
});

test("a policy that always enters review has no successful or compensated completion", () => {
  const model = edit("voucher-unknown");
  model.steps.issue.on = { ACK: "review", TIMEOUT: "review" };
  delete model.steps.issue.retry;
  delete model.terminals.complete;
  model.invariants.pop();
  const report = analyzeDeclarative(bytes(model));
  assert.equal(report.safety.status, "pass-within-bounds");
  assert.equal(report.coverage.complete, true);
  for (const { terminals } of report.completion) {
    assert.equal(terminals[0].classification, "review");
    assert.equal(terminals[0].reachableWithoutViolation, "reachable");
    assert.equal(terminals[0].validCompletion, false);
  }
});

test("all seven fixtures match their independent oracle verdicts and expected invariant witnesses", () => {
  const expected = [
    ["voucher", "violation", "invariant/AT_MOST_ONE_VOUCHER", 3],
    ["voucher-repaired", "pass-within-bounds", null, null],
    ["voucher-unknown", "conditional-risk", "invariant/AT_MOST_ONE_VOUCHER", 3],
    ["warehouse", "violation", "invariant/NO_DUPLICATE_RESTOCK", 4],
    ["warehouse-repaired", "pass-within-bounds", null, null],
    ["warehouse-unknown", "conditional-risk", "invariant/NO_DUPLICATE_RESTOCK", 4],
    ["warehouse-abort", "violation", "invariant/ABORT_WITHOUT_RESIDUAL_EFFECTS", 3],
  ] as const;
  for (const [name, verdict, rule, length] of expected) {
    const input = fixture(name);
    const report = analyzeDeclarative(input);
    assert.equal(report.coverage.complete, true, name);
    assert.equal(report.safety.status, verdict, name);
    const witness = report.safety.counterexample;
    assert.equal(witness?.proof.invariant ?? null, rule, name);
    assert.equal(witness?.proof.trace.steps.length ?? null, length, name);
    if (witness) assert.equal(replayDeclarative(input, bytes(witness)).status, "reproduced", name);
  }
  const abort = analyzeDeclarative(fixture("warehouse-abort"));
  assert.deepEqual(abort.safety.findings.map(({ rule }) => rule), ["invariant/ABORT_WITHOUT_RESIDUAL_EFFECTS", "invariant/ABORT_REQUIRES_RELEASE_ACK"]);
  assert.equal(abort.safety.counterexample?.proof.trace.steps.at(-1)?.state.world.facts.holdActive, true);
});

test("canonical contract hashing and report bytes ignore map-key order but preserve outcome ordering", () => {
  function reverseMaps(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(reverseMaps);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverseMaps(item)]));
    return value;
  }
  const input = fixture("warehouse-abort");
  const original = analyzeDeclarative(input);
  const reordered = bytes(reverseMaps(edit("warehouse-abort")));
  for (let run = 0; run < 10; run++) assert.equal(JSON.stringify(analyzeDeclarative(reordered)), JSON.stringify(original));
  assert.equal(replayDeclarative(reordered, bytes(original.safety.counterexample)).status, "reproduced");
  const changed = edit("warehouse-abort");
  changed.tools.releaseStock.outcomes.reverse();
  assert.notEqual(analyzeDeclarative(bytes(changed)).contractHash, original.contractHash);
});

test("declarative replay rejects tampering, duplicate bytes, another contract, and a different semantics version", () => {
  const input = fixture("voucher");
  const witness = analyzeDeclarative(input).safety.counterexample;
  assert.ok(witness);
  const edited = structuredClone(witness);
  edited.proof.trace.steps[1].state.world.history = { issued: 0 };
  assert.throws(() => replayDeclarative(input, bytes(edited)), /does not reproduce transition 2/);
  assert.throws(() => replayDeclarative(input, bytes({ ...witness, semanticsVersion: "other" })), /semantics version/);
  assert.throws(() => replayDeclarative(fixture("voucher-repaired"), bytes(witness)), /mismatched contract/);
  assert.throws(() => replayDeclarative(input, Buffer.from(JSON.stringify(witness).replace('{"formatVersion":2', '{"formatVersion":2,"formatVersion":2'))), /Duplicate JSON property/);
  assert.throws(() => replayDeclarative(input, bytes({ ...witness, proof: { ...witness.proof, checksum: "tampered" } })), /checksum/);
});

test("optional explorer grouping retains the earliest witnesses without changing the explored graph", () => {
  const contract = validateContract(fixture("warehouse-abort"));
  assert.ok(contract.ok);
  const model = compileContract(contract.contract);
  const all = explore(model, contract.contract.bounds);
  const grouped = explore(model, contract.contract.bounds, (state, rule) => `${state.assumptionWorld}/${rule}`);
  assert.deepEqual(grouped.search, all.search);
  assert.ok(all.findings.length > grouped.findings.length);
  for (const finding of grouped.findings) {
    assert.deepEqual(finding, all.findings.find((candidate) => candidate.invariant === finding.invariant));
  }
});

test("explicit declarative CLI commands export and replay without overwriting existing witnesses", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agentpreflight-interpreter-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const witness = join(dir, "witness.json");
  const contract = "fixtures/contracts/warehouse-abort.json";
  const run = (...args: string[]) => spawnSync(process.execPath, ["src/cli.ts", ...args], { encoding: "utf8" });
  const analyze = run("analyze-contract", contract, "--export", witness);
  assert.equal(analyze.status, 1, analyze.stderr);
  const original = readFileSync(witness, "utf8");
  const replay = run("replay-contract", contract, witness);
  assert.equal(replay.status, 0, replay.stderr);
  assert.equal(JSON.parse(replay.stdout).witness.proof.invariant, "invariant/ABORT_WITHOUT_RESIDUAL_EFFECTS");
  assert.equal(run("replay-contract", "fixtures/contracts/warehouse.json", witness).status, 2);
  assert.equal(run("analyze-contract", contract, "--export", witness).status, 2);
  assert.equal(readFileSync(witness, "utf8"), original);
});
