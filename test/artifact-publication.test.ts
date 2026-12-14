import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateContract } from "../src/contract.ts";
import { analyzeDeclarative, replayDeclarative } from "../src/declarative.ts";
import { compileContract } from "../src/interpreter.ts";
import type { InterpretedState } from "../src/interpreter.ts";

const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const fixture = (name: string) => readFileSync(new URL(`../fixtures/contracts/artifact-publication-${name}.json`, import.meta.url));

function machine(input: Uint8Array) {
  const validation = validateContract(input);
  assert.ok(validation.ok, JSON.stringify(validation));
  return compileContract(validation.contract);
}

function follow(model: ReturnType<typeof machine>, state: InterpretedState, ...actions: string[]) {
  for (const action of actions) {
    const edge = model.successors(state).find(({ id }) => id === action);
    assert.ok(edge, action);
    state = edge.state;
  }
  return state;
}

const symbols = new Map([
  ["ACK_APPLIED", "A"], ["TIMEOUT_NO_EFFECT", "B"], ["TIMEOUT_APPLIED", "L"],
  ["APPLIED", "P"], ["NOT_APPLIED", "N"], ["FAULT", "U"], ["UNKNOWN", "U"],
]);

const independentOracle = {
  repaired: [["A", "published", 1], ["BNA", "published", 1], ["BU", "review", 0], ["LP", "confirmed", 1], ["LU", "review", 1]],
  unsafe: [["A", "published", 1], ["BNA", "published", 1], ["BU", "review", 0], ["LPA", "published", 2], ["LU", "review", 1]],
  unknown: [["A", "published", 1], ["BU", "review", 0], ["LU", "review", 1]],
} as const;

for (const name of ["repaired", "unsafe", "unknown"] as const) {
  test(`artifact ${name} matches every independently specified terminal history`, () => {
    const model = machine(fixture(name));
    const observed: [string, string, number][] = [];
    function visit(state: InterpretedState, path: string): void {
      assert.ok(path.length <= 3, path);
      const place = state.controller.position;
      if (place.kind === "terminal") {
        observed.push([path, place.id, state.world.history.publications]);
        assert.equal(state.hasViolation, path === "LPA");
        return;
      }
      assert.equal(place.kind, "step");
      for (const edge of model.successors(state)) {
        const symbol = symbols.get(edge.id.split("/").at(-1)!);
        assert.ok(symbol, edge.id);
        visit(edge.state, path + symbol);
      }
    }
    assert.equal(model.initial.length, 1);
    visit(model.initial[0], "");
    assert.deepEqual(observed.sort(), [...independentOracle[name]].sort());
    const report = analyzeDeclarative(fixture(name));
    assert.equal(report.coverage.complete, true);
    assert.equal(report.safety.status, name === "unsafe" ? "violation" : "pass-within-bounds");
  });
}

test("unsafe registry retry exports the three-transition duplicate publication and replays it", () => {
  const contract = fixture("unsafe");
  const witness = analyzeDeclarative(contract).safety.counterexample;
  assert.ok(witness);
  assert.equal(witness.proof.invariant, "invariant/AT_MOST_ONE_PUBLICATION");
  assert.deepEqual(witness.proof.trace.steps.map(({ transition }) => transition), [
    "publishFirst/outcome/TIMEOUT_APPLIED", "reconcile/probe/APPLIED", "publishAgain/outcome/ACK_APPLIED",
  ]);
  const states = [witness.proof.trace.initial, ...witness.proof.trace.steps.map(({ state }) => state)];
  assert.deepEqual(states.map(({ world }) => world.history.publications), [0, 1, 1, 2]);
  assert.deepEqual(states.map(({ controller }) => controller.observation), ["NONE", "TIMEOUT", "APPLIED", "ACK"]);
  assert.equal(states.at(-1)?.controller.operationAttempts["registry:build-21"], 2);
  assert.deepEqual(states.at(-1)?.world.appliedRequests, ['["registry:build-21",1]']);
  assert.equal(replayDeclarative(contract, bytes(witness)).status, "reproduced");
  assert.throws(() => replayDeclarative(fixture("repaired"), bytes(witness)), /mismatched contract/);
});

