import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readReport } from "../src/report-validation.ts";
import { REPORT_LIMIT } from "../src/report-schema.ts";
import { validateContract } from "../src/contract.ts";

const repo = fileURLToPath(new URL("../", import.meta.url));
const cli = join(repo, "src/cli.ts");
const gate = join(repo, "scripts/ci-gate.ts");
const contract = (name: string) => join(repo, "fixtures/contracts", `${name}.json`);
const legacy = (name: string) => join(repo, "fixtures", `${name}.json`);

const referenceExits = {
  voucher: 1, "voucher-repaired": 0, "voucher-unknown": 2,
  warehouse: 1, "warehouse-abort": 1, "warehouse-repaired": 0, "warehouse-unknown": 2,
} as const;
const reportExits = {
  voucher: 1, "voucher-repaired": 0, "voucher-unknown": 3, warehouse: 1, "warehouse-abort": 1,
  "warehouse-repaired": 0, "warehouse-unknown": 3, "artifact-publication-unsafe": 1,
  "artifact-publication-repaired": 0, "artifact-publication-unknown": 0,
} as const;
const verdicts = { 0: "pass-within-bounds", 1: "violation", 3: "conditional-risk" } as const;
const existingWitnesses = [
  ["replay", legacy("voucher"), "voucher-counterexample"],
  ["replay", legacy("warehouse"), "warehouse-duplicate-counterexample"],
  ["replay", legacy("warehouse-abort"), "warehouse-residual-counterexample"],
  ["replay-contract", contract("voucher"), "declarative-voucher"],
  ["replay-contract", contract("warehouse"), "declarative-warehouse-duplicate"],
  ["replay-contract", contract("warehouse-abort"), "declarative-warehouse-residual"],
  ["replay-contract", contract("artifact-publication-unsafe"), "declarative-artifact-publication"],
] as const;

