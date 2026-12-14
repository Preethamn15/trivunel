import { EXIT, CliError, parseArguments, usage } from "./cli-arguments.ts";
import type { Arguments } from "./cli-arguments.ts";
import { readInput, writeOutputs } from "./cli-files.ts";
import { decodeBoundedJson } from "./contract-json.ts";
import { CONTRACT_LIMITS, CONTRACT_SCHEMA_V1 } from "./contract-schema.ts";
import type { ContractV1 } from "./contract-schema.ts";
import { validateContract } from "./contract.ts";
import type { ContractValidation } from "./contract.ts";
import {
  analyzeContract, DECLARATIVE_WITNESS_LIMIT, INTERPRETER_SEMANTICS_VERSION, replayContract,
} from "./declarative.ts";
import { isRecord } from "./model-input.ts";
import { REPORT_LIMIT, REPORT_SCHEMA_V1, REPORT_VERSION } from "./report-schema.ts";
import { encodeJson, makeReport, readReport, replayFromReport, ReportError } from "./report.ts";
import type { PortableReport } from "./report.ts";
import { analyzeVoucher, parseVoucherModel, replayVoucher } from "./voucher.ts";
import { analyzeWarehouse, parseWarehouseModel, replayWarehouse } from "./warehouse.ts";
import { CHECKER_VERSION, WitnessError } from "./witness.ts";
import pkg from "../package.json" with { type: "json" };

const LEGACY_LIMIT = 1024 * 1024;
const gateExit = {
  passed: EXIT.success, violation: EXIT.violation, "conditional-risk": EXIT.conditional,
  incomplete: EXIT.incomplete, "completion-required": EXIT.completion,
} as const;

function diagnose(message: string): void {
  // Imported keys and paths can contain terminal controls, including ANSI escapes.
  process.stderr.write(`${message.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`);
}

function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

function printJson(value: unknown): void {
  print(JSON.stringify(value, null, 2));
}

function diagnostics(result: Extract<ContractValidation, { ok: false }>): string {
  return result.diagnostics.slice(0, 20).map(({ path, code, message }) =>
    `${JSON.stringify(path || "/")} [${code}] ${message}`).join("\n");
}

function contractFrom(bytes: Uint8Array): ContractV1 {
  const result = validateContract(bytes);
  if (!result.ok) throw new CliError(diagnostics(result));
  return result.contract;
}

function validate(args: Arguments): number {
  const [path] = args.positions;
  const human = args.flags.has("--human");
  if (args.flags.has("--report")) {
    const report = readReport(readInput(path, REPORT_LIMIT));
    if (human) print(`Portable report v${report.reportVersion} is structurally valid for ${report.contract.id}.`);
    else printJson({ ok: true, reportVersion: report.reportVersion, id: report.contract.id });
    return EXIT.success;
  }
  const result = validateContract(readInput(path, CONTRACT_LIMITS.bytes));
  if (!result.ok) {
    if (human) diagnose(diagnostics(result));
    else printJson(result);
    return EXIT.invalid;
  }
  if (human) print(`Contract ${result.contract.id} is valid (schema v${result.contract.schemaVersion}).`);
  else printJson({ ok: true, schemaVersion: result.contract.schemaVersion, id: result.contract.id });
  return EXIT.success;
}

function formatReport(report: PortableReport): string {
  const { coverage, bounds, gate, completion } = report;
  const lines = [
    `${report.contract.id} | ${report.verdict}`,
    `Gate ${gate.status} (${gate.reason})`,
    `Coverage ${coverage.complete ? "complete" : "incomplete"} | ${coverage.statesExplored}/${bounds.effective.maxStates} states | ${bounds.effective.maxTransitions} transition bound`,
    `Live frontier ${coverage.horizonFrontier} | State cap ${coverage.stateLimitReached ? "reached" : "clear"} | Runtime diagnostics ${report.runtimeDiagnostics.length}`,
    `Valid completion in every world ${completion.reachableInEveryWorld ? "reached" : "not established"} (${gate.requireCompletion ? "required" : "informational"})`,
  ];
  for (const { assumptionWorld, terminals } of completion.byWorld) {
    lines.push(`  ${assumptionWorld} | ${terminals.map(({ terminal, classification, safeStates, unsafeStates }) =>
      `${terminal} (${classification}, ${safeStates} safe / ${unsafeStates} unsafe)`).join(", ")}`);
  }
  for (const { rule, classification, shortestTransitions, worlds, explanation, recommendations } of report.findings) {
    lines.push(`Finding ${rule} | ${classification} | ${shortestTransitions} transitions | ${worlds.join(", ")}`, `  ${explanation}`);
    for (const { action, requiredAssumptions } of recommendations) {
      lines.push(`  Candidate change · ${action}`, ...requiredAssumptions.map((assumption) => `    Assumes · ${assumption}`));
    }
  }
  for (const { diagnostic, affectedWorlds } of report.runtimeDiagnostics) {
    lines.push(`Diagnostic ${diagnostic.code} at ${diagnostic.step} (${affectedWorlds.join(", ")}). ${diagnostic.message}`);
  }
  if (report.counterexamples.length) lines.push("Use --export-witness or --export-report to save the first shortest counterexample.");
  return lines.join("\n");
}

