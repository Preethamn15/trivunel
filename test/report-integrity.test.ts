import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateContract } from "../src/contract.ts";
import { makeReport, readReport, replayFromReport } from "../src/report.ts";
import { ReportError } from "../src/report-validation.ts";

const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const example = (name: string) => JSON.parse(readFileSync(`docs/examples/reports/${name}.json`, "utf8"));
const accepted = (value: unknown) => readReport(bytes(value));
const rejected = (name: string, value: unknown) => assert.throws(() => accepted(value), ReportError, name);

// A full 8-ary path tree with distinct operation/observation/fact histories.
function branching(depth: number, unknown = false, cap = 10000) {
  const facts = Object.fromEntries(Array.from({ length: depth }, (_, i) => [`x${i}`, { type: "counter", initial: 0, max: 8, historical: true }]));
  const tools = Object.fromEntries(Array.from({ length: depth }, (_, i) => [`write${i}`, {
    kind: "write", requires: [], effects: [["add", `x${i}`, 1]], deduplication: unknown ? "unknown" : "absent",
    outcomes: Array.from({ length: 8 }, (_, j) => ({ id: `out${j}`, observe: `OBS${j}`, apply: true })),
  }]));
  // Different observations from earlier levels must remain distinguishable. Distinct writes
  // retain one applied operation each but can otherwise merge. At depth 2 use the first
  // observation to route to eight different second-step operation IDs.
  const steps = Object.fromEntries(Array.from({ length: depth }, (_, i) => [`step${i}`, {
    tool: `write${i}`, operation: `op${i}`, on: Object.fromEntries(Array.from({ length: 8 }, (_, j) => [`OBS${j}`, i + 1 === depth ? "done" : `step${i+1}`])),
  }]));
  if (depth === 2) {
    const first = steps.step0;
    for (let j=0;j<8;j++) {
      first.on[`OBS${j}`] = `second${j}`;
      Object.assign(steps,{[`second${j}`]: {...steps.step1,operation:`op-second-${j}`}});
    }
    delete steps.step1;
  }
  return { schemaVersion: 1, id: "branch-limit", facts, tools, start: "step0", steps, terminals: { done: "success" },
    invariants: Object.keys(facts).map(fact => ({ id: `bound-${fact}`, require: [["lte", fact, 8]] })),
    bounds: { maxStates: cap, maxTransitions: depth, faults: {} } };
}

function reportFor(model: unknown, maxTransitions?: number, maxStates?: number) {
  const validation = validateContract(bytes(model));
  assert(validation.ok, JSON.stringify(validation));
  const contract = validation.contract;
  const report = makeReport(contract, {maxTransitions: maxTransitions ?? contract.bounds.maxTransitions, maxStates: maxStates ?? contract.bounds.maxStates}, false);
  return {contract, report: JSON.parse(JSON.stringify(report))};
}

function reseal(report: ReturnType<typeof example>) {
  const proof = report.counterexamples[0].witness.proof;
  const { checksum, ...body } = proof;
  proof.checksum = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return report;
}