test("the registry controller cannot distinguish timeout worlds until the authoritative lookup", () => {
  const model = machine(fixture("repaired"));
  const before = follow(model, model.initial[0], "publishFirst/outcome/TIMEOUT_NO_EFFECT");
  const after = follow(model, model.initial[0], "publishFirst/outcome/TIMEOUT_APPLIED");
  assert.deepEqual(before.controller, after.controller);
  assert.deepEqual(before.remainingFaults, after.remainingFaults);
  assert.equal(before.world.history.publications, 0);
  assert.equal(after.world.history.publications, 1);
  assert.deepEqual(model.successors(before).map(({ id }) => id), ["reconcile/probe/NOT_APPLIED", "reconcile/probe/FAULT"]);
  assert.deepEqual(model.successors(after).map(({ id }) => id), ["reconcile/probe/APPLIED", "reconcile/probe/FAULT"]);
  const retried = follow(model, before, "reconcile/probe/NOT_APPLIED", "publishAgain/outcome/ACK_APPLIED");
  assert.equal(retried.controller.operationAttempts["registry:build-21"], 2);
  assert.deepEqual(retried.world.appliedRequests, ['["registry:build-21",1]']);
  for (const state of [before, after]) {
    const failed = follow(model, state, "reconcile/probe/FAULT");
    assert.deepEqual(failed.world, state.world);
    assert.deepEqual(failed.remainingFaults, { lookup: 0, publication: 0 });
    assert.equal(model.terminal(failed), "review");
  }
});

test("authoritative lookup checks the target operation, not unrelated registry facts or keys", () => {
  const contract = JSON.parse(fixture("repaired").toString());
  contract.start = "seed";
  contract.steps.seed = { tool: "publish", operation: "registry:another-build", on: { ACK: "publishFirst", TIMEOUT: "review" } };
  contract.bounds.maxTransitions = 4;
  contract.facts.publications.max = 3;
  const model = machine(bytes(contract));
  const state = follow(model, model.initial[0], "seed/outcome/ACK_APPLIED", "publishFirst/outcome/TIMEOUT_NO_EFFECT");
  assert.equal(state.world.history.publications, 1);
  assert.deepEqual(state.world.appliedOperations, ["registry:another-build"]);
  assert.equal(model.successors(state)[0].id, "reconcile/probe/NOT_APPLIED");
});

test("a deduplicating tool cannot suppress a request for a different operation at the same ordinal", () => {
  const contract = JSON.parse(fixture("unsafe").toString());
  contract.tools.publish.deduplication = "guaranteed";
  contract.steps.publishAgain.operation = "registry:another-build";
  // Two distinct operation identities use the same tool and each starts at ordinal one.
  const model = machine(bytes(contract));
  const state = follow(model, model.initial[0], "publishFirst/outcome/TIMEOUT_APPLIED", "reconcile/probe/APPLIED", "publishAgain/outcome/ACK_APPLIED");
  assert.equal(state.world.history.publications, 2);
  assert.deepEqual(state.world.appliedRequests, ['["registry:another-build",1]', '["registry:build-21",1]']);
  assert.equal(analyzeDeclarative(bytes(contract)).safety.status, "violation");
  contract.steps.publishAgain.operation = "registry:build-21";
  assert.equal(analyzeDeclarative(bytes(contract)).safety.status, "pass-within-bounds");
});

test("signed zero cannot invalidate a generated witness after JSON export", () => {
  const ordinary = fixture("unsafe");
  const signed = Buffer.from(ordinary.toString().replace('"initial": 0', '"initial": -0'));
  assert.notDeepEqual(signed, ordinary);
  const report = analyzeDeclarative(signed);
  assert.deepEqual(report, analyzeDeclarative(ordinary));
  assert.ok(report.safety.counterexample);
  assert.ok(Object.is(report.safety.counterexample.proof.trace.initial.world.history.publications, 0));
  assert.equal(replayDeclarative(signed, bytes(report.safety.counterexample)).status, "reproduced");
});

test("an unchanged legal path cannot authorize replay against a tampered contract", () => {
  const original = fixture("unsafe");
  const witness = analyzeDeclarative(original).safety.counterexample;
  const modified = JSON.parse(original.toString());
  modified.bounds.maxStates++;
  const editedWitness = analyzeDeclarative(bytes(modified)).safety.counterexample;
  assert.deepEqual(editedWitness?.proof.trace, witness?.proof.trace);
  assert.throws(() => replayDeclarative(bytes(modified), bytes(witness)), /mismatched contract/);
});
