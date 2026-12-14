import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { validateContract } from "../src/contract.ts";
import { CONTRACT_LIMITS, CONTRACT_SCHEMA_V1 } from "../src/contract-schema.ts";

const examples = new URL("../fixtures/contracts/", import.meta.url);
const names = ["artifact-publication-repaired", "artifact-publication-unsafe", "artifact-publication-unknown",
  "voucher-repaired", "voucher-unknown", "voucher", "warehouse-abort", "warehouse-repaired", "warehouse-unknown", "warehouse"];

function fixture(name = "voucher-repaired") {
  // Use ordinary JSON here so negative tests can deliberately break the contract shape.
  return JSON.parse(readFileSync(new URL(`${name}.json`, examples), "utf8"));
}

function accepted(value: unknown): void {
  const result = validateContract(Buffer.from(JSON.stringify(value)));
  assert.ok(result.ok, JSON.stringify(result));
}

function invalid(input: Uint8Array, code: string, path: string): void {
  const result = validateContract(input);
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some((item) => item.code === code && item.path === path), JSON.stringify(result));
}

function rejected(value: unknown, code: string, path: string): void {
  invalid(Buffer.from(JSON.stringify(value)), code, path);
}

function withProbe() {
  const value = fixture();
  delete value.steps.issue.retry;
  value.steps.issue.on.TIMEOUT = "lookup";
  value.tools.lookup = { kind: "probe", certainty: "authoritative", fault: "lookup" };
  value.bounds.faults.lookup = 1;
  value.steps.lookup = { tool: "lookup", reconciles: "voucher:O-17", on: {
    APPLIED: "verified", NOT_APPLIED: "reissue", UNKNOWN: "review",
  } };
  value.steps.reissue = { tool: "issueVoucher", operation: "voucher:O-17", on: { ACK: "complete", TIMEOUT: "review" } };
  value.terminals.verified = "success";
  value.invariants.push({ id: "CONFIRMED_BY_PROBE", at: "verified", require: [["eq", "$observation", "APPLIED"], ["gte", "issued", 1]] });
  return value;
}

test("all ten declarative fixtures validate, including intentionally unsafe policies", () => {
  const files = readdirSync(examples).filter((name) => name.endsWith(".json")).sort();
  assert.deepEqual(files, names.map((name) => `${name}.json`).sort());
  for (const file of files) {
    const result = validateContract(readFileSync(new URL(file, examples)));
    assert.ok(result.ok, `${file}: ${JSON.stringify(result)}`);
    assert.equal(result.contract.schemaVersion, 1);
  }
});

test("a probe can reconcile a dominating write and route to a forward same-key write", () => {
  const value = withProbe();
  accepted(value);
  value.tools.lookup = { kind: "probe", certainty: "unknown" };
  delete value.bounds.faults.lookup;
  value.steps.lookup.on = { UNKNOWN: "review" };
  delete value.steps.reissue;
  delete value.terminals.verified;
  value.invariants.pop();
  accepted(value);
});

test("rejects malformed JSON, trailing data, a BOM, and invalid UTF-8", () => {
  invalid(Buffer.from('{"v": [1,]}'), "malformed-json", "/v/1");
  invalid(Buffer.from('{"v": "\\x"}'), "malformed-json", "/v");
  invalid(Buffer.from('{} {}'), "malformed-json", "");
  invalid(Buffer.from('\uFEFF{}'), "malformed-json", "");
  invalid(Uint8Array.from([0x22, 0xc0, 0xaf, 0x22]), "invalid-utf8", "");
});

test("duplicate property detection uses decoded JSON keys and escaped JSON Pointers", () => {
  invalid(Buffer.from(String.raw`{"a/b~c":{"a":1,"\u0061":2}}`), "duplicate-key", "/a~1b~0c/a");
  invalid(Buffer.from('{"schemaVersion":0,"schemaVersion":1}'), "duplicate-key", "/schemaVersion");
});