test("RV1: positive-horizon branching, leaf counts and admission plus deduplication bounds", () => {
  const tooMany = example("voucher-repaired");
  tooMany.bounds.effective.maxTransitions = 1;
  tooMany.coverage.statesExplored = 10;
  tooMany.coverage.deduplicatedTransitions = 0;
  tooMany.completion.byWorld[0].terminals[0].safeStates = 9;
  const atOne = example("voucher-repaired");
  atOne.bounds.effective.maxTransitions = 1;
  atOne.coverage.statesExplored = 3;
  atOne.coverage.deduplicatedTransitions = 100;
  const deep = example("voucher-repaired");
  deep.coverage.deduplicatedTransitions = 100;
  const empty = example("voucher-repaired");
  empty.declaredGuarantees = {};
  const worlds = reportFor(branching(2, true)).report;
  assert.equal(worlds.assumptionWorlds.length, 4);
  assert.equal(worlds.coverage.statesExplored, 292);
  // Keep aggregate counts unchanged but claim 65 leaves in one world (maximum 64).
  worlds.completion.byWorld[0].terminals[0].safeStates++;
  worlds.completion.byWorld[1].terminals[0].safeStates--;
  const cap = reportFor(branching(1)).report;
  cap.bounds.effective.maxStates = 9;
  cap.coverage.stateLimitReached = true;
  cap.coverage.complete = false;
  cap.verdict = "incomplete";
  cap.gate.status = "blocked"; cap.gate.reason = "incomplete";
  // To hit a state cap of nine would require a tenth distinct state.
  const variants = {tooMany, atOne, deep, empty, worlds, cap};
  const failures = Object.entries(variants).flatMap(([name, report]) => {
    try { rejected(name, report); return []; } catch { return [name]; }
  });
  assert.deepEqual(failures, []);
});

test("RV1: exact branching boundaries, resource cuts and horizon convergence remain valid", () => {
  for (const [depth, unknown, cap, count, leaves] of [
    [1, false, 10000, 9, 8], [2, false, 10000, 73, 64], [2, true, 10000, 292, 256],
  ] as const) {
    const {report} = reportFor(branching(depth,unknown,cap));
    assert.equal(report.coverage.statesExplored,count);
    assert.equal(report.completion.byWorld.reduce((sum: number, row: {terminals:{safeStates:number}[]})=>sum+row.terminals[0].safeStates,0),leaves);
    assert.equal(report.verdict,"pass-within-bounds");
    assert.deepEqual(accepted(report),report);
  }
  for (const cap of [1, 3, 4, 5, 35, 36, 37, 291, 292]) {
    for (const horizon of [0, 1, 2]) accepted(reportFor(branching(2,true),horizon,cap).report);
  }
  // Two first outcomes reach a terminal and a probe; the probe reaches the same terminal.
  const merge = {
    schemaVersion:1,id:"one-depth-merge",facts:{x:{type:"counter",initial:0,max:1,historical:true}},
    tools:{write:{kind:"write",requires:[],effects:[["add","x",1]],deduplication:"guaranteed",
      outcomes:[{id:"direct",observe:"APPLIED",apply:true},{id:"lost",observe:"LOST",apply:true}]},
      lookup:{kind:"probe",certainty:"authoritative"}},
    start:"write",steps:{write:{tool:"write",operation:"item",on:{APPLIED:"done",LOST:"probe"}},
      probe:{tool:"lookup",reconciles:"item",on:{APPLIED:"done",NOT_APPLIED:"done"}}},
    terminals:{done:"success"},invariants:[{id:"once",require:[["lte","x",1]]}],bounds:{maxStates:100,maxTransitions:1,faults:{}},
  };
  const {report}=reportFor(merge);
  assert.deepEqual(report.coverage,{complete:true,statesExplored:3,deduplicatedTransitions:0,horizonFrontier:0,stateLimitReached:false});
  assert.equal(report.completion.byWorld[0].terminals[0].safeStates,1);
  accepted(report);
});

test("RV2: coordinated probe, dispatch, fault and guarantee mutations are rejected even with resealed checksums", () => {
  const probe = example("artifact-publication-unsafe");
  const e = probe.counterexamples[0];
  e.calls[1].outcome = "FAULT";
  e.calls[1].transition = e.witness.proof.trace.steps[1].transition = "reconcile/probe/FAULT";
  const restored = example("voucher");
  restored.counterexamples[0].witness.proof.trace.steps[2].state.remainingFaults.issue = 1;
  const extra = example("voucher");
  extra.counterexamples[0].witness.proof.trace.steps[1].state.remainingFaults.extra = 1;
  const blocked = example("voucher");
  const b = blocked.counterexamples[0];
  b.calls[2].dispatch = "blocked"; delete b.calls[2].outcome;
  b.calls[2].transition = b.witness.proof.trace.steps[2].transition = "issue/precondition";
  const certainty = example("artifact-publication-unsafe");
  certainty.declaredGuarantees.lookup.certainty = "unknown";
  const doubleCharge = example("artifact-publication-unsafe");
  doubleCharge.counterexamples[0].witness.proof.trace.steps[0].state.remainingFaults.lookup = 0;
  const variants = {probe, restored, extra, blocked, certainty, doubleCharge};
  const failures = Object.entries(variants).flatMap(([name, report]) => {
    try { rejected(name, reseal(report)); return []; } catch { return [name]; }
  });
  assert.deepEqual(failures, []);
});

