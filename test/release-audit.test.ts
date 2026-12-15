import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { GATE_EXIT } from "../src/cli-arguments.ts";
import { decodeBoundedJson } from "../src/contract-json.ts";
import { readReport } from "../src/report-validation.ts";

const voucher = "fixtures/contracts/voucher-repaired.json";
const json = (value: unknown) => Buffer.from(JSON.stringify(value));

function scratch(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "agentpreflight-release-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function cli(exit: number, ...args: string[]) {
  const result = spawnSync(process.execPath, ["src/cli.ts", ...args], { encoding: "utf8", timeout: 5_000 });
  assert.ifError(result.error);
  assert.equal(result.status, exit, result.stderr);
  return result;
}

function example(name: string) {
  return JSON.parse(readFileSync(`docs/examples/reports/${name}.json`, "utf8"));
}

test("zero-transition bounds expose the live initial frontier through the production gate", (t) => {
  const contract = JSON.parse(readFileSync(voucher, "utf8"));
  contract.bounds.maxTransitions = 0;
  const path = join(scratch(t), "zero.json");
  writeFileSync(path, json(contract));
  cli(0, "validate", path);
  for (const [input, flags, declared] of [[path, [], 0], [voucher, ["--max-transitions", "0"], 4]] as const) {
    const result = cli(GATE_EXIT.incomplete, "analyze", input, "--gate", "--json", ...flags);
    const report = readReport(Buffer.from(result.stdout));
    // A zero horizon admits the initial state and no tool dispatches.
    assert.equal(report.coverage.statesExplored, 1);
    assert.equal(report.coverage.horizonFrontier, 1);
    assert.equal(report.coverage.complete, false);
    assert.equal(report.bounds.declared.maxTransitions, declared);
    assert.equal(report.bounds.effective.maxTransitions, 0);
    assert.equal(report.completion.byWorld[0].terminals[0].reachableWithoutViolation, "undetermined");
  }
});

test("a false initial invariant still blocks a zero-transition run and reproduces without a dispatch", (t) => {
  const contract = JSON.parse(readFileSync(voucher, "utf8"));
  contract.bounds.maxTransitions = 0;
  contract.invariants.push({ id: "PREPARED_AT_START", require: [["eq", "prepared", true]] });
  const directory = scratch(t);
  const input = join(directory, "zero-violation.json");
  const reportPath = join(directory, "zero-violation.report.json");
  writeFileSync(input, json(contract));
  const result = cli(GATE_EXIT.violation, "analyze", input, "--gate", "--json", "--export-report", reportPath);
  const report = readReport(Buffer.from(result.stdout));
  assert.equal(report.coverage.complete, false);
  const proof = report.counterexamples[0].witness.proof;
  assert.equal(proof.invariant, "invariant/PREPARED_AT_START");
  assert.deepEqual(proof.trace.steps, []);
  assert.deepEqual(proof.trace.initial.controller.operationAttempts, {});
  const replay = cli(0, "replay", input, reportPath, "--json");
  assert.equal(JSON.parse(replay.stdout).status, "reproduced");
});

test("a report cannot claim a pass with missing or repeated provider alternatives", () => {
  const pass = example("voucher-repaired");
  pass.declaredGuarantees.issueVoucher.deduplication = "unknown";
  assert.throws(() => readReport(json(pass)), /assumption worlds disagree with declared guarantees/);
  pass.assumptionWorlds[0].guarantees = { issueVoucher: "guaranteed" };
  assert.throws(() => readReport(json(pass)), /omits or repeats/);
  const conditional = example("voucher-unknown");
  conditional.assumptionWorlds[1].guarantees = conditional.assumptionWorlds[0].guarantees;
  assert.throws(() => readReport(json(conditional)), /omits or repeats/);
});

test("contradictory terminal classifications, unsafe counts, and witness snapshots are rejected", () => {
  const completion = example("voucher-unknown");
  completion.completion.byWorld[1].terminals[0].classification = "compensated";
  assert.throws(() => readReport(json(completion)), /terminal states disagree/);
  const pass = example("voucher-repaired");
  pass.completion.byWorld[0].terminals[0].unsafeStates = 1;
  assert.throws(() => readReport(json(pass)), /terminal states disagree/);

  const conditional = example("voucher-unknown");
  conditional.counterexamples[0].witness.proof.trace.steps[0].state.assumptionWorld = "world-1";
  assert.throws(() => readReport(json(conditional)), /snapshots or call annotations disagree/);
  const unsafe = example("voucher");
  unsafe.counterexamples[0].witness.proof.trace.steps.at(-1).state.hasViolation = false;
  assert.throws(() => readReport(json(unsafe)), /must end in a violated state/);
});

test("escaped lone surrogates are rejected and terminal diagnostics escape directional controls", (t) => {
  assert.deepEqual(decodeBoundedJson(json({ text: "👋" }), "JSON", 100), { value: { text: "👋" } });
  const unpaired = decodeBoundedJson(json({ text: "\uD800" }), "JSON", 100);
  assert.ok("diagnostic" in unpaired);
  assert.equal(unpaired.diagnostic.code, "invalid-unicode");
  const input = join(scratch(t), "unicode.json");
  const contract = JSON.parse(readFileSync(voucher, "utf8"));
  contract["field\u202e"] = true;
  writeFileSync(input, json(contract));
  const result = cli(2, "validate", input, "--human");
  assert.match(result.stderr, /field\\u202e/);
  assert.equal(result.stderr.includes("\u202e"), false);
});

test("export aliases cannot overwrite or leave staging files in a private test directory", (t) => {
  const directory = scratch(t);
  const target = join(directory, "target");
  const alias = join(directory, "alias");
  mkdirSync(target);
  symlinkSync(target, alias, "dir");
  const output = join(target, "report.json");
  const sameOutput = join(alias, "report.json");
  cli(2, "analyze", voucher, "--export-report", output, "--export-witness", sameOutput);
  assert.deepEqual(readdirSync(target), []);
  const original = join(directory, "existing");
  writeFileSync(original, "sentinel");
  symlinkSync(original, output);
  cli(2, "analyze", voucher, "--export-report", output);
  assert.equal(readFileSync(original, "utf8"), "sentinel");
  assert.deepEqual(readdirSync(target), ["report.json"]);
});

test("the CLI rejects a nonregular input without waiting for a writer", { skip: process.platform === "win32" }, (t) => {
  const path = join(scratch(t), "pipe");
  const create = spawnSync("mkfifo", [path], { encoding: "utf8", timeout: 1_500 });
  assert.ifError(create.error);
  assert.equal(create.status, 0, create.stderr);
  const result = cli(2, "validate", path);
  assert.match(result.stderr, /regular input file/);
});

test("a staging permission error blocks the gate without publishing a report", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const directory = scratch(t);
  const output = join(directory, "blocked");
  mkdirSync(output, { mode: 0o500 });
  try {
    const result = cli(2, "analyze", voucher, "--gate", "--export-report", join(output, "report.json"));
    assert.match(result.stderr, /Cannot write .*\((EACCES|EPERM)\)/);
    assert.deepEqual(readdirSync(output), []);
  } finally {
    chmodSync(output, 0o700);
  }
});
