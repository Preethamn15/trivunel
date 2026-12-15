import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { SearchBounds, StateModel, Trace } from "./explorer.ts";
import { isRecord } from "./model-input.ts";

import { CHECKER_VERSION, sealWitness, witnessBody } from "./witness-format.ts";
import type { Basis } from "./witness-format.ts";

export { CHECKER_VERSION } from "./witness-format.ts";
export class WitnessError extends Error {}

export function hashJson(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function makeCounterexample<State, Invariant extends string>(
  model: unknown,
  basis: Basis,
  invariant: Invariant,
  trace: Trace<State>,
) {
  const body = witnessBody(hashJson(model), basis, invariant, trace);
  return sealWitness(body, hashJson(body));
}

export function replayCounterexample<State, Terminal extends string, Invariant extends string>(
  model: { bounds: SearchBounds },
  basis: Basis,
  machine: StateModel<State, Terminal, Invariant>,
  witness: unknown,
) {
  if (!isRecord(witness) || witness.formatVersion !== 1 || witness.checkerVersion !== CHECKER_VERSION ||
      witness.modelHash !== hashJson(model) || !isRecord(witness.trace)) {
    throw new WitnessError("Invalid witness or mismatched model or checker version");
  }
  const traceData = witness.trace;
  const traceSteps = traceData.steps;
  if (!Array.isArray(traceSteps)) throw new WitnessError("Invalid witness steps");
  const initialIndex = machine.initial.findIndex((state) => isDeepStrictEqual(state, traceData.initial));
  if (initialIndex === -1 || traceSteps.length > model.bounds.maxTransitions ||
      traceSteps.length >= model.bounds.maxStates) {
    throw new WitnessError("Witness has an invalid initial state or exceeds the model bounds");
  }

  const initial = machine.initial[initialIndex];
  const trace: Trace<State> = { initial, steps: [] };
  let state = initial;
  for (const [index, step] of traceSteps.entries()) {
    if (!isRecord(step) || machine.terminal(state) !== null || machine.violations(state).length > 0) {
      throw new WitnessError(`Invalid witness step ${index + 1}`);
    }
    const transition = machine.successors(state).find(({ id }) => id === step.transition);
    if (!transition || !isDeepStrictEqual(transition.state, step.state)) {
      throw new WitnessError(`Witness does not reproduce transition ${index + 1}`);
    }
    trace.steps.push({ transition: transition.id, state: transition.state });
    state = transition.state;
  }

  const invariant = machine.violations(state).find((failed) => failed === witness.invariant);
  if (!invariant) throw new WitnessError("Witness does not violate the stated invariant");
  const counterexample = makeCounterexample(model, basis, invariant, trace);
  if (!isDeepStrictEqual(counterexample, witness)) throw new WitnessError("Invalid witness metadata or checksum");
  return { status: "reproduced", counterexample };
}