test("RV2: local world, ledger, attempt, routing and annotation consistency", () => {
  const mutations = [
    ["restored operation counter", (r: ReturnType<typeof example>) => { r.counterexamples[0].witness.proof.trace.steps[2].state.controller.operationAttempts["voucher:O-17"]=1; }],
    ["initial history nonzero", (r: ReturnType<typeof example>) => { r.counterexamples[0].witness.proof.trace.initial.world.history.issued=1; }],
    ["history reduction", (r: ReturnType<typeof example>) => { r.counterexamples[0].witness.proof.trace.steps[2].state.world.history.issued=0; }],
    ["fact introduction", (r: ReturnType<typeof example>) => { r.counterexamples[0].witness.proof.trace.steps[1].state.world.facts.extra=true; }],
    ["unrelated ledger entry", (r: ReturnType<typeof example>) => { const w=r.counterexamples[0].witness.proof.trace.steps[1].state.world;w.appliedOperations.push("other");w.appliedRequests.push('["other",1]'); }],
    ["earlier ledger removed", (r: ReturnType<typeof example>) => {const w=r.counterexamples[0].witness.proof.trace.steps[2].state.world;w.appliedOperations.shift();w.appliedRequests.shift();}],
    ["impossible retry ordinal", (r: ReturnType<typeof example>) => {r.counterexamples[0].witness.proof.trace.steps[1].state.controller.position.attempts=2;}],
    ["NONE after dispatch", (r: ReturnType<typeof example>) => {r.counterexamples[0].witness.proof.trace.steps[1].state.controller.observation="NONE";}],
    ["wrong operation annotation", (r: ReturnType<typeof example>) => {r.counterexamples[0].calls[1].operation="other";}],
    ["guaranteed repeated same key effect", (r: ReturnType<typeof example>) => {r.declaredGuarantees.issueVoucher.deduplication="guaranteed";}],
    ["inconsistent repeated step annotation", (r: ReturnType<typeof example>) => {r.counterexamples[0].calls[2].tool="prepareOrder";}],
    ["earlier violation", (r: ReturnType<typeof example>) => { for(const step of r.counterexamples[0].witness.proof.trace.steps)step.state.hasViolation=true; }],
  ] as const;
  const failures = [];
  for(const [name,mutate] of mutations) {
    const report=example("voucher");mutate(report);
    try { rejected(name,reseal(report)); } catch { failures.push(name); }
  }
  assert.deepEqual(failures,[]);
});

function probeContract(observation: "APPLIED" | "NOT_APPLIED" | "UNKNOWN" | "FAULT") {
  const faulted = observation === "FAULT";
  const unknown = observation === "UNKNOWN";
  return {
    schemaVersion: 1, id: `probe-${observation}`, facts: { x: { type: "counter", initial: 0, max: 2, historical: true } },
    tools: {
      write: { kind: "write", requires: [], effects: [["add", "x", 1]], deduplication: "absent",
        outcomes: [{ id: "ACK_APPLIED", observe: "ACK", apply: observation !== "NOT_APPLIED" }] },
      lookup: { kind: "probe", certainty: unknown ? "unknown" : "authoritative", ...(faulted ? { fault: "lookup" } : {}) },
    },
    start: "record",
    steps: {
      record: { tool: "write", operation: "item", on: { ACK: "probe" } },
      probe: { tool: "lookup", reconciles: "item", on: unknown ? { UNKNOWN: "bad" } :
        faulted ? { APPLIED: "done", NOT_APPLIED: "done", UNKNOWN: "bad" } : { APPLIED: "bad", NOT_APPLIED: "bad" } },
    },
    terminals: { bad: "success", ...(faulted ? { done: "success" } : {}) },
    invariants: [{ id: "terminal-value", at: "bad", require: [["eq", "x", 2]] }],
    bounds: { maxStates: 100, maxTransitions: 2, faults: faulted ? { lookup: 1 } : {} },
  };
}