function run(entry: string, args: string[], stdout: "pipe" | number = "pipe") {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd: repo, encoding: "utf8", stdio: ["ignore", stdout, "pipe"],
    timeout: 40_000, killSignal: "SIGKILL", maxBuffer: REPORT_LIMIT * 2,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

function runCli(expected: number, ...args: string[]): string {
  const result = run(cli, args);
  assert.equal(result.status, expected, `${args[0]}: ${result.stderr}`);
  assert.equal(result.stderr, "");
  return result.stdout;
}

function verifyFixtures(output: string) {
  const reports = join(output, "reports");
  const witnesses = join(output, "witnesses");
  const validation = join(output, "validation");
  for (const path of [reports, witnesses, validation]) mkdirSync(path);

  const jsonFiles = (directory: string) => readdirSync(join(repo, directory)).filter((file) => file.endsWith(".json")).sort();
  assert.deepEqual(jsonFiles("fixtures"), Object.keys(referenceExits).map((name) => `${name}.json`).sort());
  assert.deepEqual(jsonFiles("fixtures/contracts"), Object.keys(reportExits).map((name) => `${name}.json`).sort());
  const remainingReports = new Set(jsonFiles("docs/examples/reports"));
  for (const [name, exit] of Object.entries(referenceExits)) runCli(exit, "analyze", legacy(name));
  let matchedReports = 0;
  let newWitnesses = 0;
  for (const [name, exit] of Object.entries(reportExits)) {
    const input = contract(name);
    const reportPath = join(reports, `${name}.json`);
    const witnessPath = join(witnesses, `${name}.json`);
    const legacyExit = exit === 3 ? 2 : exit;
    runCli(legacyExit, "analyze-contract", input);
    const validated = runCli(0, "validate", input, "--json");
    assert.equal(JSON.parse(validated).ok, true, name);
    writeFileSync(join(validation, `${name}.json`), validated);

    const exportWitness = exit === 0 ? [] : ["--export-witness", witnessPath];
    const raw = runCli(exit, "analyze", input, "--gate", "--json", "--export-report", reportPath, ...exportWitness);
    assert.equal(readFileSync(reportPath, "utf8"), raw, name);
    const report = readReport(Buffer.from(raw));
    assert.equal(report.verdict, verdicts[exit], name);
    assert.equal(JSON.parse(runCli(0, "validate", "--report", reportPath)).ok, true, name);

    if (remainingReports.delete(`${name}.json`)) {
      assert.equal(raw, readFileSync(join(repo, "docs/examples/reports", `${name}.json`), "utf8"), name);
      matchedReports++;
    }
    if (exit !== 0) {
      for (const proof of [reportPath, witnessPath]) {
        assert.equal(JSON.parse(runCli(0, "replay", input, proof, "--json")).status, "reproduced", name);
      }
      newWitnesses++;
    }
  }
  assert.equal(matchedReports, 9);
  assert.deepEqual([...remainingReports], [], "Every published example report must have a verified contract");
  for (const [command, input, id] of existingWitnesses) {
    const raw = runCli(0, command, input, join(repo, "docs/evidence", `${id}.json`));
    assert.equal(JSON.parse(raw).status, "reproduced", id);
  }
  const rejected = run(cli, ["replay", contract("voucher-repaired"), join(witnesses, "voucher.json"), "--json"]);
  assert.equal(rejected.status, 5);
  assert.equal(rejected.stdout, "");
  assert.match(rejected.stderr, /mismatched contract/);

  const benchmark = runCli(0, "analyze", join(repo, "fixtures/benchmarks/branching-1023.json"), "--gate", "--json");
  assert.equal(readReport(Buffer.from(benchmark)).coverage.statesExplored, 1023);

  return {
    legacyAnalyses: Object.keys(referenceExits).length, declarativeAnalyses: Object.keys(reportExits).length,
    matchedReports, newWitnesses, existingWitnessReplays: existingWitnesses.length,
    mismatchedReplayExit: rejected.status, benchmarkStates: 1023,
  };
}

function verifyGate(output: string) {
  const cases = join(output, "gate-cases");
  mkdirSync(cases);
  const inputs = mkdtempSync(join(tmpdir(), "agentpreflight-ci-inputs-"));
  const results: { scenario: string; exitCode: number; reportProduced: boolean }[] = [];

  function verify(name: string, model: string, expected: number, options: {
    flags?: string[];
    stdout?: number;
    reason?: string;
    coverageComplete?: boolean;
    diagnostic?: RegExp;
  } = {}) {
    const out = join(cases, name);
    const result = run(gate, ["--contract", model, "--output", out, ...(options.flags ?? [])], options.stdout);
    assert.equal(result.status, expected, `${name}: ${result.stderr}`);
    const metadata = JSON.parse(readFileSync(join(out, "exit.json"), "utf8"));
    assert.equal(metadata.exitCode, expected, name);
    assert.equal(metadata.cliExitCode, expected, name);
    const diagnostic = readFileSync(join(out, "diagnostics.txt"), "utf8");
    if (options.diagnostic) assert.match(diagnostic, options.diagnostic);
    else assert.equal(diagnostic, "", name);
    if (options.reason) {
      const report = readReport(readFileSync(join(out, "analysis.json")));
      assert.equal(report.gate.reason, options.reason, name);
      assert.equal(report.coverage.complete, options.coverageComplete ?? true, name);
      assert.equal(metadata.reportPresent, true, name);
    } else {
      assert.equal(metadata.reportPresent, false, name);
    }
    results.push({ scenario: name, exitCode: result.status, reportProduced: metadata.reportPresent });
    console.log(`${name}: exit ${expected}`);
  }

  try {
    const invalid = join(inputs, "invalid.json");
    writeFileSync(invalid, '{"schemaVersion":9}');
    const invalidValidation = runCli(2, "validate", invalid, "--json");
    assert.match(invalidValidation, /unsupported-version/);
    writeFileSync(join(output, "validation", "invalid.json"), invalidValidation);

    const parsed = validateContract(readFileSync(contract("voucher-repaired")));
    assert.ok(parsed.ok);
    const reviewPath = join(inputs, "review-only.json");
    writeFileSync(reviewPath, JSON.stringify({
      ...parsed.contract, id: "ci-review-only",
      steps: { ...parsed.contract.steps, issue: { ...parsed.contract.steps.issue, on: { ACK: "review" } } },
      terminals: { review: "review" }, invariants: parsed.contract.invariants.filter(({ at }) => !at),
    }));

    verify("unsafe", contract("voucher"), 1, { reason: "violation" });
    for (const name of ["voucher-repaired", "warehouse-repaired", "artifact-publication-repaired"]) {
      verify(name, contract(name), 0, { reason: "passed", flags: ["--require-completion"] });
    }
    verify("conditional", contract("voucher-unknown"), 3, { reason: "conditional-risk" });
    verify("incomplete", contract("warehouse-repaired"), 4, {
      reason: "incomplete", coverageComplete: false, flags: ["--max-transitions", "2"],
    });
    verify("invalid-contract", invalid, 2, { diagnostic: /unsupported-version/ });
    verify("review-only-default", reviewPath, 0, { reason: "passed" });
    verify("review-only-completion-required", reviewPath, 7, { reason: "completion-required", flags: ["--require-completion"] });

    const stale = join(cases, "voucher-repaired");
    const previous = readFileSync(join(stale, "exit.json"), "utf8");
    const reused = run(gate, ["--contract", contract("voucher"), "--output", stale]);
    assert.equal(reused.status, 2);
    assert.match(reused.stderr, /new, writable directory/);
    assert.equal(readFileSync(join(stale, "exit.json"), "utf8"), previous);
    results.push({ scenario: "existing-output-directory", exitCode: reused.status, reportProduced: false });
    console.log(`existing-output-directory: exit ${reused.status}`);

    // Supply a non-writable stdout to the real CLI via the gate wrapper.
    const readOnly = openSync(devNull, "r");
    try {
      verify("unexpected-stdout-failure", contract("voucher-repaired"), 6, {
        stdout: readOnly, reason: "passed", diagnostic: /Failed to write command output/,
      });
    } finally {
      closeSync(readOnly);
    }
  } finally {
    writeFileSync(join(output, "gate-results.json"), `${JSON.stringify(results, null, 2)}\n`);
    rmSync(inputs, { recursive: true, force: true });
  }
}

const [destination, extra] = process.argv.slice(2);
if (!destination || extra !== undefined) {
  console.error("Usage: node scripts/verify-ci.ts NEW_OUTPUT_DIRECTORY");
  process.exitCode = 2;
} else {
  const output = resolve(destination);
  mkdirSync(output, { mode: 0o700 });
  const fixtures = verifyFixtures(output);
  writeFileSync(join(output, "fixture-results.json"), `${JSON.stringify(fixtures, null, 2)}\n`);
  console.log(JSON.stringify(fixtures));
  verifyGate(output);
}
