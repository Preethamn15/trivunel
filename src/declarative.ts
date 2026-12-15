import { decodeBoundedJson, DECLARATIVE_WITNESS_LIMIT } from "./contract-json.ts";
import type { ContractV1 } from "./contract-schema.ts";
import { validateContract } from "./contract.ts";
import { explore } from "./explorer.ts";
import type { SearchBounds } from "./explorer.ts";
import { compileContract } from "./interpreter.ts";
import type { RuntimeDiagnostic } from "./interpreter.ts";
import { isRecord, matchesKeys } from "./model-input.ts";
import { hashJson, makeCounterexample, replayCounterexample, WitnessError } from "./witness.ts";

export const INTERPRETER_SEMANTICS_VERSION = "1.0.0";
export { DECLARATIVE_WITNESS_LIMIT } from "./contract-json.ts";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (isRecord(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

function loadContract(bytes: Uint8Array): ContractV1 {
  const validation = validateContract(bytes);
  if (!validation.ok) throw new Error(validation.diagnostics.map(({ path, message }) => `${path || "/"}: ${message}`).join("\n"));
  return validation.contract;
}

function binding(contract: ContractV1) {
  return {
    contractHash: hashJson(canonical(contract)),
    semanticsVersion: INTERPRETER_SEMANTICS_VERSION,
    bounds: { maxTransitions: contract.bounds.maxTransitions, maxStates: contract.bounds.maxStates },
  };
}

function basis(contract: ContractV1) {
  return Object.values(contract.tools).some((tool) => tool.kind === "write" && tool.deduplication === "unknown")
    ? "modeled-alternative" : "declared-contract";
}

export function analyzeDeclarative(contractBytes: Uint8Array) {
  return analyzeContract(loadContract(contractBytes));
}

/** Analyze a validated contract. CLI limits may narrow the search without changing its identity. */
export function analyzeContract(contract: ContractV1, limits?: SearchBounds) {
  const identity = binding(contract);
  if (limits && (!Number.isSafeInteger(limits.maxTransitions) || limits.maxTransitions < 0 ||
      limits.maxTransitions > identity.bounds.maxTransitions || !Number.isSafeInteger(limits.maxStates) ||
      limits.maxStates < 1 || limits.maxStates > identity.bounds.maxStates)) {
    throw new RangeError("Analysis limits must be within the declared bounds, with at least one state and zero or more transitions");
  }
  const bounds = limits ?? identity.bounds;
  const machine = compileContract(contract);
  const result = explore(machine, bounds, (state, rule) => `${state.assumptionWorld}/${rule}`);
  const byRule = new Map<string, { worlds: string[]; shortestTransitions: number }>();
  const violatingWorlds = new Set<string>();
  for (const { invariant, trace } of result.findings) {
    const world = trace.initial.assumptionWorld;
    violatingWorlds.add(world);
    const finding = byRule.get(invariant) ?? { worlds: [], shortestTransitions: trace.steps.length };
    finding.worlds.push(world);
    byRule.set(invariant, finding);
  }
  const runtimeDiagnostics = new Map<string, { diagnostic: RuntimeDiagnostic; affectedWorlds: string[] }>();
  for (const { state } of result.terminalStates) {
    const { position } = state.controller;
    if (position.kind !== "incomplete") continue;
    const key = JSON.stringify(position.diagnostic);
    const finding = runtimeDiagnostics.get(key) ?? { diagnostic: position.diagnostic, affectedWorlds: [] };
    if (!finding.affectedWorlds.includes(state.assumptionWorld)) finding.affectedWorlds.push(state.assumptionWorld);
    runtimeDiagnostics.set(key, finding);
  }

  const complete = !result.search.stateLimitReached && result.search.horizonFrontier === 0 && runtimeDiagnostics.size === 0;
  let status: "violation" | "conditional-risk" | "incomplete" | "pass-within-bounds" = "pass-within-bounds";
  if (violatingWorlds.size === machine.worlds.length) status = "violation";
  else if (violatingWorlds.size > 0) status = "conditional-risk";
  else if (!complete) status = "incomplete";

  const first = result.findings[0];
  const counterexample = first ? {
    formatVersion: 2,
    contractHash: identity.contractHash,
    semanticsVersion: identity.semanticsVersion,
    proof: makeCounterexample(identity, basis(contract), first.invariant, first.trace),
  } : null;

  const completion = machine.worlds.map(({ id }) => {
    const counts = new Map<string, { safeStates: number; unsafeStates: number }>();
    for (const { state } of result.terminalStates) {
      const { position } = state.controller;
      if (state.assumptionWorld !== id || position.kind !== "terminal") continue;
      const count = counts.get(position.id) ?? { safeStates: 0, unsafeStates: 0 };
      if (state.hasViolation) count.unsafeStates++;
      else count.safeStates++;
      counts.set(position.id, count);
    }
    return {
      assumptionWorld: id,
      terminals: Object.keys(contract.terminals).sort().map((terminal) => {
        const { safeStates, unsafeStates } = counts.get(terminal) ?? { safeStates: 0, unsafeStates: 0 };
        const classification = contract.terminals[terminal];
        return {
          terminal, classification, safeStates, unsafeStates,
          reachableWithoutViolation: safeStates > 0 ? "reachable" : complete ? "not-reached-within-bounds" : "undetermined",
          validCompletion: safeStates > 0 && (classification === "success" || classification === "compensated"),
        };
      }),
    };
  });

  return {
    contractId: contract.id,
    contractHash: identity.contractHash,
    semanticsVersion: identity.semanticsVersion,
    assumptions: machine.worlds,
    bounds: { ...bounds, faults: machine.initial[0].remainingFaults },
    coverage: { complete, ...result.search, runtimeDiagnostics: [...runtimeDiagnostics.values()] },
    safety: {
      status,
      findings: [...byRule].map(([rule, finding]) => ({
        rule, classification: finding.worlds.length === machine.worlds.length ? "violation" as const : "conditional-risk" as const, ...finding,
      })),
      counterexample,
    },
    completion,
  };
}

export function replayDeclarative(contractBytes: Uint8Array, witnessBytes: Uint8Array) {
  return replayContract(loadContract(contractBytes), witnessBytes);
}

export function replayContract(contract: ContractV1, witnessBytes: Uint8Array) {
  const identity = binding(contract);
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
  const result = replayCounterexample(identity, basis(contract), targetMachine, witness.proof);
  return { status: result.status, witness: {
    formatVersion: 2, contractHash: identity.contractHash, semanticsVersion: identity.semanticsVersion, proof: result.counterexample,
  } };
}
