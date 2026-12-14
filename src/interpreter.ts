import type { ContractPredicate, ContractStep, ContractTool, ContractV1 } from "./contract-schema.ts";
import type { StateModel, Transition } from "./explorer.ts";

type FactValue = boolean | number;
type Guarantee = "guaranteed" | "absent";
type Terminal = ContractV1["terminals"][string];
type Write = Extract<ContractTool, { kind: "write" }>;
type Probe = Extract<ContractTool, { kind: "probe" }>;
type Outcome = Write["outcomes"][number];
type Rule = `invariant/${string}` | `precondition/${string}`;

export type AssumptionWorld = {
  id: string;
  guarantees: Readonly<Record<string, Guarantee>>;
};

export type RuntimeDiagnostic = {
  code: "counter-out-of-domain" | "unsupported-runtime";
  step: string;
  outcome?: string;
  fact?: string;
  attemptedValue?: number;
  message: string;
};

type Position =
  | { kind: "step"; id: string; attempts: number }
  | { kind: "terminal"; id: string; classification: Terminal }
  | { kind: "blocked"; step: string; predicate: number }
  | { kind: "incomplete"; diagnostic: RuntimeDiagnostic };

export type InterpretedState = {
  assumptionWorld: string;
  world: {
    facts: Readonly<Record<string, FactValue>>;
    history: Readonly<Record<string, number>>;
    appliedOperations: readonly string[];
    appliedRequests: readonly string[];
  };
  controller: { position: Position; observation: string; operationAttempts: Readonly<Record<string, number>> };
  remainingFaults: Readonly<Record<string, number>>;
  hasViolation: boolean;
};

type ModelTerminal = Terminal | "blocked" | "incomplete";

function sortRecord<Value>(record: Readonly<Record<string, Value>>): Record<string, Value> {
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
}

function addMember(members: readonly string[], value: string): readonly string[] {
  return members.includes(value) ? members : [...members, value].sort();
}

function enumerateWorlds(contract: ContractV1): AssumptionWorld[] {
  let alternatives: AssumptionWorld["guarantees"][] = [{}];
  for (const id of Object.keys(contract.tools).sort()) {
    const tool = contract.tools[id];
    if (tool.kind !== "write" || tool.deduplication !== "unknown") continue;
    alternatives = alternatives.flatMap((guarantees) => [
      { ...guarantees, [id]: "guaranteed" }, { ...guarantees, [id]: "absent" },
    ]);
  }
  return alternatives.map((guarantees, index) => ({ id: `world-${index + 1}`, guarantees }));
}

function factValue(state: InterpretedState, name: string): FactValue {
  return Object.hasOwn(state.world.history, name) ? state.world.history[name] : state.world.facts[name];
}

function satisfies(state: InterpretedState, predicate: ContractPredicate): boolean {
  const [comparison, name, expected] = predicate;
  const actual = name === "$observation" ? state.controller.observation : factValue(state, name);
  if (comparison === "eq") return actual === expected;
  if (typeof actual !== "number") return false;
  return comparison === "gte" ? actual >= expected : actual <= expected;
}

function spendFault(state: InterpretedState, fault: string | undefined): InterpretedState["remainingFaults"] {
  if (fault === undefined) return state.remainingFaults;
  return { ...state.remainingFaults, [fault]: state.remainingFaults[fault] - 1 };
}

function faultEnabled(state: InterpretedState, fault: string | undefined): boolean {
  return fault === undefined || state.remainingFaults[fault] > 0;
}

