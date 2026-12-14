export type Transition<State> = { id: string; state: State };
export type Trace<State> = {
  initial: State;
  steps: { transition: string; state: State }[];
};

export type StateModel<State, Terminal extends string, Invariant extends string> = {
  initial: readonly State[];
  key(state: State): string;
  successors(state: State): readonly Transition<State>[];
  terminal(state: State): Terminal | null;
  violations(state: State): readonly Invariant[];
};

export type SearchBounds = { maxTransitions: number; maxStates: number };

type Visit<State> = {
  state: State;
  depth: number;
  parent: Visit<State> | null;
  transition: string | null;
};

function traceTo<State>(visit: Visit<State>): Trace<State> {
  const steps: Trace<State>["steps"] = [];
  let current = visit;
  while (current.parent !== null && current.transition !== null) {
    steps.push({ transition: current.transition, state: current.state });
    current = current.parent;
  }
  return { initial: current.state, steps: steps.reverse() };
}

export function explore<State, Terminal extends string, Invariant extends string>(
  model: StateModel<State, Terminal, Invariant>,
  bounds: SearchBounds,
  findingGroup?: (state: State, invariant: Invariant) => string,
) {
  const queue: Visit<State>[] = [];
  const seen = new Set<string>();
  const terminalStates: { result: Terminal; state: State }[] = [];
  const findings: { invariant: Invariant; visit: Visit<State> }[] = [];
  const seenFindings = new Set<string>();
  let stateLimitReached = false;
  let horizonFrontier = 0;
  let deduplicatedTransitions = 0;

  function enqueue(state: State, parent: Visit<State> | null, transition: string | null) {
    const key = model.key(state);
    if (seen.has(key)) {
      deduplicatedTransitions++;
      return;
    }
    if (queue.length === bounds.maxStates) {
      stateLimitReached = true;
      return;
    }
    seen.add(key);
    queue.push({ state, parent, transition, depth: parent === null ? 0 : parent.depth + 1 });
  }

  for (const state of model.initial) enqueue(state, null, null);
  for (let index = 0; index < queue.length; index++) {
    const visit = queue[index];
    for (const invariant of model.violations(visit.state)) {
      const group = findingGroup?.(visit.state, invariant);
      if (group !== undefined) {
        if (seenFindings.has(group)) continue;
        seenFindings.add(group);
      }
      findings.push({ invariant, visit });
    }

    const terminal = model.terminal(visit.state);
    if (terminal !== null) {
      terminalStates.push({ result: terminal, state: visit.state });
      continue;
    }

    const successors = model.successors(visit.state);
    if (visit.depth === bounds.maxTransitions) {
      if (successors.some(({ state }) => !seen.has(model.key(state)))) horizonFrontier++;
      continue;
    }
    for (const { id, state } of successors) enqueue(state, visit, id);
  }

  return {
    search: { statesExplored: queue.length, deduplicatedTransitions, horizonFrontier, stateLimitReached },
    terminalStates,
    findings: findings.map(({ invariant, visit }) => ({ invariant, trace: traceTo(visit) })),
  };
}