test("RV2: real APPLIED, NOT_APPLIED, UNKNOWN and charged probe FAULT all validate and replay", () => {
  for (const outcome of ["APPLIED", "NOT_APPLIED", "UNKNOWN", "FAULT"] as const) {
    const { contract, report } = reportFor(probeContract(outcome));
    assert.equal(report.verdict, "violation");
    const entry = report.counterexamples[0];
    assert.equal(entry.calls[1].outcome, outcome);
    assert.equal(entry.witness.proof.trace.steps[1].state.controller.observation, outcome === "FAULT" ? "UNKNOWN" : outcome);
    assert.deepEqual(entry.witness.proof.trace.steps[1].state.world, entry.witness.proof.trace.steps[0].state.world);
    assert.deepEqual(entry.witness.proof.trace.steps[1].state.remainingFaults, outcome === "FAULT" ? { lookup: 0 } : {});
    assert.deepEqual(accepted(report), report);
    assert.equal(replayFromReport(contract, accepted(report)).status, "reproduced");
    const changed = structuredClone(report);
    changed.counterexamples[0].witness.proof.trace.steps[1].state.world.history.x++;
    rejected(`${outcome} probe changes history`, reseal(changed));
    const attempt = structuredClone(report);
    attempt.counterexamples[0].witness.proof.trace.steps[1].state.controller.operationAttempts.item++;
    rejected(`${outcome} probe increments write attempt`, reseal(attempt));
    const wrongTarget = structuredClone(report);
    wrongTarget.counterexamples[0].calls[1].reconciles = "undeclared-operation";
    rejected(`${outcome} probe refers to a future operation`, reseal(wrongTarget));
    if (outcome === "FAULT") {
      const noCharge = structuredClone(report);
      noCharge.counterexamples[0].witness.proof.trace.steps[1].state.remainingFaults.lookup = 1;
      rejected("probe FAULT must spend a fault", reseal(noCharge));
    } else if (outcome === "APPLIED") {
      const conflicting = structuredClone(report);
      const e = conflicting.counterexamples[0];
      e.calls[1].outcome = "NOT_APPLIED";
      e.calls[1].transition = e.witness.proof.trace.steps[1].transition = "probe/probe/NOT_APPLIED";
      e.witness.proof.trace.steps[1].state.controller.observation = "NOT_APPLIED";
      rejected("authoritative probe must agree with the recorded application", reseal(conflicting));
    }
  }
});

test("RV2: blocked precondition is a violation with no state effect or budget charge", () => {
  const model = branching(1);
  Object.assign(model.tools.write0, { requires: [["gte", "x0", 1]] });
  const { contract, report } = reportFor(model);
  const entry = report.counterexamples[0];
  const { initial, steps } = entry.witness.proof.trace;
  assert.equal(entry.witness.proof.invariant, "precondition/step0");
  assert.equal(entry.calls[0].dispatch, "blocked");
  assert.deepEqual(steps[0].state.controller.position, { kind: "blocked", step: "step0", predicate: 0 });
  assert.deepEqual(steps[0].state.world, initial.world);
  assert.deepEqual(steps[0].state.controller.operationAttempts, {});
  assert.equal(steps[0].state.controller.observation, "NONE");
  assert.equal(replayFromReport(contract, accepted(report)).status, "reproduced");
  for (const mutate of [
    (r: ReturnType<typeof example>) => r.counterexamples[0].witness.proof.trace.steps[0].state.world.history.x0++,
    (r: ReturnType<typeof example>) => r.counterexamples[0].witness.proof.trace.steps[0].state.controller.observation = "ACK",
    (r: ReturnType<typeof example>) => r.counterexamples[0].witness.proof.trace.steps[0].state.controller.operationAttempts.op0 = 1,
  ]) {
    const changed = structuredClone(report); mutate(changed); rejected("blocked change", reseal(changed));
  }
});

