import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readReport } from "../src/report-validation.ts";

const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const example = (name: string) => JSON.parse(readFileSync(`docs/examples/reports/${name}.json`, "utf8"));
const fixture = (name: string) => `fixtures/contracts/${name}.json`;

function run(script: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", timeout: 10_000 });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test("H1: the CI gate follows filesystem lookup and preserves the requested output directory", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "trivunel-path-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  mkdirSync(join(directory, "actual", "inner"), { recursive: true });
  symlinkSync(join(directory, "actual", "inner"), join(directory, "current"), "junction");
  writeFileSync(join(directory, "actual", "check.json"), readFileSync(fixture("voucher")));
  writeFileSync(join(directory, "check.json"), readFileSync(fixture("voucher-repaired")));
  const path = `${directory}/current/../check.json`;
  const output = `${directory}/current/../gate`;
  const direct = run("src/cli.ts", "analyze", path, "--gate", "--require-completion", "--json");
  assert.equal(direct.status, 1);
  const gate = run("scripts/ci-gate.ts", "--contract", path, "--output", output, "--require-completion");
  const missing = run("scripts/ci-gate.ts", "--contract", `${directory}/missing/../check.json`, "--output", join(directory, "missing-gate"));
  assert.deepEqual([gate.status, missing.status, existsSync(join(directory, "gate"))], [1, 2, false]);
  const report = readReport(readFileSync(join(directory, "actual", "gate", "analysis.json")));
  assert.deepEqual(report, JSON.parse(direct.stdout));
  assert.equal(existsSync(join(directory, "missing-gate", "analysis.json")), false);
  assert.equal(JSON.parse(readFileSync(join(directory, "missing-gate", "exit.json"), "utf8")).cliExitCode, 2);

  const dash = join(directory, "-contract.json");
  writeFileSync(dash, readFileSync(fixture("voucher")));
  const child = spawnSync(process.execPath, [join(process.cwd(), "scripts/ci-gate.ts"), "--contract=-contract.json", "--output=-gate"], {
    cwd: directory, encoding: "utf8", timeout: 10_000,
  });
  assert.ifError(child.error);
  assert.equal(child.status, 1);
  assert.equal(readReport(readFileSync(join(directory, "-gate", "analysis.json"))).contract.canonicalHash, report.contract.canonicalHash);
});

test("M1: impossible report coverage, terminal counts and shortest-witness summaries are rejected", () => {
  const zero = example("voucher-repaired");
  zero.bounds.effective.maxTransitions = 0;
  const total = example("voucher-repaired");
  total.coverage.statesExplored = 2;
  const empty = example("voucher-repaired");
  empty.completion.byWorld[0].terminals = [];
  empty.reviewOutcomes = [];
  empty.completion.reachableInEveryWorld = false;
  const terminal = example("voucher");
  terminal.completion.byWorld[0].terminals[0].unsafeStates = 0;
  const shortest = example("voucher");
  shortest.findings.push({ ...shortest.findings[0], rule: "invariant/OTHER", shortestTransitions: 1 });
  const frontier = example("voucher-repaired");
  frontier.coverage.complete = false;
  frontier.coverage.horizonFrontier = frontier.coverage.statesExplored;
  frontier.verdict = "incomplete";
  frontier.gate = { ...frontier.gate, status: "blocked", reason: "incomplete" };
  for (const row of frontier.completion.byWorld[0].terminals) if (!row.safeStates) row.reachableWithoutViolation = "undetermined";
  for (const row of frontier.reviewOutcomes) if (!row.safeStates) row.reachableWithoutViolation = "undetermined";
  const mutants = { zero, total, empty, terminal, shortest, frontier };
  const accepted = Object.entries(mutants).filter(([, report]) => {
    try { readReport(json(report)); return true; } catch { return false; }
  }).map(([name]) => name);
  assert.deepEqual(accepted, []);
});

test("M2: assumption worlds, budgets and declared model context bind to report replay", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "trivunel-report-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const swapped = example("voucher-unknown");
  [swapped.assumptionWorlds[0].guarantees, swapped.assumptionWorlds[1].guarantees] =
    [swapped.assumptionWorlds[1].guarantees, swapped.assumptionWorlds[0].guarantees];
  const faults = example("voucher");
  faults.bounds.faults.issue = 0;
  const guarantee = example("voucher");
  guarantee.declaredGuarantees.issueVoucher.deduplication = "guaranteed";
  const bounds = example("voucher");
  bounds.bounds.declared.maxStates++;
  const results = [];
  for (const [name, report, model] of [
    ["swapped", swapped, "voucher-unknown"], ["faults", faults, "voucher"],
    ["guarantee", guarantee, "voucher"], ["bounds", bounds, "voucher"],
  ] as const) {
    const path = join(directory, name + ".json");
    writeFileSync(path, json(report));
    results.push([name, run("src/cli.ts", "validate", "--report", path).status, run("src/cli.ts", "replay", fixture(model), path).status]);
  }
  assert.deepEqual(results, [["swapped", 2, 5], ["faults", 2, 5], ["guarantee", 2, 5], ["bounds", 0, 5]]);
});

test("L1: report imports reject inconsistent dispatch and outcome annotations", () => {
  const outcome = example("voucher");
  outcome.counterexamples[0].calls[1].outcome = "TIMEOUT_NO_EFFECT";
  const missing = example("voucher");
  delete missing.counterexamples[0].calls[1].outcome;
  const dispatch = example("voucher");
  dispatch.counterexamples[0].calls[1].dispatch = "blocked";
  const mutants = { outcome, missing, dispatch };
  const accepted = Object.entries(mutants).filter(([, report]) => {
    try { readReport(json(report)); return true; } catch { return false; }
  }).map(([name]) => name);
  assert.deepEqual(accepted, []);
});
