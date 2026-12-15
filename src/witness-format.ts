import type { Trace } from "./explorer.ts";

export const CHECKER_VERSION = "0.1.0";
export type Basis = "modeled-alternative" | "declared-contract";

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