test("RV2: shared tool effects and outcome flags remain consistent across write sites", () => {
  const model = branching(2);
  // The same tool/operation is used at both sites. Its ACK applies a fixed increment.
  const oneStep = branching(1);
  Object.assign(model, { facts: oneStep.facts, tools: oneStep.tools, steps: {
    first: { tool: "write0", operation: "op0", on: { ACK: "again" } },
    again: { tool: "write0", operation: "op0", on: { ACK: "done" } },
  }, start: "first", invariants: [{ id: "once", require: [["lte", "x0", 1]] }] });
  Object.assign(model.tools.write0, { outcomes: [{ id: "ack", observe: "ACK", apply: true }] });
  const { contract, report } = reportFor(model);
  assert.equal(report.verdict, "violation");
  assert.deepEqual(report.counterexamples[0].witness.proof.trace.steps.map((step: {state:{world:{history:{x0:number}}}}) => step.state.world.history.x0), [1, 2]);
  assert.equal(replayFromReport(contract, accepted(report)).status, "reproduced");
  const suppressed = structuredClone(report);
  suppressed.counterexamples[0].witness.proof.trace.steps[1].state.world.history.x0 = 1;
  rejected("known applying outcome silently suppresses a write without deduplication", reseal(suppressed));
  const wrongOutcome = structuredClone(report);
  wrongOutcome.counterexamples[0].witness.proof.trace.steps[1].state.controller.observation = "OTHER";
  rejected("same tool outcome yields different observation", reseal(wrongOutcome));
  const differentDelta = structuredClone(report);
  differentDelta.counterexamples[0].witness.proof.trace.steps[1].state.world.history.x0 = 3;
  rejected("fixed effect changes by a different amount", reseal(differentDelta));

  // Real fresh-key retry is valid even with a guaranteed provider.
  const fresh = JSON.parse(readFileSync("fixtures/contracts/voucher.json", "utf8"));
  fresh.tools.issueVoucher.deduplication = "guaranteed";
  fresh.steps.issue.retry.key = "fresh";
  const freshRun = reportFor(fresh);
  assert.equal(freshRun.report.verdict, "violation");
  assert.equal(replayFromReport(freshRun.contract, accepted(freshRun.report)).status, "reproduced");
});

test("RV1: runtime diagnostic leaves consume resources and an overflow report remains incomplete", () => {
  const model = branching(1);
  Object.assign(model.facts.x0, { max: 0 });
  const { report } = reportFor(model);
  assert.equal(report.verdict, "incomplete");
  assert.equal(report.coverage.statesExplored, 9);
  assert.equal(report.runtimeDiagnostics.length, 8);
  assert.deepEqual(accepted(report), report);
  const tooFew = structuredClone(report);
  tooFew.coverage.statesExplored = 8;
  rejected("distinct diagnostic leaves need distinct reached states", tooFew);
  const invalid = structuredClone(report);
  invalid.runtimeDiagnostics[0].diagnostic.attemptedValue = 0;
  rejected("zero is in every counter domain", invalid);
  const repeated = structuredClone(report);
  repeated.runtimeDiagnostics.push(repeated.runtimeDiagnostics[0]);
  rejected("duplicate runtime summary", repeated);
  const largeDepth = branching(1);
  largeDepth.bounds.maxTransitions = 32;
  assert.deepEqual(accepted(reportFor(largeDepth).report), reportFor(largeDepth).report);
});

