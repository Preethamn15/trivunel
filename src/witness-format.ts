import type { Trace } from "./explorer.ts";

export const CHECKER_VERSION = "0.1.0";
export type Basis = "modeled-alternative" | "declared-contract";

export function decodeTransition(transition: string) {
  const [step, marker, outcome, ...extra] = transition.split("/");
  if (!step || extra.length) return;
  if (marker === "outcome" && outcome) return { step, dispatch: "write" as const, outcome };
  if (marker === "probe" && ["APPLIED", "NOT_APPLIED", "UNKNOWN", "FAULT"].includes(outcome)) {
    return { step, dispatch: "probe" as const, outcome };
  }
  if (outcome === undefined && marker === "precondition") return { step, dispatch: "blocked" as const };
  if (outcome === undefined && marker === "unsupported") return { step, dispatch: "unavailable" as const };
}

export function witnessBody<State, Invariant extends string>(
  modelHash: string, basis: Basis, invariant: Invariant, trace: Trace<State>,
) {
  return { formatVersion: 1, checkerVersion: CHECKER_VERSION, modelHash, basis, invariant, trace };
}

export function sealWitness<State, Invariant extends string>(
  body: ReturnType<typeof witnessBody<State, Invariant>>, checksum: string,
) {
  return { ...body, checksum };
}

export type WitnessProof<State, Invariant extends string> = ReturnType<typeof sealWitness<State, Invariant>>;
