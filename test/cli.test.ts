import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { parseArguments } from "../src/cli-arguments.ts";
import { CONTRACT_LIMITS, CONTRACT_SCHEMA_V1 } from "../src/contract-schema.ts";
import { checkStructure } from "../src/contract-structure.ts";
import { DECLARATIVE_WITNESS_LIMIT } from "../src/declarative.ts";
import { REPORT_LIMIT, REPORT_SCHEMA_V1 } from "../src/report-schema.ts";
import { encodeJson, makeReport, readReport, replayFromReport } from "../src/report.ts";
import { validateContract } from "../src/contract.ts";

const fixture = (name: string) => `fixtures/contracts/${name}.json`;
const run = (...args: string[]) => spawnSync(process.execPath, ["src/cli.ts", ...args], {
  encoding: "utf8", timeout: 10_000, maxBuffer: REPORT_LIMIT + 1,
});
function expectExit(code: number, ...args: string[]) {
  const result = run(...args);
  assert.ifError(result.error);
  assert.equal(result.status, code, result.stderr);
  return result;
}

function sandbox(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "agentpreflight-cli-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return (name: string) => join(path, name);
}

function jsonFile(path: string, body: unknown) {
  writeFileSync(path, JSON.stringify(body));
  return path;
}

function reportFor(code: number, name: string, ...options: string[]) {
  const result = expectExit(code, "analyze", fixture(name), "--json", "--gate", ...options);
  assert.equal(result.stderr, "");
  return readReport(Buffer.from(result.stdout));
}

test("CLI parsing accepts options around positional arguments and an end-of-options separator", () => {
  const result = parseArguments(["analyze", "--json", "--max-states", "2", "--", "-local.json"]);
  assert.equal(result.command, "analyze");
  assert.deepEqual(result.positions, ["-local.json"]);
  assert.equal(result.values.get("--max-states"), "2");
  assert.ok(result.flags.has("--json"));
});

test("CLI rejects unknown, repeated, missing, conflicting and extra arguments", () => {
  for (const args of [
    ["constructor"], ["analyze"], ["validate", "a", "b"], ["schema", "--human"], ["analyze", "a", "--max-states"],
    ["analyze", "a", "--magic"], ["analyze", "a", "--json", "--json"], ["replay", "a", "b", "--json", "--human"],
    ["analyze", "a", "--export", "x", "--export-witness", "y"], ["replay", "", "b"], ["validate", "--", "x", "--json"],
  ]) assert.throws(() => parseArguments(args));
  const failure = expectExit(2, "analyze", fixture("voucher"), "--extra");
  assert.equal(failure.stdout, "");
  assert.match(failure.stderr, /Unknown option/);
});

test("help is available globally and from a command, and version has a machine format", () => {
  for (const args of [[], ["help"], ["--help"], ["analyze", "--help"]]) {
    const result = expectExit(0, ...args);
    assert.match(result.stdout, /Usage: trivunel COMMAND/);
    assert.match(result.stdout, /--require-completion/);
    assert.equal(result.stderr, "");
  }
  assert.match(expectExit(0, "--version").stdout, /Trivunel \d+\.\d+\.\d+/);
  const versions = JSON.parse(expectExit(0, "version", "--json").stdout);
  assert.equal(versions.report, REPORT_SCHEMA_V1.properties?.reportVersion.const);
  assert.equal(versions.cli, JSON.parse(readFileSync("package.json", "utf8")).version);
});

test("schema emits the selected closed v1 schema and validation supports JSON and human output", () => {
  assert.deepEqual(JSON.parse(expectExit(0, "schema").stdout), CONTRACT_SCHEMA_V1);
  assert.deepEqual(JSON.parse(expectExit(0, "schema", "--report").stdout), REPORT_SCHEMA_V1);
  assert.deepEqual(JSON.parse(expectExit(0, "validate", fixture("voucher"), "--json").stdout), {
    ok: true, schemaVersion: 1, id: "voucher-o17",
  });
  assert.match(expectExit(0, "validate", fixture("voucher"), "--human").stdout, /Contract voucher-o17 is valid/);
});