test("plain integer notation prevents precision loss before shape validation", () => {
  for (const token of ["0.5", "1.0", "1e0", "1.00000000000000001", "1e-999"]) {
    invalid(Buffer.from(`{"facts":{"stock":{"initial":${token}}}}`), "number-format", "/facts/stock/initial");
  }
  const example = JSON.stringify(fixture()).replace('"maxStates":100', '"maxStates":9007199254740993');
  invalid(Buffer.from(example), "type-mismatch", "/bounds/maxStates");
});

test("input accepts the byte ceiling, rejects larger input, and bounds container nesting", () => {
  const original = JSON.stringify(fixture());
  const exact = Buffer.from(original.padEnd(CONTRACT_LIMITS.bytes, " "));
  assert.equal(exact.length, CONTRACT_LIMITS.bytes);
  assert.equal(validateContract(exact).ok, true);
  invalid(Buffer.concat([exact, Buffer.from(" ")]), "input-limit", "");
  const nested = (depth: number) => Buffer.from("[".repeat(depth) + "0" + "]".repeat(depth));
  invalid(nested(CONTRACT_LIMITS.depth), "type-mismatch", "");
  invalid(nested(CONTRACT_LIMITS.depth + 1), "input-limit", "/0".repeat(CONTRACT_LIMITS.depth));
});

test("unsupported versions, unknown fields, and missing fields have exact paths", () => {
  rejected({ ...fixture(), schemaVersion: 2 }, "unsupported-version", "/schemaVersion");
  rejected({ ...fixture(), "extra/path~": 1 }, "unknown-field", "/extra~1path~0");
  const value = fixture();
  value.tools.issueVoucher.outcomes[0].script = "throw new Error('no')";
  delete value.steps.issue.tool;
  rejected(value, "unknown-field", "/tools/issueVoucher/outcomes/0/script");
  rejected(value, "missing-field", "/steps/issue/tool");
});

test("identifiers reject prototype keys, unsafe characters, line breaks, and reserved observations", () => {
  const value = fixture();
  Object.defineProperty(value.facts, "__proto__", { value: { type: "bool", initial: false }, enumerable: true });
  value.id = "unsafe\n";
  value.steps.issue.operation = "../../../release";
  value.tools.issueVoucher.outcomes[0].observe = "NONE";
  rejected(value, "unsafe-identifier", "/facts/__proto__");
  rejected(value, "unsafe-identifier", "/id");
  rejected(value, "unsafe-identifier", "/steps/issue/operation");
  rejected(value, "unsafe-identifier", "/tools/issueVoucher/outcomes/0/observe");
  assert.equal(Object.getPrototypeOf(value.facts), Object.prototype);
});

test("fact declarations, comparison tuples, and updates are structurally typed", () => {
  const value = fixture();
  value.facts.prepared.initial = "false";
  value.facts.issued.initial = true;
  value.tools.issueVoucher.effects[0] = ["eval", "issued", 1];
  value.invariants[0].require[0] = ["lte", "issued", 1, "extra"];
  rejected(value, "type-mismatch", "/facts/prepared/initial");
  rejected(value, "type-mismatch", "/facts/issued/initial");
  rejected(value, "invalid-variant", "/tools/issueVoucher/effects/0/0");
  rejected(value, "array-size", "/invariants/0/require/0");
});

test("predicate literals need matching facts and preconditions cannot inspect hidden observation fields", () => {
  const value = fixture();
  value.tools.prepareOrder.requires.push(["eq", "$observation", "NONE"]);
  value.tools.issueVoucher.requires.push(["gte", "prepared", 1]);
  value.invariants[0].require.push(["eq", "prepared", 1]);
  value.invariants[1].require[1][2] = "MISSING_ACK";
  rejected(value, "hidden-reference", "/tools/prepareOrder/requires/1/1");
  rejected(value, "fact-type", "/tools/issueVoucher/requires/1/1");
  rejected(value, "fact-type", "/invariants/0/require/1/2");
  rejected(value, "invalid-observation", "/invariants/1/require/1/2");
});

