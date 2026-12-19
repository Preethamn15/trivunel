import { isDeepStrictEqual } from "node:util";
import type { ContractV1 } from "./contract-schema.ts";
import { declaredGuarantees, enumerateWorlds, unknownWriteTools } from "./assumptions.ts";
import { analyzeContract, DECLARATIVE_WITNESS_LIMIT, replayContract } from "./declarative.ts";
import type { SearchBounds } from "./explorer.ts";
import { assembleReport, describeWitness } from "./report-assembly.ts";
import type { PortableReport } from "./report-assembly.ts";
import { encodeJson, ReportError } from "./report-validation.ts";

export type { PortableReport } from "./report-assembly.ts";
export { encodeJson, readReport, ReportError } from "./report-validation.ts";

export function makeReport(contract: ContractV1, limits: SearchBounds, requireCompletion: boolean) {
  return assembleReport(contract, analyzeContract(contract, limits), requireCompletion);
}

export function replayFromReport(contract: ContractV1, report: PortableReport) {
  const entry = report.counterexamples[0];
  if (!entry) throw new ReportError("Report contains no replayable counterexample");
  const bytes = new TextEncoder().encode(encodeJson(entry.witness, DECLARATIVE_WITNESS_LIMIT, "Witness"));
  const result = replayContract(contract, bytes);
  const { maxTransitions, maxStates, faults } = contract.bounds;
  if (!isDeepStrictEqual(report.bounds.declared, { maxTransitions, maxStates }) ||
      !isDeepStrictEqual(report.bounds.faults, faults) ||
      !isDeepStrictEqual(report.declaredGuarantees, declaredGuarantees(contract)) ||
      !isDeepStrictEqual(report.assumptionWorlds, enumerateWorlds(unknownWriteTools(contract.tools)))) {
    throw new ReportError("Report declared context does not match the original contract");
  }
  if (report.contract.id !== contract.id || !isDeepStrictEqual(describeWitness(contract, result.witness), entry)) {
    throw new ReportError("Report annotations do not match the replayed counterexample");
  }
  return result;
}
