import { EXIT, GATE_EXIT } from "../../src/cli-arguments.ts";
import { decodeBoundedJson } from "../../src/contract-json.ts";
import { CONTRACT_LIMITS, CONTRACT_SCHEMA_V1 } from "../../src/contract-schema.ts";
import { checkStructure } from "../../src/contract-structure.ts";
import { isRecord, matchesKeys } from "../../src/model-input.ts";
import { REPORT_LIMIT } from "../../src/report-schema.ts";
import { readReport } from "../../src/report-validation.ts";
import { runCli, ToolFailure } from "./cli-boundary.ts";

const common = {
  inputSchema: {
    type: "object" as const,
    properties: {
      contract: { type: "string", maxLength: CONTRACT_LIMITS.bytes, description: "Inline contract JSON text, up to 256 KiB in UTF-8." },
    },
    required: ["contract"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

export const tools = [
  { name: "validate_contract", description: "Validate inline declarative contract JSON and return structured CLI diagnostics.", ...common },
  { name: "analyze_contract", description: "Analyze inline declarative contract JSON. A successful tool call can report a violation, conditional risk, or incomplete exploration.", ...common },
];

function diagnostic(value: unknown) {
  return isRecord(value) && matchesKeys(value, Object.hasOwn(value, "offset")
    ? ["code", "path", "message", "offset"] : ["code", "path", "message"]) &&
    typeof value.code === "string" && typeof value.path === "string" && typeof value.message === "string" &&
    (!Object.hasOwn(value, "offset") || (Number.isSafeInteger(value.offset) && Number(value.offset) >= 0));
}

function validationResult(exitCode: number, stdout: Buffer) {
  const decoded = decodeBoundedJson(stdout, "CLI validation response", REPORT_LIMIT);
  const value = "value" in decoded ? decoded.value : null;
  if (isRecord(value)) {
    if (exitCode === EXIT.success && matchesKeys(value, ["ok", "schemaVersion", "id"]) &&
        value.ok === true && value.schemaVersion === 1 && typeof value.id === "string" &&
        checkStructure(CONTRACT_SCHEMA_V1.properties.id, value.id).length === 0) {
      return { valid: true, contract: { id: value.id, schemaVersion: value.schemaVersion }, diagnostics: [], limits: CONTRACT_LIMITS };
    }
    if (exitCode === EXIT.invalid && matchesKeys(value, ["ok", "diagnostics"]) &&
        value.ok === false && Array.isArray(value.diagnostics) && value.diagnostics.length > 0 && value.diagnostics.every(diagnostic)) {
      return { valid: false, contract: null, diagnostics: value.diagnostics, limits: CONTRACT_LIMITS };
    }
  }
  throw new ToolFailure("CLI returned a malformed or inconsistent validation response.");
}

export function analysisResult(exitCode: number, stdout: Buffer) {
  if (exitCode === EXIT.invalid) throw new ToolFailure("The CLI rejected the contract. Use validate_contract for diagnostics.");
  if (exitCode === EXIT.incomplete && stdout.length === 0) throw new ToolFailure("The CLI could not produce a bounded report.");
  if (![EXIT.success, EXIT.violation, EXIT.conditional, EXIT.incomplete].some((expected) => exitCode === expected)) {
    throw new ToolFailure("The CLI did not complete analysis.");
  }
  const report = readReport(stdout);
  if (report.gate.requireCompletion || GATE_EXIT[report.gate.reason] !== exitCode) {
    throw new ToolFailure("CLI report and process exit disagree.");
  }
  return { cliExitCode: exitCode, report };
}

export async function callTool(name: string, args: unknown, signal: AbortSignal, timeoutMs: number) {
  if (name !== "validate_contract" && name !== "analyze_contract") throw new ToolFailure("Unknown tool.");
  if (!isRecord(args) || !matchesKeys(args, ["contract"]) || typeof args.contract !== "string") {
    throw new ToolFailure("Provide only a contract field containing inline JSON text.");
  }
  const command = name === "validate_contract" ? "validate" : "analyze";
  const result = await runCli(command, args.contract, signal, timeoutMs);
  if (signal.aborted) throw new ToolFailure("CLI request canceled.");
  if (command === "validate") {
    if (result.hasStderr) throw new ToolFailure("The CLI did not complete validation.");
    return validationResult(result.exitCode, result.stdout);
  }
  if (result.hasStderr && result.exitCode !== EXIT.invalid && result.exitCode !== EXIT.incomplete) {
    throw new ToolFailure("The CLI did not complete analysis.");
  }
  // A cutoff that could not serialize a canonical report has no report to inspect.
  return analysisResult(result.exitCode, result.stdout);
}
