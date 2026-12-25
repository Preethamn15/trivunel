import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir, arch, platform, release } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { policies } from "./policies.mjs";
import { oracle, expected } from "./oracle.mjs";
import { conventional, inject } from "./fault-tests.mjs";
import { contract, analyze, replay } from "./contracts.mjs";

const protocol = readFileSync(new URL("PROTOCOL.md", import.meta.url));
const sha = createHash("sha256").update(protocol).digest("hex");
assert.equal(sha, "8b145437597fd9a220452691a92f6e551339d957cff496c82b82e8f4163b0eca");
const output = process.argv[2] ?? mkdtempSync(join(tmpdir(), "recovery-"));
if (process.argv[2]) mkdirSync(output);
const save = (name, data) => writeFileSync(join(output, name), data, { flag: "wx" });
const inputs = policies.map(p => ({ p, bytes: contract(p) }));
const methods = ["A", "B", "C"];
const rows = [];
const key = x => x.world + ":" + x.path;
const paths = list => list.map(key).sort();
const failed = list => list.filter(x => x.rules.length);
function verifyTests(p, method, truth) {
  const actual = conventional(p, method);
  assert.equal(new Set(paths(actual)).size, actual.length);
  if (method === "B") assert.deepEqual(paths(actual), paths(truth));
  for (const x of actual) assert.deepEqual(x, truth.find(y => key(y) === key(x)));
  const first = failed(actual)[0];
  if (first) assert.deepEqual(inject(p, first.world, first.path), first);
  return { covered: paths(actual), failures: paths(failed(actual)), witness: first ?? null };
}

function verifyAnalysis(p, bytes, truth) {
  const result = analyze(bytes);
  assert.ok(result.coverage.complete, p.id);
  const errors = failed(truth);
  const worlds = [...new Set(truth.map(x => x.world))];
  const unsafe = new Set(errors.map(x => x.world));
  const expectedStatus = !errors.length ? "pass-within-bounds" : unsafe.size === worlds.length ? "violation" : "conditional-risk";
  assert.equal(result.safety.status, expectedStatus, p.id);
  const worldName = id => result.assumptions.find(w => w.id === id).guarantees.release ?? p.dedup ?? "absent";
  assert.deepEqual(result.assumptions.map(w => worldName(w.id)).sort(), worlds.sort());
  for (const w of result.completion) {
    const entries = truth.filter(x => x.world === worldName(w.assumptionWorld));
    for (const t of w.terminals) {
      const matching = entries.filter(x => x.terminal === t.terminal);
      assert.equal(t.unsafeStates > 0, matching.some(x => x.rules.length > 0), p.id + " " + t.terminal);
      assert.equal(t.safeStates > 0, matching.some(x => !x.rules.length), p.id + " " + t.terminal);
    }
  }
  const expectedRules = [...new Set(errors.flatMap(x => x.rules))].sort();
  assert.deepEqual(result.safety.findings.map(f => f.rule.split("/").at(-1)).sort(), expectedRules);
  for (const finding of result.safety.findings) {
    const affected = errors.filter(x => x.rules.includes(finding.rule.split("/").at(-1)));
    assert.deepEqual(finding.worlds.map(worldName).sort(), [...new Set(affected.map(x => x.world))].sort());
    assert.equal(finding.shortestTransitions, Math.min(...affected.map(x => x.path.length)) + Number(!p.P));
  }
  const witness = result.safety.counterexample;
  let first = null;
  if (errors.length) {
    assert.equal(replay(bytes, witness), "reproduced");
    const { trace, invariant } = witness.proof;
    const symbols = { ACK_APPLIED: "A", TIMEOUT_NO_EFFECT: "B", TIMEOUT_APPLIED: "L",
      ACK: "A", BEFORE: "B", LOST: "L", APPLIED: "P", NOT_APPLIED: "N", FAULT: "U" };
    const path = trace.steps.map(s => symbols[s.transition.split("/").at(-1)] ?? "").join("");
    const world = worldName(trace.initial.assumptionWorld);
    first = errors.find(x => x.world === world && x.path === path);
    assert.ok(first, p.id + " " + path);
    assert.ok(first.rules.includes(invariant.split("/").at(-1)));
    const end = trace.steps.at(-1).state;
    assert.equal(end.world.history[p.P ? "publications" : "credits"], first.count);
    assert.equal(end.controller.position.id, first.terminal);
    assert.equal(trace.steps.length, Math.min(...errors.map(x => x.path.length)) + Number(!p.P));
  } else assert.equal(witness, null);
  save(p.id + ".analysis.json", JSON.stringify(result, null, 2));
  return { inferredCoverage: paths(truth), verdict: result.safety.status, witness: first };
}

for (const { p, bytes } of inputs) {
  const truth = oracle(p.id);
  const errors = failed(truth);
  assert.deepEqual([...new Set(errors.map(x => x.path))].sort(), expected[p.id].split(" ").filter(Boolean).sort());
  if (["C2", "C8"].includes(p.id)) assert.ok(errors.every(x => x.world === "absent"));
  if (p.id === "C6") assert.equal(errors.filter(x => x.world === "guaranteed").length, 4);
  save(p.id + ".contract.json", bytes);
  rows.push({ id: p.id, truth, A: verifyTests(p, "A", truth), B: verifyTests(p, "B", truth), C: verifyAnalysis(p, bytes, truth) });
}
const main = rows.slice(0, 16);
const summary = methods.map(method => {
  const unsafe = main.filter(r => failed(r.truth).length);
  const detected = unsafe.filter(r => r[method].witness);
  const sum = f => main.reduce((n, r) => n + f(r), 0);
  return {
    method, detected: detected.length, missed: unsafe.length - detected.length,
    falseAlarms: main.filter(r => !failed(r.truth).length && r[method].witness).length,
    schedules: sum(r => (r[method].covered ?? r[method].inferredCoverage).length),
    possible: sum(r => r.truth.length), replayed: detected.length,
    failingSchedules: method === "C" ? null : sum(r => r[method].failures.length),
    possibleFailures: sum(r => failed(r.truth).length),
  };
});
const samples = { A: [], B: [], C: [] };
for (let i = 0; i < 35; i++) {
  for (let j = 0; j < 3; j++) {
    const method = methods[(i + j) % 3];
    const start = performance.now();
    for (const { p, bytes } of inputs.slice(0, 16)) {
      if (method === "C") analyze(bytes);
      else conventional(p, method);
    }
    const ms = performance.now() - start;
    if (i >= 5) samples[method].push(ms);
  }
}
const timings = methods.map(method => {
  const sorted = samples[method].slice().sort((a, b) => a - b);
  return { method, medianMs: (sorted[14] + sorted[15]) / 2, q1Ms: sorted[7], q3Ms: sorted[22] };
});
const environment = { node: process.version, platform: platform(), arch: arch(), release: release() };
const data = { sha, environment, summary, rows, timings, samples };
save("results.json", JSON.stringify(data, null, 2));
console.log(JSON.stringify({ output, environment, summary, timings }, null, 2));
