import type { InterpretedState } from "./interpreter.ts";
import type { PortableReport } from "./report-assembly.ts";
import { CONTRACT_LIMITS } from "./contract-schema.ts";

type Entry = PortableReport["counterexamples"][number];
type Call = Entry["calls"][number];
type Snapshot = InterpretedState;
type World = Snapshot["world"];
type KeyMode = "same" | "fresh";
type Rejection = (detail: string) => never;

function equalRecord<T>(a: Readonly<Record<string, T>>, b: Readonly<Record<string, T>>): boolean {
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

function equalSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

function equalWorld(a: World, b: World): boolean {
  return equalRecord(a.facts, b.facts) && equalRecord(a.history, b.history) &&
    equalSet(a.appliedOperations, b.appliedOperations) && equalSet(a.appliedRequests, b.appliedRequests);
}

function hasStableFacts(before: World, after: World): boolean {
  return Object.keys(before.facts).length === Object.keys(after.facts).length &&
    Object.keys(before.facts).every((key) => Object.hasOwn(after.facts, key) && typeof before.facts[key] === typeof after.facts[key]) &&
    Object.keys(before.history).length === Object.keys(after.history).length &&
    Object.keys(before.history).every((key) => Object.hasOwn(after.history, key) && after.history[key] >= before.history[key]);
}

function validLedger(state: Snapshot): boolean {
  const { appliedRequests, appliedOperations } = state.world;
  const owners = new Set<string>();
  for (const key of appliedRequests) {
    // Request keys have already passed the report schema's closed tuple pattern.
    const [operation, ordinal] = JSON.parse(key) as [string, number];
    if (!Object.hasOwn(state.controller.operationAttempts, operation) ||
        ordinal > state.controller.operationAttempts[operation]) return false;
    owners.add(operation);
  }
  return new Set(appliedRequests).size === appliedRequests.length &&
    new Set(appliedOperations).size === appliedOperations.length &&
    owners.size === appliedOperations.length && appliedOperations.every((operation) => owners.has(operation));
}

function faultCharge(before: Snapshot, after: Snapshot, reject: Rejection): string | undefined {
  const names = Object.keys(before.remainingFaults);
  if (names.length !== Object.keys(after.remainingFaults).length ||
      names.some((name) => !Object.hasOwn(after.remainingFaults, name))) reject("fault pool identities");
  let spent: string | undefined;
  for (const name of names) {
    const difference = before.remainingFaults[name] - after.remainingFaults[name];
    if (difference === 0) continue;
    if (difference !== 1 || spent !== undefined) reject("fault consumption");
    spent = name;
  }
  return spent;
}

// A demonstrated application fixes numeric deltas. A Boolean shown changing
// fixes its set value, including in other demonstrated applications of the tool.
function compatibleEffects(before: World, after: World, earlier: { before: World; after: World }): boolean {
  for (const [fact, value] of Object.entries(before.facts)) {
    const old = earlier.before.facts[fact], next = after.facts[fact], oldNext = earlier.after.facts[fact];
    if (typeof value === "number") {
      if (Number(next) - value !== Number(oldNext) - Number(old)) return false;
    } else if ((value !== next || old !== oldNext) && next !== oldNext) return false;
  }
  return Object.keys(before.history).every((fact) =>
    after.history[fact] - before.history[fact] === earlier.after.history[fact] - earlier.before.history[fact]);
}

type ObservedOutcome = { observation?: string; fault: string | undefined };
type WriteEvidence = {
  tool: string;
  outcome: string;
  operation: string;
  before: Snapshot;
  after: Snapshot;
  guaranteed: boolean;
  additions: readonly string[];
  changedFacts: boolean;
  domainFailure: boolean;
};

function writePossibility(evidence: WriteEvidence, mode: KeyMode, apply: boolean,
  confirmed: readonly WriteEvidence[]): { committed: boolean } | undefined {
  const { before, after, operation, guaranteed, additions, changedFacts, domainFailure } = evidence;
  const ordinal = after.controller.operationAttempts[operation];
  const key = JSON.stringify([operation, mode === "fresh" ? ordinal : 1]);
  const used = before.world.appliedRequests.includes(key);
  const unchanged = !additions.length && !changedFacts;
  if (!apply || (guaranteed && used)) return unchanged && !domainFailure ? { committed: false } : undefined;
  if (domainFailure) {
    const position = after.controller.position;
    if (position.kind !== "incomplete" || !unchanged) return;
    const { fact, attemptedValue } = position.diagnostic;
    if (fact === undefined || attemptedValue === undefined) return;
    const prior = before.world.history[fact] ?? before.world.facts[fact];
    if (typeof prior !== "number" || confirmed.some(({ before: old, after: next }) => {
      const left = old.world.history[fact] ?? old.world.facts[fact];
      const right = next.world.history[fact] ?? next.world.facts[fact];
      return Number(right) - Number(left) !== attemptedValue - prior;
    })) return;
    return { committed: false };
  }
  if (used ? additions.length !== 0 : (additions.length !== 1 || additions[0] !== key)) return;
  if (confirmed.some((other) => !compatibleEffects(before.world, after.world,
    { before: other.before.world, after: other.after.world }))) return;
  return { committed: true };
}

// The report does not contain authored key modes or apply flags. Narrow their
// possible values using each observed write, then revisit earlier observations
// when later evidence fixes a mode, flag or effect. Each set only shrinks and
// the confirmed application set only grows over the bounded witness length.
function checkWriteEvidence(writes: readonly WriteEvidence[], reject: Rejection): void {
  const modes = new Map<string, readonly KeyMode[]>();
  const flags = new Map<string, readonly boolean[]>();
  const confirmed = new Set(writes.filter(({ additions, changedFacts }) => additions.length > 0 || changedFacts));
  let changed: boolean;
  do {
    changed = false;
    for (const evidence of writes) {
      const { operation, outcome, tool } = evidence;
      const key = JSON.stringify([tool, outcome]);
      const oldModes = modes.get(operation) ?? ["same", "fresh"];
      const oldFlags = flags.get(key) ?? [false, true];
      const effects = [...confirmed].filter((other) => other !== evidence && other.tool === tool);
      const possibilities = oldModes.flatMap((mode) => oldFlags.flatMap((apply) => {
        const result = writePossibility(evidence, mode, apply, effects);
        return result ? [{ mode, apply, ...result }] : [];
      }));
      if (!possibilities.length) reject("write effect, request identity, fixed outcome or declared deduplication");
      const nextModes = [...new Set(possibilities.map(({ mode }) => mode))];
      const nextFlags = [...new Set(possibilities.map(({ apply }) => apply))];
      if (nextModes.length !== oldModes.length) { modes.set(operation, nextModes); changed = true; }
      if (nextFlags.length !== oldFlags.length) { flags.set(key, nextFlags); changed = true; }
      if (!confirmed.has(evidence) && possibilities.every(({ committed }) => committed)) {
        confirmed.add(evidence);
        changed = true;
      }
    }
  } while (changed);
}

/**
 * Validate necessary local relationships in a v1 trace. Tool effects, routes,
 * predicates, configured fault tags and key modes still require the contract.
 */
export function checkWitnessSnapshots(report: PortableReport, entry: Entry, reject: Rejection): void {
  const { initial, steps } = entry.witness.proof.trace;
  const terminalIds = new Set(report.completion.byWorld[0].terminals.map(({ terminal }) => terminal));
  if (initial.controller.position.kind !== "step" || terminalIds.has(initial.controller.position.id) ||
      Object.keys(initial.world.facts).length + Object.keys(initial.world.history).length > CONTRACT_LIMITS.facts ||
      Object.keys(initial.world.history).some((name) => Object.hasOwn(initial.world.facts, name) || initial.world.history[name] !== 0)) {
    reject("initial fact domains or historical counters");
  }
  const assumptions = report.assumptionWorlds.find(({ id }) => id === entry.assumptionWorld)!.guarantees;
  const seenSteps = new Map<string, string>();
  const operationBindings = new Map<string, string>();
  const outcomes = new Map<string, ObservedOutcome>();
  const outcomeIds = new Map<string, Set<string>>();
  const probeFaults = new Map<string, string>();
  const writes: WriteEvidence[] = [];
  const observedMax = new Map<string, number>();
  function recordMax(world: World) {
    for (const [fact, value] of [...Object.entries(world.facts), ...Object.entries(world.history)]) {
      if (typeof value === "number") observedMax.set(fact, Math.max(observedMax.get(fact) ?? 0, value));
    }
  }
  recordMax(initial.world);
  let previous = initial;

  for (const [index, { state }] of steps.entries()) {
    const call: Call = entry.calls[index];
    const position = previous.controller.position;
    const destination = state.controller.position;
    const tool = report.declaredGuarantees[call.tool];
    if (position.kind !== "step" || terminalIds.has(position.id) ||
        (destination.kind === "step" && terminalIds.has(destination.id)) ||
        previous.hasViolation || !hasStableFacts(previous.world, state.world) || !validLedger(state)) reject("state identities or first violation");

    const binding = JSON.stringify([call.tool, call.operation, call.compensates, call.reconciles]);
    const oldBinding = seenSteps.get(call.step);
    if (oldBinding !== undefined && oldBinding !== binding) reject("step annotation binding");
    seenSteps.set(call.step, binding);
    if (destination.kind === "step") {
      if (destination.id === position.id) {
        if (call.dispatch !== "write" || destination.attempts !== position.attempts + 1 ||
            destination.attempts >= CONTRACT_LIMITS.attempts) reject("retry position");
      } else if (destination.attempts !== 0 || seenSteps.has(destination.id)) reject("forward step position");
    }

    const spent = faultCharge(previous, state, reject);
    const priorAttempts = previous.controller.operationAttempts;
    const afterAttempts = state.controller.operationAttempts;
    if (tool.kind === "probe") {
      if (call.operation !== undefined || call.compensates !== undefined || call.reconciles === undefined ||
          !Object.hasOwn(priorAttempts, call.reconciles) || position.attempts !== 0) reject("probe annotations");
    } else {
      if (call.operation === undefined || call.reconciles !== undefined || (call.compensates !== undefined &&
          (call.compensates === call.operation || !Object.hasOwn(priorAttempts, call.compensates)))) reject("write annotations");
      const owner = JSON.stringify([call.tool, call.compensates]);
      const priorOwner = operationBindings.get(call.operation);
      if (priorOwner !== undefined && priorOwner !== owner) reject("operation annotation binding");
      operationBindings.set(call.operation, owner);
    }

    if (call.dispatch === "blocked" || call.dispatch === "unavailable") {
      const validDestination = call.dispatch === "blocked"
        ? destination.kind === "blocked" && destination.step === call.step && state.hasViolation
        : destination.kind === "incomplete" && destination.diagnostic.step === call.step &&
          destination.diagnostic.code === "unsupported-runtime";
      if (!validDestination || spent !== undefined || !equalRecord(priorAttempts, afterAttempts) ||
          !equalWorld(previous.world, state.world) || state.controller.observation !== previous.controller.observation) {
        reject("blocked or unavailable dispatch");
      }
      // Preconditions depend only on external facts and history. Any earlier
      // dispatch of this tool was eligible at its pre-dispatch snapshot.
      if (call.dispatch === "blocked" && writes.some(({ tool, before }) =>
        tool === call.tool && equalRecord(before.world.facts, previous.world.facts) &&
        equalRecord(before.world.history, previous.world.history))) {
        reject("blocked dispatch contradicts earlier eligibility");
      }
    } else if (call.dispatch === "probe") {
      const faulted = call.outcome === "FAULT";
      const expected = faulted || tool.kind === "probe" && tool.certainty === "unknown" ? "UNKNOWN"
        : previous.world.appliedOperations.includes(call.reconciles!) ? "APPLIED" : "NOT_APPLIED";
      if (tool.kind !== "probe" || (faulted && tool.certainty !== "authoritative") ||
          (!faulted && call.outcome !== expected) || state.controller.observation !== expected ||
          faulted !== (spent !== undefined) || !equalRecord(priorAttempts, afterAttempts) ||
          !equalWorld(previous.world, state.world) || destination.kind === "blocked" ||
          destination.kind === "incomplete") reject("probe outcome, observation or effect");
      if (spent !== undefined) {
        const prior = probeFaults.get(call.tool);
        if (prior !== undefined && prior !== spent) reject("probe fault pool");
        probeFaults.set(call.tool, spent);
      }
    } else {
      const operation = call.operation!;
      const ordinal = (Object.hasOwn(priorAttempts, operation) ? priorAttempts[operation] : 0) + 1;
      if (tool.kind !== "write" || !equalRecord({ ...priorAttempts, [operation]: ordinal }, afterAttempts) ||
          position.attempts >= ordinal || destination.kind === "blocked") reject("write attempt accounting");
      const additions = state.world.appliedRequests.filter((key) => !previous.world.appliedRequests.includes(key));
      if (additions.length > 1 || !previous.world.appliedRequests.every((key) => state.world.appliedRequests.includes(key))) {
        reject("write request ledger");
      }
      const changedFacts = !equalRecord(previous.world.facts, state.world.facts) ||
        !equalRecord(previous.world.history, state.world.history);
      const domainFailure = destination.kind === "incomplete" && destination.diagnostic.code === "counter-out-of-domain";
      if (destination.kind === "incomplete") {
        if (destination.diagnostic.step !== call.step || !domainFailure || destination.diagnostic.outcome !== call.outcome ||
            !equalWorld(previous.world, state.world) || state.controller.observation !== previous.controller.observation) {
          reject("atomic runtime diagnostic");
        }
        const { fact, attemptedValue } = destination.diagnostic;
        if (fact === undefined || attemptedValue === undefined) reject("out-of-domain counter diagnostic");
        const historic = Object.hasOwn(previous.world.history, fact);
        const value = historic ? previous.world.history[fact] : previous.world.facts[fact];
        if (typeof value !== "number" ||
            Math.abs(attemptedValue - value) > CONTRACT_LIMITS.magnitude ||
            (historic && attemptedValue <= value) ||
            (attemptedValue >= 0 && attemptedValue <= (observedMax.get(fact) ?? value))) {
          reject("out-of-domain counter diagnostic");
        }
      } else if (state.controller.observation === "NONE") reject("write observation");

      const key = JSON.stringify([call.tool, call.outcome]);
      const ids = outcomeIds.get(call.tool) ?? new Set<string>();
      ids.add(call.outcome!);
      if (ids.size > CONTRACT_LIMITS.outcomes) reject("write outcome count");
      outcomeIds.set(call.tool, ids);
      const observed = outcomes.get(key);
      const observation = domainFailure ? undefined : state.controller.observation;
      if (observed && (observed.fault !== spent ||
          (observed.observation !== undefined && observation !== undefined && observed.observation !== observation))) {
        reject("fixed write outcome");
      }
      const guaranteed = tool.deduplication === "guaranteed" ||
        (tool.deduplication === "unknown" && assumptions[call.tool] === "guaranteed");
      outcomes.set(key, { observation: observation ?? observed?.observation, fault: spent });
      if (ids.size === CONTRACT_LIMITS.outcomes && [...ids].every((id) =>
        outcomes.get(JSON.stringify([call.tool, id]))?.fault !== undefined)) reject("write requires an untagged outcome");
      writes.push({ tool: call.tool, operation, outcome: call.outcome!, before: previous, after: state,
        guaranteed, additions, changedFacts, domainFailure });
    }
    // The transition-to-call check ran before this function; each terminal must
    // agree with the path's final rule and the report's terminal/diagnostic summary.
    if (destination.kind === "blocked" && entry.witness.proof.invariant !== `precondition/${destination.step}`) {
      reject("blocked precondition rule");
    }
    if (destination.kind === "incomplete" && !report.runtimeDiagnostics.some(({ diagnostic, affectedWorlds }) =>
      equalRecord({ ...diagnostic }, { ...destination.diagnostic }) && affectedWorlds.includes(entry.assumptionWorld))) {
      reject("runtime diagnostic summary");
    }
    if (state.hasViolation && (destination.kind === "step" || destination.kind === "incomplete") &&
        equalRecord(previous.world.facts, state.world.facts) && equalRecord(previous.world.history, state.world.history) &&
        previous.controller.observation === state.controller.observation) reject("new invariant failure without changed facts or observation");
    recordMax(state.world);
    previous = state;
  }
  if (entry.witness.proof.invariant.startsWith("precondition/") && previous.controller.position.kind !== "blocked") {
    reject("precondition witness destination");
  }
  checkWriteEvidence(writes, reject);
}