test("fact, tool, start, terminal scope, and outcome references cannot dangle", () => {
  const value = fixture();
  value.start = "complete";
  value.steps.prepare.tool = "noTool";
  value.steps.issue.on.ACK = "noTerminal";
  value.tools.issueVoucher.effects[0][1] = "noFact";
  value.tools.issueVoucher.outcomes[1].fault = "noPool";
  value.invariants[1].at = "issue";
  rejected(value, "invalid-reference", "/start");
  rejected(value, "invalid-reference", "/steps/prepare/tool");
  rejected(value, "invalid-reference", "/steps/issue/on/ACK");
  rejected(value, "invalid-reference", "/tools/issueVoucher/effects/0/1");
  rejected(value, "invalid-reference", "/tools/issueVoucher/outcomes/1/fault");
  rejected(value, "invalid-reference", "/invariants/1/at");
});

test("counter domain and historical counter constraints reject bad initial values and mutations", () => {
  const value = fixture("warehouse");
  value.facts.available.initial = 3;
  value.facts.restockCredits.initial = 1;
  value.tools.releaseStock.effects[2][2] = -1;
  rejected(value, "counter-domain", "/facts/available/initial");
  rejected(value, "historical-counter", "/facts/restockCredits/initial");
  rejected(value, "historical-counter", "/tools/releaseStock/effects/2/2");
  value.tools.releaseStock.effects[2] = ["set", "restockCredits", true];
  rejected(value, "fact-type", "/tools/releaseStock/effects/2/1");
});

test("atomic updates cannot write a fact twice or use an operation of the wrong type", () => {
  const value = fixture();
  value.tools.issueVoucher.effects.push(["set", "issued", false], ["add", "prepared", 1]);
  rejected(value, "duplicate-effect", "/tools/issueVoucher/effects/1/1");
  rejected(value, "fact-type", "/tools/issueVoucher/effects/1/1");
  rejected(value, "fact-type", "/tools/issueVoucher/effects/2/1");
});

test("outcome IDs and invariant IDs are unique and all writes keep a fault-free outcome", () => {
  const value = fixture();
  value.tools.issueVoucher.outcomes[0].fault = "issue";
  value.tools.issueVoucher.outcomes[2].id = "TIMEOUT_NO_EFFECT";
  value.invariants[1].id = value.invariants[0].id;
  rejected(value, "no-fault-free-outcome", "/tools/issueVoucher/outcomes");
  rejected(value, "duplicate-outcome", "/tools/issueVoucher/outcomes/2/id");
  rejected(value, "duplicate-invariant", "/invariants/1/id");
});

test("routes cover every observation exactly once, even at a zero fault budget", () => {
  const value = fixture();
  value.bounds.faults.issue = 0;
  accepted(value);
  value.steps.issue.on.TIMEOUT = "review";
  value.steps.issue.on.IMPOSSIBLE = "review";
  delete value.steps.issue.on.ACK;
  rejected(value, "missing-route", "/steps/issue/on/ACK");
  rejected(value, "overlapping-route", "/steps/issue/retry/on/0");
  rejected(value, "unexpected-route", "/steps/issue/on/IMPOSSIBLE");
  value.steps.issue.retry.on.push("TIMEOUT");
  rejected(value, "duplicate-item", "/steps/issue/retry/on/1");
});

test("explicit workflow cycles and duplicate node IDs are rejected", () => {
  const value = fixture();
  value.steps.issue.retry.exhausted = "prepare";
  rejected(value, "cycle", "/steps/prepare");
  value.terminals.issue = "review";
  rejected(value, "duplicate-node", "/steps/issue");
});