test("human analysis exposes verdict, completion, live frontier, and evidence-based advice", () => {
  const result = expectExit(1, "analyze", fixture("voucher"), "--human");
  assert.match(result.stdout, /voucher-o17 \| violation/);
  assert.match(result.stdout, /Live frontier 0/);
  assert.match(result.stdout, /Valid completion in every world reached \(informational\)/);
  assert.match(result.stdout, /Use one stable request key/);
  assert.match(result.stdout, /Assumes/);
  assert.equal(result.stderr, "");
});

test("the gate distinguishes unsafe, repaired and conditional policies", () => {
  const unsafe = reportFor(1, "voucher");
  assert.equal(unsafe.verdict, "violation");
  assert.equal(unsafe.coverage.complete, true);
  assert.equal(unsafe.gate.status, "blocked");
  assert.equal(unsafe.counterexamples[0].witness.proof.trace.steps.length, 3);
  const safe = reportFor(0, "voucher-repaired", "--require-completion");
  assert.equal(safe.verdict, "pass-within-bounds");
  assert.equal(safe.completion.reachableInEveryWorld, true);
  assert.equal(safe.gate.status, "passed");
  const conditional = reportFor(3, "voucher-unknown");
  assert.equal(conditional.gate.reason, "conditional-risk");
  assert.deepEqual(conditional.conditionalFindings, ["invariant/AT_MOST_ONE_VOUCHER"]);
  assert.deepEqual(conditional.assumptionWorlds.map(({ guarantees }) => guarantees.issueVoucher), ["guaranteed", "absent"]);
  assert.deepEqual(conditional.declaredGuarantees.issueVoucher, { kind: "write", deduplication: "unknown" });
});

test("gate preserves mixed violation and conditional findings alongside incomplete coverage", () => {
  const found = reportFor(1, "warehouse-abort", "--max-states", "7", "--require-completion");
  assert.equal(found.gate.reason, "violation");
  assert.equal(found.coverage.stateLimitReached, true);
  assert.equal(found.coverage.complete, false);
  assert.match(found.findings.find(({ rule }) => rule === "invariant/ABORT_WITHOUT_RESIDUAL_EFFECTS")
    ?.recommendations[0]?.action ?? "", /before claiming compensation is complete/);
  const conditional = reportFor(3, "warehouse-unknown", "--max-states", "26", "--require-completion");
  assert.equal(conditional.gate.reason, "conditional-risk");
  assert.equal(conditional.coverage.stateLimitReached, true);
  assert.equal(conditional.coverage.complete, false);
});

test("the gate fails closed on state, horizon and runtime cutoffs", (t) => {
  const low = reportFor(4, "voucher-repaired", "--max-states", "1");
  assert.equal(low.coverage.stateLimitReached, true);
  assert.equal(low.gate.reason, "incomplete");
  const horizon = reportFor(4, "warehouse-repaired", "--max-transitions", "2");
  assert.equal(horizon.coverage.horizonFrontier, 1);
  assert.equal(horizon.bounds.effective.maxTransitions, 2);
  assert.equal(horizon.bounds.declared.maxTransitions, 4);
  const contract = JSON.parse(readFileSync(fixture("warehouse-repaired"), "utf8"));
  contract.tools.reserveStock.effects[0][2] = -2;
  const path = jsonFile(sandbox(t)("runtime.json"), contract);
  const result = expectExit(4, "analyze", path, "--json", "--gate");
  const report = readReport(Buffer.from(result.stdout));
  assert.equal(report.coverage.complete, false);
  assert.equal(report.runtimeDiagnostics[0].diagnostic.code, "counter-out-of-domain");
});

