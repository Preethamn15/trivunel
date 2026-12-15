import { assembleAnalysis, canonicalJson, modelBinding, searchContract, witnessBasis, wrapWitness } from "./analysis.ts";
import { decodeBoundedJson, DECLARATIVE_WITNESS_LIMIT } from "./contract-json.ts";
import type { ContractV1 } from "./contract-schema.ts";
import { validateContract } from "./contract.ts";
import type { SearchBounds } from "./explorer.ts";
import { compileContract } from "./interpreter.ts";
import { isRecord, matchesKeys } from "./model-input.ts";
import { hashJson, makeCounterexample, replayCounterexample, WitnessError } from "./witness.ts";

export { INTERPRETER_SEMANTICS_VERSION } from "./analysis.ts";
export { DECLARATIVE_WITNESS_LIMIT } from "./contract-json.ts";

function loadContract(bytes: Uint8Array): ContractV1 {
  const validation = validateContract(bytes);
  if (!validation.ok) throw new Error(validation.diagnostics.map(({ path, message }) => `${path || "/"}: ${message}`).join("\n"));
  return validation.contract;
}

export function analyzeDeclarative(contractBytes: Uint8Array) {
  return analyzeContract(loadContract(contractBytes));
}

export function analyzeContract(contract: ContractV1, limits?: SearchBounds) {
  const identity = modelBinding(contract, hashJson(canonicalJson(contract)));
  const result = searchContract(contract, limits);
  const first = result.first;
  const proof = first ? makeCounterexample(identity, witnessBasis(contract), first.invariant, first.trace) : null;
  return assembleAnalysis(contract, identity, result, proof);
}

export function replayDeclarative(contractBytes: Uint8Array, witnessBytes: Uint8Array) {
  return replayContract(loadContract(contractBytes), witnessBytes);
}

export function replayContract(contract: ContractV1, witnessBytes: Uint8Array) {
  const identity = modelBinding(contract, hashJson(canonicalJson(contract)));
  const decoded = decodeBoundedJson(witnessBytes, "Witness", DECLARATIVE_WITNESS_LIMIT);
  if ("diagnostic" in decoded) throw new WitnessError(`Invalid witness JSON: ${decoded.diagnostic.message}`);

  const { value: witness } = decoded;
  if (!isRecord(witness) || !matchesKeys(witness, ["formatVersion", "contractHash", "semanticsVersion", "proof"]) ||
      witness.formatVersion !== 2 || witness.contractHash !== identity.contractHash ||
      witness.semanticsVersion !== identity.semanticsVersion || !isRecord(witness.proof)) {
    throw new WitnessError("Invalid declarative witness or mismatched contract or semantics version");
  }
  const machine = compileContract(contract);
  const target = witness.proof.invariant;
  // A witness for a particular rule may pass through violations of other rules.
  const targetMachine = { ...machine, violations: (state: Parameters<typeof machine.violations>[0]) =>
    machine.violations(state).filter((rule) => rule === target) };
  const result = replayCounterexample(identity, witnessBasis(contract), targetMachine, witness.proof);
  return { status: result.status, witness: wrapWitness(identity, result.counterexample) };
}