test("unreachable steps and terminals and unused tools, facts, and budgets are rejected", () => {
  const value = fixture();
  value.steps.orphan = { ...value.steps.prepare, operation: "orphan" };
  value.terminals.orphanedTerminal = "review";
  value.tools.orphanedTool = value.tools.prepareOrder;
  value.facts.orphanedFact = { type: "bool", initial: false };
  value.bounds.faults.orphanedPool = 0;
  rejected(value, "unreachable-node", "/steps/orphan");
  rejected(value, "unreachable-node", "/terminals/orphanedTerminal");
  rejected(value, "unused-declaration", "/tools/orphanedTool");
  rejected(value, "unused-declaration", "/facts/orphanedFact");
  rejected(value, "unused-declaration", "/bounds/faults/orphanedPool");
});

test("parallel graph routes cannot give one operation two non-dominating owner candidates", () => {
  const value = withProbe();
  value.steps.prepare.on.ANOTHER = "reissue";
  value.tools.prepareOrder.outcomes.push({ id: "ANOTHER", observe: "ANOTHER", apply: true });
  rejected(value, "operation-owner", "/steps/issue/operation");
  rejected(value, "operation-owner", "/steps/reissue/operation");
});

test("forward reuse requires matching tools and the same key mode as the owner", () => {
  const value = withProbe();
  value.tools.otherIssue = value.tools.issueVoucher;
  value.steps.reissue.tool = "otherIssue";
  value.steps.reissue.retry = { on: ["TIMEOUT"], maxAttempts: 2, key: "fresh", exhausted: "review" };
  delete value.steps.reissue.on.TIMEOUT;
  rejected(value, "operation-tool", "/steps/reissue/tool");
  rejected(value, "retry-key", "/steps/reissue/retry/key");
});

test("compensators and probes must reference distinct dominating operations", () => {
  const value = fixture("warehouse");
  value.steps.release.compensates = "release:W-21";
  value.steps.reserve.compensates = "booking:W-21";
  rejected(value, "operation-dominance", "/steps/release/compensates");
  rejected(value, "operation-dominance", "/steps/reserve/compensates");
  value.steps.release.compensates = "missing:W-21";
  rejected(value, "invalid-reference", "/steps/release/compensates");

  const probe = withProbe();
  probe.steps.lookup.reconciles = "missing:O-17";
  rejected(probe, "invalid-reference", "/steps/lookup/reconciles");
  probe.steps.lookup.reconciles = "voucher:O-17";
  probe.tools.prepareOrder.outcomes.push({ id: "TO_LOOKUP", observe: "TO_LOOKUP", apply: true });
  probe.steps.prepare.on.TO_LOOKUP = "lookup";
  // Use a separate operation for the forward write so the lookup reference alone fails dominance.
  probe.steps.reissue.operation = "new:O-17";
  rejected(probe, "operation-dominance", "/steps/lookup/reconciles");
});

test("forward reuse of a compensator cannot change the operation it compensates", () => {
  const value = fixture("warehouse");
  delete value.steps.release.retry;
  value.steps.release.on = { RELEASE_ACK: "aborted", RELEASE_REJECTED: "review", RELEASE_TIMEOUT: "releaseAgain" };
  value.steps.releaseAgain = { ...value.steps.release, on: {
    RELEASE_ACK: "aborted", RELEASE_REJECTED: "review", RELEASE_TIMEOUT: "review",
  } };
  accepted(value);
  value.steps.releaseAgain.compensates = "booking:W-21";
  rejected(value, "compensation-target", "/steps/releaseAgain/compensates");
});

test("write and probe steps constrain which fields and fault policies are legal", () => {
  const value = withProbe();
  delete value.steps.issue.operation;
  value.steps.prepare.reconciles = "voucher:O-17";
  value.steps.lookup.operation = "read:O-17";
  delete value.steps.lookup.reconciles;
  value.tools.lookup.certainty = "unknown";
  rejected(value, "missing-operation", "/steps/issue/operation");
  rejected(value, "step-kind", "/steps/prepare/reconciles");
  rejected(value, "step-kind", "/steps/lookup/operation");
  rejected(value, "missing-reconciliation", "/steps/lookup/reconciles");
  rejected(value, "probe-fault", "/tools/lookup/fault");
});