test("the optional completion condition distinguishes review-only reachability from safe completion", (t) => {
  const model = JSON.parse(readFileSync(fixture("voucher-repaired"), "utf8"));
  model.steps.issue.on.ACK = "review";
  delete model.terminals.complete;
  model.invariants = model.invariants.filter(({ at }: { at?: string }) => !at);
  const input = jsonFile(sandbox(t)("review-only.json"), model);
  for (const code of [0, 7]) {
    const flags = code === 7 ? ["--require-completion"] : [];
    const result = expectExit(code, "analyze", input, "--json", "--gate", ...flags);
    const report = readReport(Buffer.from(result.stdout));
    assert.equal(report.verdict, "pass-within-bounds");
    assert.equal(report.completion.reachableInEveryWorld, false);
    assert.equal(report.reviewOutcomes[0].reachableWithoutViolation, "reachable");
    assert.equal(report.gate.reason, code === 7 ? "completion-required" : "passed");
  }
  assert.equal(reportFor(0, "artifact-publication-unknown").reviewOutcomes[0].safeStates, 2);
});

test("bounds can only be narrowed to positive integers and do not change contract identity", () => {
  for (const [flag, value] of [["--max-states", "0"], ["--max-states", "101"],
    ["--max-transitions", "5"], ["--max-transitions", "1e0"], ["--max-states", "99999999999999999"]]) {
    const error = expectExit(2, "analyze", fixture("voucher"), flag, value);
    assert.match(error.stderr, /declared limit/);
    assert.equal(error.stdout, "");
  }
  const full = reportFor(1, "voucher");
  const narrow = reportFor(1, "voucher", "--max-states", "7", "--max-transitions", "3");
  assert.equal(full.contract.canonicalHash, narrow.contract.canonicalHash);
  assert.deepEqual(full.counterexamples, narrow.counterexamples);
});

test("canonical stdout matches the exported report and supports both kinds of replay", (t) => {
  const path = sandbox(t);
  const reportPath = path("report.json");
  const witnessPath = path("witness.json");
  const result = expectExit(1, "analyze", fixture("voucher"), "--json", "--export-report", reportPath, "--export-witness", witnessPath);
  assert.equal(result.stdout, readFileSync(reportPath, "utf8"));
  const report = readReport(Buffer.from(result.stdout));
  assert.deepEqual(checkStructure(REPORT_SCHEMA_V1, report), []);
  const { witness, calls } = report.counterexamples[0];
  assert.deepEqual(JSON.parse(readFileSync(witnessPath, "utf8")), witness);
  assert.equal(calls[1].tool, "issueVoucher");
  assert.equal(calls[1].outcome, "TIMEOUT_APPLIED");
  const lost = witness.proof.trace.steps[1].state;
  assert.equal(lost.controller.observation, "TIMEOUT");
  assert.equal(lost.controller.operationAttempts["voucher:O-17"], 1);
  assert.equal(lost.remainingFaults.issue, 0);
  assert.equal(lost.world.facts.prepared, true);
  assert.equal(lost.world.history.issued, 1);
  for (const sample of [reportPath, witnessPath, "docs/evidence/declarative-voucher.json"]) {
    const replay = expectExit(0, "replay", fixture("voucher"), sample, "--json");
    assert.deepEqual(JSON.parse(replay.stdout), { status: "reproduced", witness });
  }
  assert.deepEqual(JSON.parse(expectExit(0, "validate", "--report", reportPath, "--json").stdout),
    { ok: true, reportVersion: 1, id: "voucher-o17" });
});

test("canonical reports are byte-identical across repeated runs and key reordering", (t) => {
  const input = fixture("warehouse-unknown");
  const first = expectExit(3, "analyze", input, "--json").stdout;
  for (let run = 1; run < 10; run++) assert.equal(expectExit(3, "analyze", input, "--json").stdout, first);
  const contract = JSON.parse(readFileSync(input, "utf8"), (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse()) : value);
  const reordered = jsonFile(sandbox(t)("reordered.json"), contract);
  assert.equal(expectExit(3, "analyze", reordered, "--json").stdout, first);
  assert.ok(!first.includes(process.cwd()));
});

