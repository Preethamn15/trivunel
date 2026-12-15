import type { ContractV1 } from "./contract-schema.ts";
import { explore } from "./explorer.ts";
import type { SearchBounds } from "./explorer.ts";
import { compileContract } from "./interpreter.ts";
import type { InterpretedState, RuntimeDiagnostic } from "./interpreter.ts";
import { isRecord } from "./model-input.ts";
import type { WitnessProof } from "./witness-format.ts";

export const INTERPRETER_SEMANTICS_VERSION = "1.0.0";
export class AnalysisBoundsError extends RangeError {}

export function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (isRecord(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalJson(value[key])]));
  return value;
}

function declaredSearchBounds(contract: ContractV1): SearchBounds {
  return { maxTransitions: contract.bounds.maxTransitions, maxStates: contract.bounds.maxStates };
}

export function modelBinding(contract: ContractV1, contractHash: string) {
  return { contractHash, semanticsVersion: INTERPRETER_SEMANTICS_VERSION, bounds: declaredSearchBounds(contract) };
}

export function witnessBasis(contract: ContractV1) {
  return Object.values(contract.tools).some((tool) => tool.kind === "write" && tool.deduplication === "unknown")
    ? "modeled-alternative" : "declared-contract";
}

/** Search a validated contract using declared or narrower effective limits. */
export function searchContract(contract: ContractV1, limits?: SearchBounds) {
  const declared = declaredSearchBounds(contract);
  if (limits && (!Number.isSafeInteger(limits.maxTransitions) || limits.maxTransitions < 0 ||
      limits.maxTransitions > declared.maxTransitions || !Number.isSafeInteger(limits.maxStates) ||
      limits.maxStates < 1 || limits.maxStates > declared.maxStates)) {
    throw new AnalysisBoundsError("Analysis limits must be within the declared bounds, with at least one state and zero or more transitions");
  }
  const bounds = limits ?? declared;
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
    first: result.findings[0],
    assumptions: machine.worlds,
    bounds: { ...bounds, faults: machine.initial[0].remainingFaults },
    coverage: { complete, ...result.search, runtimeDiagnostics: [...runtimeDiagnostics.values()] },
    safety: {
      status,
      findings: [...byRule].map(([rule, finding]) => ({
        rule, classification: finding.worlds.length === machine.worlds.length ? "violation" as const : "conditional-risk" as const, ...finding,
      })),
    },
    completion,
  };
}

type Binding = ReturnType<typeof modelBinding>;

export function wrapWitness<Proof>(identity: Binding, proof: Proof) {
  return { formatVersion: 2, contractHash: identity.contractHash, semanticsVersion: identity.semanticsVersion, proof };
}

type SearchResult = ReturnType<typeof searchContract>;
type Invariant = NonNullable<SearchResult["first"]>["invariant"];

export function assembleAnalysis(
  contract: ContractV1, identity: Binding, result: SearchResult, proof: WitnessProof<InterpretedState, Invariant> | null,
) {
  const { assumptions, bounds, coverage, safety, completion } = result;
  return {
    contractId: contract.id,
    contractHash: identity.contractHash,
    semanticsVersion: identity.semanticsVersion,
    assumptions, bounds, coverage,
    safety: { ...safety, counterexample: proof ? wrapWitness(identity, proof) : null },
    completion,
  };
}

export type Analysis = ReturnType<typeof assembleAnalysis>;