function bound(args: Arguments, name: string, declared: number): number {
  const value = args.values.get(name);
  if (value === undefined) return declared;
  const parsed = Number(value);
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(parsed) || parsed > declared) {
    throw new CliError(`${name} must be a positive integer up to the contract's declared limit (${declared})`);
  }
  return parsed;
}

function writeAnalysis(args: Arguments, report: PortableReport): number {
  // Check output budgets even when printing a human summary. A failed artifact
  // budget cannot silently become a passing gate.
  let reportText: string;
  let witnessText: string | undefined;
  try {
    reportText = encodeJson(report, REPORT_LIMIT, "Report");
    const first = report.counterexamples[0];
    if (first) witnessText = encodeJson(first.witness, DECLARATIVE_WITNESS_LIMIT, "Witness");
  } catch (error) {
    if (error instanceof ReportError) throw new CliError(error.message, EXIT.incomplete);
    throw error;
  }
  const reportPath = args.values.get("--export-report");
  const witnessPath = args.values.get("--export-witness") ?? args.values.get("--export");
  if (witnessPath && !witnessText) {
    if (report.verdict !== "incomplete") throw new CliError("Analysis found no counterexample to export");
    diagnose("No witness was available before the exploration cutoff.");
  }
  writeOutputs([
    ...(reportPath ? [{ path: reportPath, text: reportText }] : []),
    ...(witnessPath && witnessText ? [{ path: witnessPath, text: witnessText }] : []),
  ]);
  if (args.flags.has("--json")) process.stdout.write(reportText);
  else print(formatReport(report));
  return gateExit[report.gate.reason];
}

function parseInput<T>(parse: () => T, exitCode: number = EXIT.invalid): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof Error) throw new CliError(error.message, exitCode);
    throw error;
  }
}

function legacyModel(bytes: Buffer) {
  const decoded = decodeBoundedJson(bytes, "Legacy model", LEGACY_LIMIT);
  if (!("value" in decoded) || !isRecord(decoded.value) || !Object.hasOwn(decoded.value, "workflow")) return;
  const model = decoded.value;
  if (model.workflow === "voucher-issuance") {
    const validated = parseInput(() => parseVoucherModel(model));
    return { analyze: () => analyzeVoucher(validated), replay: (value: unknown) => replayVoucher(validated, value) };
  }
  if (model.workflow === "warehouse-compensation") {
    const validated = parseInput(() => parseWarehouseModel(model));
    return { analyze: () => analyzeWarehouse(validated), replay: (value: unknown) => replayWarehouse(validated, value) };
  }
}

function legacyExit(status: ReturnType<typeof analyzeContract>["safety"]["status"]): number {
  return { "pass-within-bounds": 0, violation: 1, "conditional-risk": 2, incomplete: 2 }[status];
}

function prototypeAnalysis(result: ReturnType<typeof analyzeContract> | ReturnType<typeof analyzeVoucher> | ReturnType<typeof analyzeWarehouse>, path?: string) {
  if (path) {
    if (!result.safety.counterexample) throw new CliError("Analysis found no counterexample to export");
    writeOutputs([{ path, text: `${JSON.stringify(result.safety.counterexample, null, 2)}\n` }]);
  }
  printJson(result);
  return legacyExit(result.safety.status);
}

