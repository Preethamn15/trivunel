import { readFileSync } from "node:fs";
import { analyzeDeclarative, replayDeclarative } from "../../src/declarative.ts";
import assert from "node:assert/strict";

function fixture(name) {
  return readFileSync(new URL("../../fixtures/contracts/artifact-publication-" + name + ".json", import.meta.url));
}

function publication(p) {
  if (p.id === "P0" || p.id === "P1") return fixture(p.id === "P0" ? "unsafe" : "repaired");
  const c = JSON.parse(fixture("repaired"));
  c.id = "publication-" + p.id;
  const target = v => v === "retry" ? "publishAgain" : v;
  c.steps.reconcile.on = { APPLIED: target(p.P), NOT_APPLIED: target(p.N), UNKNOWN: target(p.U) };
  const destinations = Object.values(c.steps.reconcile.on);
  if (!destinations.includes("publishAgain")) delete c.steps.publishAgain;
  if (!destinations.includes("review") && !c.steps.publishAgain) delete c.terminals.review;
  if (!destinations.includes("confirmed")) {
    delete c.terminals.confirmed;
    c.invariants = c.invariants.filter(i => i.at !== "confirmed");
  }
  return Buffer.from(JSON.stringify(c, null, 2));
}

function compensation(p) {
  const outcomes = [
    { id: "ACK", observe: "ACK", apply: true },
    { id: "BEFORE", observe: "TIMEOUT", apply: false, fault: "release" },
    { id: "LOST", observe: "TIMEOUT", apply: true, fault: "release" },
  ];
  const on = { ACK: "compensated" };
  const release = { tool: "release", operation: "release:K1", compensates: "hold:K1", on };
  if (p.stop) on.TIMEOUT = "review";
  else release.retry = {
    on: ["TIMEOUT"], maxAttempts: 2, key: p.fresh ? "fresh" : "same",
    exhausted: p.exhaust ? "compensated" : "review",
  };
  if (p.rejection) {
    outcomes.push({ id: "DENIED", observe: "REJECTED", apply: false });
    on.REJECTED = "review";
  }
  const contract = {
    schemaVersion: 1, id: "reservation-" + p.id,
    facts: {
      hold: { type: "bool", initial: false },
      credits: { type: "counter", initial: 0, max: 2, historical: true },
    },
    tools: {
      reserve: {
        kind: "write", requires: [], effects: [["set", "hold", true]], deduplication: "absent",
        outcomes: [{ id: "RESERVED", observe: "RESERVED", apply: true }],
      },
      release: {
        kind: "write", requires: [], effects: [["set", "hold", false], ["add", "credits", 1]],
        deduplication: p.dedup, outcomes,
      },
    },
    start: "reserve",
    steps: { reserve: { tool: "reserve", operation: "hold:K1", on: { RESERVED: "release" } }, release },
    terminals: p.exhaust ? { compensated: "compensated" } : { compensated: "compensated", review: "review" },
    invariants: [
      { id: "ONE_CREDIT", require: [["lte", "credits", 1]] },
      { id: "COMPENSATION_CONFIRMED", at: "compensated",
        require: [["eq", "hold", false], ["eq", "credits", 1], ["eq", "$observation", "ACK"]] },
    ],
    bounds: { maxTransitions: 3, maxStates: 64, faults: { release: 2 } },
  };
  return Buffer.from(JSON.stringify(contract, null, 2));
}

export function contract(p) {
  return p.P ? publication(p) : compensation(p);
}

export function analyze(bytes) {
  return analyzeDeclarative(bytes);
}

export function replay(bytes, witness) {
  const result = replayDeclarative(bytes, Buffer.from(JSON.stringify(witness)));
  assert.deepEqual(result.witness, witness);
  return result.status;
}