test("RV1: write-only horizon cannot hide a live state behind a complete pass", () => {
  const voucher = example("voucher-repaired");
  const shortened = structuredClone(voucher);
  shortened.bounds.effective.maxTransitions = 1;
  const withoutDuplicates = structuredClone(shortened);
  withoutDuplicates.coverage.deduplicatedTransitions = 0;

  // A probe can close a horizon branch by merging into an already reached terminal.
  const mergeModel = {
    schemaVersion: 1, id: "probe-merge", facts: { x: { type: "counter", initial: 0, max: 1, historical: true } },
    tools: {
      write: { kind: "write", requires: [], effects: [["add", "x", 1]], deduplication: "guaranteed",
        outcomes: [{ id: "direct", observe: "APPLIED", apply: true }, { id: "lost", observe: "LOST", apply: true }] },
      lookup: { kind: "probe", certainty: "authoritative" },
    },
    start: "write", steps: {
      write: { tool: "write", operation: "item", on: { APPLIED: "done", LOST: "probe" } },
      probe: { tool: "lookup", reconciles: "item", on: { APPLIED: "done", NOT_APPLIED: "done" } },
    },
    terminals: { done: "success" }, invariants: [{ id: "once", require: [["lte", "x", 1]] }],
    bounds: { maxStates: 100, maxTransitions: 1, faults: {} },
  };
  const merge = reportFor(mergeModel).report;
  assert.equal(merge.verdict, "pass-within-bounds");
  assert.equal(merge.coverage.statesExplored, 3);
  accepted(merge);
  delete merge.declaredGuarantees.lookup;

  const invalid = [["shortened voucher", shortened], ["without duplicate transitions", withoutDuplicates], ["removed probe", merge]];
  const failures = invalid.filter(([, report]) => {
    try { accepted(report); return true; } catch (error) { assert(error instanceof ReportError); return false; }
  }).map(([name]) => name);
  assert.deepEqual(failures, []);
});

test("RV1: hidden write-only frontiers at horizons one through four", () => {
  const failures: number[] = [];
  for (const horizon of [1, 2, 3, 4]) {
    const facts = { x: { type: "counter", initial: 0, max: horizon + 1, historical: true } };
    const tools: Record<string, unknown> = {}, steps: Record<string, unknown> = {};
    const faults: Record<string, number> = {};
    for (let depth = 0; depth < horizon; depth++) {
      const last = depth === horizon - 1;
      const outcomes = Array.from({ length: 8 }, (_, index) => {
        const fault = `p${depth}-${index}`;
        if (index) faults[fault] = 1;
        return { id: `o${index}`, apply: true, observe: last && index === 7 ? "NEXT" : "ACK", ...(index ? { fault } : {}) };
      });
      tools[`write${depth}`] = { kind: "write", requires: [], deduplication: "absent", effects: [["add", "x", 1]], outcomes };
      steps[`step${depth}`] = { tool: `write${depth}`, operation: `op${depth}`,
        on: last ? { ACK: "done", NEXT: "pending" } : { ACK: `step${depth + 1}` } };
    }
    tools.last = { kind: "write", requires: [], deduplication: "absent", effects: [["add", "x", 1]],
      outcomes: [{ id: "ack", observe: "ACK", apply: true }] };
    steps.pending = { tool: "last", operation: "pending", on: { ACK: "done" } };
    const model = { schemaVersion: 1, id: "write-only-cutoff", facts, tools, steps, start: "step0",
      terminals: { done: "success" }, invariants: [{ id: "limit", require: [["lte", "x", horizon]] }],
      bounds: { maxTransitions: horizon + 1, maxStates: 10000, faults } };
    const report = reportFor(model, horizon).report;
    assert.equal(report.verdict, "incomplete");
    assert.equal(report.coverage.statesExplored, (8 ** (horizon + 1) - 1) / 7);
    assert.equal(report.coverage.horizonFrontier, 8 ** (horizon - 1));
    assert.equal(report.completion.byWorld[0].terminals[0].safeStates, 7 * 8 ** (horizon - 1));
    accepted(report);
    const deeper = reportFor(model).report;
    assert.equal(deeper.verdict, "violation");
    accepted(deeper);

    report.coverage.horizonFrontier = 0;
    report.coverage.complete = true;
    report.verdict = "pass-within-bounds";
    report.gate.status = report.gate.reason = "passed";
    try { accepted(report); failures.push(horizon); } catch (error) { assert(error instanceof ReportError); }
  }
  assert.deepEqual(failures, []);
});