function analyze(args: Arguments): number {
  const [path] = args.positions;
  const prototype = args.command === "analyze-contract";
  const bytes = readInput(path, prototype ? CONTRACT_LIMITS.bytes : LEGACY_LIMIT);
  if (prototype) return prototypeAnalysis(analyzeContract(contractFrom(bytes)), args.values.get("--export"));
  const legacy = legacyModel(bytes);
  if (legacy) {
    if (args.flags.size > 0 || [...args.values.keys()].some((option) => option !== "--export")) {
      throw new CliError("Use a declarative contract for production analysis options. Legacy analysis accepts --export.");
    }
    return prototypeAnalysis(legacy.analyze(), args.values.get("--export"));
  }
  const contract = contractFrom(bytes);
  const limits = {
    maxTransitions: bound(args, "--max-transitions", contract.bounds.maxTransitions),
    maxStates: bound(args, "--max-states", contract.bounds.maxStates),
  };
  return writeAnalysis(args, makeReport(contract, limits, args.flags.has("--require-completion")));
}

function replay(args: Arguments): number {
  const [modelPath, proofPath] = args.positions;
  const prototype = args.command === "replay-contract";
  const model = readInput(modelPath, prototype ? CONTRACT_LIMITS.bytes : LEGACY_LIMIT);
  const legacy = prototype ? undefined : legacyModel(model);
  const failure = prototype || legacy ? EXIT.invalid : EXIT.replay;
  try {
    if (legacy) {
      const bytes = readInput(proofPath, LEGACY_LIMIT, failure);
      const decoded = decodeBoundedJson(bytes, "Legacy witness", LEGACY_LIMIT);
      if ("diagnostic" in decoded) throw new CliError(decoded.diagnostic.message, failure);
      const result = legacy.replay(decoded.value);
      if (args.flags.has("--human")) print(`Reproduced ${result.counterexample.invariant}.`);
      else printJson(result);
    } else {
      const contract = contractFrom(model);
      const bytes = readInput(proofPath, prototype ? DECLARATIVE_WITNESS_LIMIT : REPORT_LIMIT, failure);
      let result: ReturnType<typeof replayContract>;
      if (prototype) result = replayContract(contract, bytes);
      else {
        const decoded = decodeBoundedJson(bytes, "Report or witness", REPORT_LIMIT);
        if ("diagnostic" in decoded) throw new CliError(decoded.diagnostic.message, failure);
        result = isRecord(decoded.value) && Object.hasOwn(decoded.value, "reportVersion")
          ? replayFromReport(contract, readReport(bytes)) : replayContract(contract, bytes);
      }
      if (prototype || args.flags.has("--json")) printJson(result);
      else print(`Reproduced ${result.witness.proof.invariant} in ${result.witness.proof.trace.steps.length} transitions.`);
    }
    return EXIT.success;
  } catch (error) {
    if (error instanceof WitnessError || error instanceof ReportError) throw new CliError(error.message, failure);
    throw error;
  }
}

function main(args: Arguments): number {
  switch (args.command) {
    case "help":
      print(usage());
      return EXIT.success;
    case "version":
      if (args.flags.has("--json")) printJson({
        cli: pkg.version, analyzer: CHECKER_VERSION, interpreter: INTERPRETER_SEMANTICS_VERSION,
        contract: 1, report: REPORT_VERSION,
      });
      else print(`AgentPreflight ${pkg.version}`);
      return EXIT.success;
    case "schema":
      printJson(args.flags.has("--report") ? REPORT_SCHEMA_V1 : CONTRACT_SCHEMA_V1);
      return EXIT.success;
    case "validate":
      return validate(args);
    case "analyze":
    case "analyze-contract":
      return analyze(args);
    case "replay":
    case "replay-contract":
      return replay(args);
  }
}

process.stdout.on("error", () => {
  diagnose("Failed to write command output.");
  process.exitCode = EXIT.internal;
});
try {
  process.exitCode = main(parseArguments(process.argv.slice(2)));
} catch (error) {
  if (error instanceof CliError || error instanceof ReportError) {
    diagnose(error.message);
    process.exitCode = error instanceof CliError ? error.exitCode : EXIT.invalid;
  } else {
    diagnose("Unexpected internal error. Analysis or replay did not finish.");
    process.exitCode = EXIT.internal;
  }
}