test("output destinations are exclusive and preflight rejects directories, dangling links and shared paths", (t) => {
  const path = sandbox(t);
  const witnessPath = path("witness.json");
  const reportPath = path("report.json");
  const dir = path("folder");
  mkdirSync(dir);
  symlinkSync(path("absent"), path("link.json"));
  writeFileSync(witnessPath, "sentinel");
  for (const destination of [dir, path("link.json"), path("missing/child.json"), `${dir}/`, fixture("voucher")]) {
    const result = expectExit(2, "analyze", fixture("voucher"), "--export-report", destination);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /output/i);
  }
  expectExit(2, "analyze", fixture("voucher"), "--export-report", reportPath, "--export-witness", witnessPath);
  assert.equal(existsSync(reportPath), false);
  assert.equal(readFileSync(witnessPath, "utf8"), "sentinel");
  expectExit(2, "analyze", fixture("voucher"), "--export-report", reportPath, "--export-witness", path("folder/../report.json"));
  assert.equal(existsSync(reportPath), false);
});

test("bad contract input and unavailable files produce a stable invalid-input exit", (t) => {
  const path = sandbox(t);
  const bad = path("bad.json");
  writeFileSync(bad, '{"schemaVersion":42}');
  const result = expectExit(2, "analyze", bad, "--json");
  assert.match(result.stderr, /unsupported-version/);
  assert.equal(result.stdout, "");
  assert.match(expectExit(2, "analyze", path("absent")).stderr, /Cannot read/);
  assert.match(expectExit(2, "validate", path(".")).stderr, /regular input file/);
  writeFileSync(bad, '{"\\u001b[31m":[],"\\u001b[31m":[]}');
  const diagnostic = expectExit(2, "validate", bad, "--human");
  assert.ok(!diagnostic.stderr.includes("\x1b"));
  assert.match(diagnostic.stderr, /duplicate-key/);
});

test("report validation rejects unexpected shapes, inconsistent results and unsupported versions", (t) => {
  const path = sandbox(t)("report.json");
  const valid = expectExit(1, "analyze", fixture("voucher"), "--json").stdout;
  for (const [from, to, error] of [
    ['"reportVersion":1', '"reportVersion":2', /Unsupported report version/],
    ['"prepared":false', '"prepared":"<markup>"', /Invalid report/],
    ['"verdict":"violation"', '"verdict":"pass-within-bounds"', /summary disagrees/],
    ['"status":"blocked"', '"status":"passed"', /gate disagree/],
  ] as const) {
    assert.ok(valid.includes(from));
    writeFileSync(path, valid.replace(from, to));
    const result = expectExit(2, "validate", "--report", path);
    assert.match(result.stderr, error);
    assert.equal(result.stdout, "");
  }
  writeFileSync(path, '{"reportVersion":1,"reportVersion":1}');
  assert.match(expectExit(2, "validate", "--report", path).stderr, /Duplicate JSON property/);
});

test("incomplete analysis can still export its report when exploration found no witness", (t) => {
  const path = sandbox(t);
  const report = path("report.json");
  const witness = path("witness.json");
  const result = expectExit(4, "analyze", fixture("voucher-repaired"), "--json", "--max-states", "1",
    "--export-report", report, "--export-witness", witness);
  assert.match(result.stderr, /No witness was available/);
  assert.equal(existsSync(witness), false);
  assert.equal(readFileSync(report, "utf8"), result.stdout);
  assert.equal(readReport(Buffer.from(result.stdout)).coverage.complete, false);
});

test("checked-in portable examples are canonical and their embedded witnesses replay", () => {
  const examples = {
    voucher: "violation", "voucher-repaired": "pass-within-bounds", "voucher-unknown": "conditional-risk",
    warehouse: "violation", "warehouse-repaired": "pass-within-bounds", "warehouse-unknown": "conditional-risk",
    "artifact-publication-unsafe": "violation", "artifact-publication-repaired": "pass-within-bounds",
    "artifact-publication-unknown": "pass-within-bounds",
  };
  for (const [name, expected] of Object.entries(examples)) {
    const validated = validateContract(readFileSync(fixture(name)));
    assert.ok(validated.ok, name);
    const { contract } = validated;
    const bytes = readFileSync(`docs/examples/reports/${name}.json`);
    const report = readReport(bytes);
    assert.equal(report.verdict, expected, name);
    assert.equal(encodeJson(makeReport(contract, contract.bounds, false), REPORT_LIMIT, "Report"), bytes.toString(), name);
    if (report.counterexamples.length) assert.equal(replayFromReport(contract, report).status, "reproduced", name);
  }
});

