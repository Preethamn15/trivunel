import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DECLARATIVE_WITNESS_LIMIT } from "../src/contract-json.ts";
import { serializeAnalysis } from "../src/report-assembly.ts";
import { REPORT_LIMIT } from "../src/report-schema.ts";
import type { PortableReport } from "../src/report.ts";

function report(name: string): PortableReport {
  return JSON.parse(readFileSync(new URL(`../docs/examples/reports/${name}.json`, import.meta.url), "utf8"));
}

test("the shared output boundary rejects an oversized witness before returning either artifact", () => {
  const input = report("voucher");
  const original = serializeAnalysis(input);
  const trace = input.counterexamples[0].witness.proof.trace;
  // Budget injection at the serializer boundary. Do not expand the contract schema.
  Object.assign(trace.initial.world.facts, { padding: "é".repeat(DECLARATIVE_WITNESS_LIMIT / 2) });
  assert.ok(Buffer.byteLength(JSON.stringify(input)) < REPORT_LIMIT);
  assert.throws(() => serializeAnalysis(input), /Witness exceeds 1024 KiB/);
  assert.ok(original.witnessText?.endsWith("\n"));
});

test("the shared output boundary rejects an oversized report even if its bounded verdict would pass", () => {
  const input = report("voucher-repaired");
  assert.equal(input.gate.status, "passed");
  Object.assign(input, { padding: "é".repeat(REPORT_LIMIT / 2) });
  assert.throws(() => serializeAnalysis(input), /Report exceeds 4096 KiB/);
});