test("RV1: first-transition assumption worlds have identical counts before any cap refusal", () => {
  const model = branching(1, true);
  const report = reportFor(model, 1).report;
  assert.equal(report.assumptionWorlds.length, 2);
  assert.equal(report.coverage.statesExplored, 18);
  accepted(report);
  // Keep totals and leaf limits possible using a four-outcome model.
  model.tools.write0.outcomes.splice(4);
  for (const key of ["OBS4", "OBS5", "OBS6", "OBS7"]) delete model.steps.step0.on[key];
  const four = reportFor(model).report;
  assert.equal(four.coverage.statesExplored, 10);
  const asymmetric = structuredClone(four);
  asymmetric.completion.byWorld[0].terminals[0].safeStates++;
  asymmetric.completion.byWorld[1].terminals[0].safeStates--;
  const oddDuplicates = structuredClone(four);
  oddDuplicates.coverage.deduplicatedTransitions++;
  const oddStates = structuredClone(four);
  oddStates.coverage.statesExplored++;
  for (const cap of [1, 2, 3, 9, 10]) accepted(reportFor(model, 1, cap).report);

  // World and terminal ordering are independent of counts.
  const reordered = structuredClone(four);
  reordered.completion.byWorld.reverse();
  accepted(reordered);
  const failures = [asymmetric, oddDuplicates, oddStates].filter((item) => {
    try { accepted(item); return true; } catch (error) { assert(error instanceof ReportError); return false; }
  });
  assert.equal(failures.length, 0);
});

test("RV2: a previously eligible write cannot block with identical facts and history", () => {
  for (const historical of [false, true]) {
    const fact = historical ? { type: "counter", initial: 0, max: 1, historical: true } : { type: "bool", initial: false };
    const before = historical ? 0 : false;
    const after = historical ? 1 : true;
    const model = {
      schemaVersion: 1, id: "blocked-retry", facts: { x: fact },
      tools: { write: { kind: "write", requires: [["eq", "x", before]], effects: [[historical ? "add" : "set", "x", after]],
        deduplication: "guaranteed", outcomes: [{ id: "lost", observe: "LOST", apply: true }] } },
      start: "send", steps: { send: { tool: "write", operation: "item", on: {},
        retry: { on: ["LOST"], maxAttempts: 2, key: "same", exhausted: "done" } } },
      terminals: { done: "review" }, invariants: [{ id: "scope", at: "done", require: [["eq", "x", after]] }],
      bounds: { maxTransitions: 2, maxStates: 100, faults: {} },
    };
    const { contract, report } = reportFor(model);
    assert.equal(report.counterexamples[0].calls[1].dispatch, "blocked");
    assert.equal(replayFromReport(contract, accepted(report)).status, "reproduced");
    const unchanged = structuredClone(report);
    for (const { state } of unchanged.counterexamples[0].witness.proof.trace.steps) {
      state.world[historical ? "history" : "facts"].x = before;
    }
    rejected("unchanged facts at blocked retry", reseal(unchanged));
    if (!historical) {
      const other = structuredClone(report);
      other.counterexamples[0].witness.proof.trace.initial.world.facts.x = after;
      rejected("unchanged initial eligibility", reseal(other));
    }
  }
});