test("resource ceilings accept boundary values and reject oversized structured inputs", () => {
  const value = fixture();
  value.bounds.maxStates = CONTRACT_LIMITS.states;
  value.bounds.maxTransitions = CONTRACT_LIMITS.transitions;
  value.steps.issue.retry.maxAttempts = CONTRACT_LIMITS.attempts;
  value.bounds.faults.issue = CONTRACT_LIMITS.faults;
  accepted(value);
  value.bounds.maxStates++;
  value.bounds.maxTransitions++;
  value.steps.issue.retry.maxAttempts++;
  value.bounds.faults.issue++;
  value.facts.issued.max = CONTRACT_LIMITS.magnitude + 1;
  rejected(value, "integer-range", "/bounds/maxStates");
  rejected(value, "integer-range", "/bounds/maxTransitions");
  rejected(value, "integer-range", "/steps/issue/retry/maxAttempts");
  rejected(value, "integer-range", "/bounds/faults/issue");
  rejected(value, "integer-range", "/facts/issued/max");
  const excessiveFacts = Object.fromEntries(Array.from({ length: CONTRACT_LIMITS.facts + 1 }, (_, n) => [`f${n}`, { type: "bool", initial: true }]));
  rejected({ ...fixture(), facts: excessiveFacts }, "map-size", "/facts");
  const oversized = fixture();
  while (oversized.tools.issueVoucher.outcomes.length <= CONTRACT_LIMITS.outcomes) {
    oversized.tools.issueVoucher.outcomes.push({ id: `EXTRA${oversized.tools.issueVoucher.outcomes.length}`, observe: "ACK", apply: true });
  }
  rejected(oversized, "array-size", "/tools/issueVoucher/outcomes");
});

test("four independent unknown guarantees fit the cap but a fifth is rejected", () => {
  const value = fixture("voucher-unknown");
  function append(index: number): void {
    const parent = index === 1 ? "prepare" : `stage${index - 1}`;
    const stage = `stage${index}`;
    value.steps[parent].on.PREPARED = stage;
    value.tools[stage] = { ...value.tools.prepareOrder, deduplication: "unknown" };
    value.steps[stage] = { tool: stage, operation: stage, on: { PREPARED: "issue" } };
  }
  for (const i of [1, 2, 3]) append(i);
  accepted(value);
  append(4);
  rejected(value, "assumption-limit", "/tools/stage4/deduplication");
});

test("CLI retains structural validation and analyzes versioned declarative contracts", (t) => {
  function call(...args: string[]) {
    return spawnSync(process.execPath, ["src/cli.ts", ...args], { encoding: "utf8" });
  }
  const schema = call("schema");
  assert.equal(schema.status, 0, schema.stderr);
  assert.deepEqual(JSON.parse(schema.stdout), CONTRACT_SCHEMA_V1);
  const path = "fixtures/contracts/voucher-repaired.json";
  const valid = call("validate", path);
  assert.equal(valid.status, 0, valid.stderr);
  assert.deepEqual(JSON.parse(valid.stdout), { ok: true, schemaVersion: 1, id: "voucher-o17-repaired" });
  const invalid = call("validate", "fixtures/voucher.json");
  assert.equal(invalid.status, 2);
  assert.equal(JSON.parse(invalid.stdout).ok, false);

  const folder = mkdtempSync(join(tmpdir(), "agentpreflight-contract-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const big = join(folder, "big.json");
  writeFileSync(big, Buffer.alloc(CONTRACT_LIMITS.bytes + 100, 32));
  const limit = call("validate", big);
  assert.equal(limit.status, 2);
  assert.equal(JSON.parse(limit.stdout).diagnostics[0].code, "input-limit");
  const analysis = call("analyze", path, "--json");
  assert.equal(analysis.status, 0, analysis.stderr);
  assert.equal(JSON.parse(analysis.stdout).verdict, "pass-within-bounds");
});
