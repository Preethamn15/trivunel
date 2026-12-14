import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { analyzeDeclarative, replayDeclarative } from "../src/declarative.ts";

const workload = readFileSync(new URL("../fixtures/benchmarks/branching-1023.json", import.meta.url));
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

test("a nine-level binary workflow reaches exactly 1,023 states at the ceiling without a false cutoff", () => {
  const report = analyzeDeclarative(workload);
  assert.equal(report.coverage.statesExplored, 2 ** 10 - 1);
  assert.equal(report.coverage.stateLimitReached, false);
  assert.equal(report.coverage.horizonFrontier, 0);
  assert.equal(report.coverage.complete, true);
  assert.equal(report.safety.status, "pass-within-bounds");
  assert.equal(report.completion[0].terminals[0].safeStates, 512);
  assert.deepEqual(Object.keys(report.coverage).sort(), [
    "complete", "deduplicatedTransitions", "horizonFrontier", "runtimeDiagnostics", "stateLimitReached", "statesExplored",
  ]);
  const canonical = JSON.stringify(report);
  for (let i = 0; i < 10; i++) assert.equal(JSON.stringify(analyzeDeclarative(workload)), canonical);
});

test("a ceiling one state too small fails closed, and a witnessed failure survives the later cutoff", () => {
  const contract = JSON.parse(workload.toString());
  contract.bounds.maxStates = 1022;
  const truncated = analyzeDeclarative(bytes(contract));
  assert.equal(truncated.coverage.stateLimitReached, true);
  assert.equal(truncated.coverage.statesExplored, 1022);
  assert.equal(truncated.safety.status, "incomplete");
  assert.equal(truncated.completion[0].terminals[0].safeStates, 511);

  contract.bounds.maxStates = 16;
  contract.invariants.push({ id: "FIRST_BRANCH_MUST_BE_CLEAR", require: [["eq", "branch1", false]] });
  const unsafe = bytes(contract);
  const witness = analyzeDeclarative(unsafe);
  assert.equal(witness.coverage.stateLimitReached, true);
  assert.equal(witness.coverage.complete, false);
  assert.equal(witness.safety.status, "violation");
  assert.equal(witness.safety.counterexample?.proof.invariant, "invariant/FIRST_BRANCH_MUST_BE_CLEAR");
  assert.equal(witness.safety.counterexample?.proof.trace.steps.length, 1);
  assert.equal(replayDeclarative(unsafe, bytes(witness.safety.counterexample)).status, "reproduced");
});

test("the maximum allowed search budget stops a 13-level graph at 10,000 admitted states", () => {
  const input = JSON.parse(workload.toString());
  input.steps.step9.on.NEXT = "step10";
  for (let level = 10; level <= 13; level++) {
    const fact = `branch${level}`;
    const tool = `write${level}`;
    input.facts[fact] = { type: "bool", initial: false };
    input.tools[tool] = { ...input.tools.write9, effects: [["set", fact, true]] };
    input.steps[`step${level}`] = { tool, operation: `branch:${level}`, on: { NEXT: level === 13 ? "done" : `step${level + 1}` } };
  }
  input.bounds.maxTransitions = 13;
  input.bounds.maxStates = 10000;
  const report = analyzeDeclarative(bytes(input));
  assert.equal(report.coverage.statesExplored, 10000);
  assert.equal(report.coverage.stateLimitReached, true);
  assert.equal(report.safety.status, "incomplete");
  input.bounds.maxStates++;
  assert.throws(() => analyzeDeclarative(bytes(input)), /1 to 10000/);
});

test("a 16-world expansion preserves independent assumptions, and a fifth unknown is rejected", () => {
  const input = JSON.parse(workload.toString());
  for (const name of ["write1", "write2", "write3", "write4"]) input.tools[name].deduplication = "unknown";
  input.bounds.maxTransitions = 0;
  const report = analyzeDeclarative(bytes(input));
  assert.equal(report.assumptions.length, 16);
  assert.equal(new Set(report.assumptions.map(({ guarantees }) => JSON.stringify(guarantees))).size, 16);
  assert.equal(report.coverage.statesExplored, 16);
  assert.equal(report.coverage.horizonFrontier, 16);
  assert.equal(report.safety.status, "incomplete");
  input.tools.write5.deduplication = "unknown";
  assert.throws(() => analyzeDeclarative(bytes(input)), /exceeds 16 provider alternatives/);
});

test("an initial violation survives an apparently valid acknowledged terminal", () => {
  const input = JSON.parse(readFileSync(new URL("../fixtures/contracts/artifact-publication-unknown.json", import.meta.url), "utf8"));
  input.invariants.push({ id: "INITIAL_ARTIFACT_REQUIRED", require: [["gte", "publications", 1]] });
  const inputBytes = bytes(input);
  const report = analyzeDeclarative(inputBytes);
  assert.equal(report.safety.counterexample?.proof.trace.steps.length, 0);
  const published = report.completion[0].terminals.find(({ terminal }) => terminal === "published");
  assert.deepEqual([published?.unsafeStates, published?.safeStates, published?.validCompletion], [1, 0, false]);
  assert.equal(replayDeclarative(inputBytes, bytes(report.safety.counterexample)).status, "reproduced");
});