test("replay rejects tampered embedded state, changed call annotations and a mismatched contract", (t) => {
  const path = sandbox(t)("report.json");
  const canonical = expectExit(1, "analyze", fixture("voucher"), "--json").stdout;
  const variant = JSON.parse(canonical);
  variant.counterexamples[0].witness.proof.trace.steps[1].state.world.history.issued = 2;
  const rejected = expectExit(5, "replay", fixture("voucher"), jsonFile(path, variant), "--json");
  assert.equal(rejected.stdout, "");
  assert.match(rejected.stderr, /does not reproduce/);
  variant.counterexamples[0] = JSON.parse(canonical).counterexamples[0];
  variant.counterexamples[0].calls[0].tool = "incorrect";
  assert.match(expectExit(5, "replay", fixture("voucher"), jsonFile(path, variant)).stderr, /annotations/);
  writeFileSync(path, canonical);
  assert.match(expectExit(5, "replay", fixture("voucher-repaired"), path).stderr, /mismatched contract/);
  writeFileSync(path, expectExit(0, "analyze", fixture("voucher-repaired"), "--json").stdout);
  assert.match(expectExit(5, "replay", fixture("voucher-repaired"), path).stderr, /no replayable counterexample/);
});

test("contract, report and witness byte budgets fail closed", (t) => {
  const file = sandbox(t)("oversized.json");
  writeFileSync(file, Buffer.alloc(CONTRACT_LIMITS.bytes + 1, 32));
  assert.match(expectExit(2, "analyze", file, "--gate").stderr, /exceeds 256 KiB/);
  writeFileSync(file, Buffer.alloc(REPORT_LIMIT + 1, 32));
  assert.match(expectExit(2, "validate", "--report", file).stderr, /exceeds 4096 KiB/);
  assert.match(expectExit(5, "replay", fixture("voucher"), file).stderr, /exceeds 4096 KiB/);
  writeFileSync(file, "{}".padEnd(DECLARATIVE_WITNESS_LIMIT + 1));
  assert.match(expectExit(5, "replay", fixture("voucher"), file).stderr, /Witness exceeds 1024 KiB/);
  assert.throws(() => encodeJson("é", 4, "Report"), /exceeds/);
});

test("unexpected stdout failure cannot leave a successful gate exit", (t) => {
  const input = sandbox(t)("read-only-descriptor");
  writeFileSync(input, "");
  const descriptor = openSync(input, "r");
  try {
    const result = spawnSync(process.execPath, ["src/cli.ts", "analyze", fixture("voucher-repaired"), "--json", "--gate"], {
      encoding: "utf8", stdio: ["ignore", descriptor, "pipe"], timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 6, result.stderr);
    assert.match(result.stderr, /Failed to write command output/);
  } finally {
    closeSync(descriptor);
  }
});

test("prototype commands retain their JSON and original exit codes", () => {
  const legacy = expectExit(2, "analyze", "fixtures/voucher-unknown.json");
  assert.equal(JSON.parse(legacy.stdout).safety.status, "conditional-risk");
  const alias = expectExit(2, "analyze-contract", fixture("voucher-unknown"));
  assert.equal(JSON.parse(alias.stdout).safety.status, "conditional-risk");
  const replay = expectExit(0, "replay-contract", fixture("voucher"), "docs/evidence/declarative-voucher.json");
  assert.equal(JSON.parse(replay.stdout).status, "reproduced");
  const invalid = expectExit(2, "analyze", "fixtures/voucher-unknown.json", "--gate");
  assert.match(invalid.stderr, /declarative contract/);
});