/** Compile a contract already accepted by validateContract. */
export function compileContract(contract: ContractV1): StateModel<InterpretedState, ModelTerminal, Rule> & {
  worlds: readonly AssumptionWorld[];
} {
  const worlds = enumerateWorlds(contract);
  const byId = new Map(worlds.map(({ id, guarantees }) => [id, guarantees]));
  const facts: Record<string, FactValue> = {};
  const history: Record<string, number> = {};
  for (const [name, fact] of Object.entries(sortRecord(contract.facts))) {
    if (fact.type === "counter" && fact.historical) history[name] = fact.initial;
    else facts[name] = fact.initial;
  }

  function enter(id: string): Position | undefined {
    if (Object.hasOwn(contract.steps, id)) return { kind: "step", id, attempts: 0 };
    if (Object.hasOwn(contract.terminals, id)) return { kind: "terminal", id, classification: contract.terminals[id] };
  }

  function violations(state: InterpretedState): Rule[] {
    const failed: Rule[] = [];
    const { position } = state.controller;
    if (position.kind === "blocked") failed.push(`precondition/${position.step}`);
    for (const invariant of contract.invariants) {
      if (invariant.at !== undefined && (position.kind !== "terminal" || invariant.at !== position.id)) continue;
      if (!invariant.require.every((predicate) => satisfies(state, predicate))) failed.push(`invariant/${invariant.id}`);
    }
    return failed;
  }

  function seal(state: InterpretedState): InterpretedState {
    return state.hasViolation || violations(state).length === 0 ? state : { ...state, hasViolation: true };
  }

  function incomplete(state: InterpretedState, diagnostic: RuntimeDiagnostic): InterpretedState {
    return seal({ ...state, controller: { ...state.controller, position: { kind: "incomplete", diagnostic } } });
  }

  function route(state: InterpretedState, position: Extract<Position, { kind: "step" }>, step: ContractStep, observation: string): InterpretedState {
    const attempts = position.attempts + 1;
    const retry = step.retry;
    let destination: Position | undefined;
    if (retry?.on.includes(observation)) {
      destination = attempts < retry.maxAttempts ? { ...position, attempts } : enter(retry.exhausted);
    } else if (Object.hasOwn(step.on, observation)) destination = enter(step.on[observation]);
    if (!destination) return incomplete(state, { code: "unsupported-runtime", step: position.id, message: `No route for ${observation}` });
    return seal({ ...state, controller: { ...state.controller, position: destination, observation } });
  }

  function writeOutcome(
    state: InterpretedState,
    position: Extract<Position, { kind: "step" }>,
    step: ContractStep,
    tool: Write,
    operation: string,
    outcome: Outcome,
  ): InterpretedState {
    const previous = Object.hasOwn(state.controller.operationAttempts, operation) ? state.controller.operationAttempts[operation] : 0;
    const ordinal = previous + 1;
    const key = JSON.stringify([operation, step.retry?.key === "fresh" ? ordinal : 1]);
    const guarantee = tool.deduplication === "unknown" ? byId.get(state.assumptionWorld)?.[step.tool] : tool.deduplication;
    if (guarantee !== "guaranteed" && guarantee !== "absent") {
      return incomplete(state, { code: "unsupported-runtime", step: position.id, message: "Provider assumption is missing" });
    }
    const invoked = {
      ...state,
      controller: { ...state.controller, operationAttempts: sortRecord({ ...state.controller.operationAttempts, [operation]: ordinal }) },
      remainingFaults: spendFault(state, outcome.fault),
    };
    if (!outcome.apply || (guarantee === "guaranteed" && state.world.appliedRequests.includes(key))) {
      return route(invoked, position, step, outcome.observe);
    }

    const nextFacts = { ...state.world.facts };
    const nextHistory = { ...state.world.history };
    for (const [effect, fact, operand] of tool.effects) {
      if (effect === "set") nextFacts[fact] = operand;
      else {
        const definition = contract.facts[fact];
        const current = factValue(state, fact);
        if (definition?.type !== "counter" || typeof current !== "number") {
          return incomplete(invoked, { code: "unsupported-runtime", step: position.id, outcome: outcome.id, fact, message: "Addition requires a counter" });
        }
        const attemptedValue = current + operand;
        if (attemptedValue < 0 || attemptedValue > definition.max) {
          return incomplete(invoked, {
            code: "counter-out-of-domain", step: position.id, outcome: outcome.id, fact, attemptedValue,
            message: `Atomic effect would put ${fact} outside 0–${definition.max}`,
          });
        }
        if (definition.historical) nextHistory[fact] = attemptedValue;
        else nextFacts[fact] = attemptedValue;
      }
    }

    return route({
      ...invoked,
      world: {
        facts: nextFacts, history: nextHistory,
        appliedOperations: addMember(state.world.appliedOperations, operation),
        appliedRequests: addMember(state.world.appliedRequests, key),
      },
    }, position, step, outcome.observe);
  }

  function probeOutcomes(
    state: InterpretedState, position: Extract<Position, { kind: "step" }>, step: ContractStep, tool: Probe,
  ): Transition<InterpretedState>[] {
    if (step.reconciles === undefined) {
      return [{ id: `${position.id}/unsupported`, state: incomplete(state, {
        code: "unsupported-runtime", step: position.id, message: "Probe operation is missing",
      }) }];
    }
    const observation = tool.certainty === "unknown" ? "UNKNOWN"
      : state.world.appliedOperations.includes(step.reconciles) ? "APPLIED" : "NOT_APPLIED";
    const outcomes = [{ id: `${position.id}/probe/${observation}`, state: route(state, position, step, observation) }];
    if (tool.certainty === "authoritative" && tool.fault !== undefined && faultEnabled(state, tool.fault)) {
      outcomes.push({ id: `${position.id}/probe/FAULT`, state: route({ ...state, remainingFaults: spendFault(state, tool.fault) }, position, step, "UNKNOWN") });
    }
    return outcomes;
  }

  const start = enter(contract.start) ?? { kind: "incomplete", diagnostic: {
    code: "unsupported-runtime", step: contract.start, message: "Start position is missing",
  } };
  return {
    worlds,
    initial: worlds.map(({ id }) => seal({
      assumptionWorld: id,
      world: { facts, history, appliedOperations: [], appliedRequests: [] },
      controller: { position: start, observation: "NONE", operationAttempts: {} },
      remainingFaults: sortRecord(contract.bounds.faults),
      hasViolation: false,
    })),
    key: (state) => JSON.stringify(state),
    terminal(state) {
      const { position } = state.controller;
      if (position.kind === "step") return null;
      return position.kind === "terminal" ? position.classification : position.kind;
    },
    violations,
    successors(state) {
      const { position } = state.controller;
      if (position.kind !== "step") return [];
      const step = contract.steps[position.id];
      const tool = step && Object.hasOwn(contract.tools, step.tool) ? contract.tools[step.tool] : undefined;
      if (!tool) return [{ id: `${position.id}/unsupported`, state: incomplete(state, {
        code: "unsupported-runtime", step: position.id, message: "Tool is missing",
      }) }];
      if (tool.kind === "probe") return probeOutcomes(state, position, step, tool);

      const failed = tool.requires.findIndex((predicate) => !satisfies(state, predicate));
      if (failed >= 0) {
        return [{ id: `${position.id}/precondition`, state: seal({
          ...state, controller: { ...state.controller, position: { kind: "blocked", step: position.id, predicate: failed } },
        }) }];
      }
      const operation = step.operation;
      const enabled = tool.outcomes.filter(({ fault }) => faultEnabled(state, fault));
      if (operation === undefined || enabled.length === 0) {
        return [{ id: `${position.id}/unsupported`, state: incomplete(state, {
          code: "unsupported-runtime", step: position.id, message: "Write has no operation or enabled outcome",
        }) }];
      }
      return enabled.map((outcome) => ({
        id: `${position.id}/outcome/${outcome.id}`,
        state: writeOutcome(state, position, step, tool, operation, outcome),
      }));
    },
  };
}
