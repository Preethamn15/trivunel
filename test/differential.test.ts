import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateContract } from "../src/contract.ts";
import { analyzeDeclarative } from "../src/declarative.ts";
import { explore } from "../src/explorer.ts";
import type { SearchBounds, StateModel, Trace } from "../src/explorer.ts";
import { compileContract } from "../src/interpreter.ts";
import type { InterpretedState } from "../src/interpreter.ts";
import { analyzeVoucher, voucherMachine } from "../src/voucher.ts";
import type { VoucherModel, VoucherState } from "../src/voucher.ts";
import { analyzeWarehouse, warehouseMachine } from "../src/warehouse.ts";
import type { WarehouseModel, WarehouseState } from "../src/warehouse.ts";

type Provider = "guaranteed" | "absent";
type Policy = WarehouseModel["recovery"];
type Configuration = {
  policy: Policy;
  guarantee: WarehouseModel["releaseDeduplication"];
  attempts: number;
  faults: number;
  horizon: number;
  cap: number;
};
type Projection = {
  provider: Provider;
  position: string;
  observation: string;
  current: Record<string, boolean | number>;
  history: number;
  operationAttempts: number;
  stepAttempts: number;
  remainingFaults: number;
  requests: string[];
  operations: string[];
  terminal: string | null;
  rules: string[];
  priorViolation: boolean;
};
type LegacyReport<State> = {
  search: { statesExplored: number; stateLimitReached: boolean; horizonFrontier: number };
  safety: { status: string; counterexample: { invariant: string; trace: Trace<State> } | null };
};
type Pair<State> = {
  domain: "voucher" | "warehouse";
  config: Configuration;
  bounds: SearchBounds;
  bytes: Buffer;
  legacy: StateModel<State, string, string>;
  legacyReport(): LegacyReport<State>;
  project(state: State): Omit<Projection, "terminal" | "rules" | "priorViolation">;
};

const guarantee = (value: "declared" | "absent"): Provider => value === "declared" ? "guaranteed" : "absent";
const key = (operation: string, ordinal = 1) => JSON.stringify([operation, ordinal]);
const read = (path: string) => JSON.parse(readFileSync(new URL(`../fixtures/${path}.json`, import.meta.url), "utf8"));
const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
const sorted = (values: Iterable<string>) => [...values].sort();

function requestKeys(legacy: readonly string[], operation: string): string[] {
  return sorted(new Set(legacy.map((entry) => {
    if (entry === operation) return key(operation);
    assert.ok(entry.startsWith(`${operation}:`), entry);
    const ordinal = Number(entry.slice(operation.length + 1));
    assert.ok(Number.isSafeInteger(ordinal) && ordinal > 1, entry);
    return key(operation, ordinal);
  })));
}

function configureContract(domain: Pair<unknown>["domain"], config: Configuration): Buffer {
  const voucher = domain === "voucher";
  const step = voucher ? "issue" : "release";
  const writer = voucher ? "issueVoucher" : "releaseStock";
  const historical = voucher ? "issued" : "restockCredits";
  const contract = read(`contracts/${domain}`);
  contract.bounds = { maxTransitions: config.horizon, maxStates: config.cap, faults: { [step]: config.faults } };
  contract.facts[historical].max = Math.max(2, config.attempts);
  if (!voucher) contract.facts.available.max = Math.max(2, config.attempts);
  contract.tools[writer].deduplication = config.guarantee === "declared" ? "guaranteed" : config.guarantee;
  const retry = contract.steps[step].retry;
  if (config.policy === "abort-on-failure" || config.policy === "stop-for-review") {
    const target = config.policy === "abort-on-failure" ? "aborted" : "review";
    for (const observation of retry.on) contract.steps[step].on[observation] = target;
    delete contract.steps[step].retry;
    if (target === "aborted") delete contract.terminals.review;
  } else {
    retry.key = config.policy === "same-key" ? "same" : "fresh";
    retry.maxAttempts = config.attempts;
  }
  return encode(contract);
}

function voucher(config: Configuration): Pair<VoucherState> {
  assert.notEqual(config.policy, "abort-on-failure");
  const bounds = { maxAttempts: config.attempts, maxFaults: config.faults, maxTransitions: config.horizon, maxStates: config.cap };
  const legacyModel: VoucherModel = { ...read("voucher"), deduplication: config.guarantee, retry: config.policy, bounds };
  return {
    domain: "voucher", bounds, config, bytes: configureContract("voucher", config),
    legacy: voucherMachine(legacyModel), legacyReport: () => analyzeVoucher(legacyModel),
    project({ world, controller, analysis }) {
      const { phase, attempts, observation } = controller;
      const prepared = phase !== "PREPARE";
      const operation = "voucher:O-17";
      const requests = requestKeys(world.issuedKeys, operation);
      if (prepared) requests.push(key("prepare:O-17"));
      return {
        provider: guarantee(world.provider), position: { PREPARE: "prepare", ISSUE: "issue", COMPLETE: "complete", REVIEW_REQUIRED: "review" }[phase],
        observation: phase === "ISSUE" && attempts === 0 ? "PREPARED" : observation,
        current: { prepared }, history: world.issuedKeys.length, operationAttempts: attempts,
        stepAttempts: phase === "ISSUE" ? attempts : 0, remainingFaults: config.faults - analysis.faults,
        requests: sorted(requests), operations: [...(prepared ? ["prepare:O-17"] : []), ...(world.issuedKeys.length ? [operation] : [])],
      };
    },
  };
}

function warehouse(config: Configuration): Pair<WarehouseState> {
  const bounds = { maxReleaseAttempts: config.attempts, maxReleaseFaults: config.faults, maxTransitions: config.horizon, maxStates: config.cap };
  const legacyModel: WarehouseModel = { ...read("warehouse"), releaseDeduplication: config.guarantee, recovery: config.policy, bounds };
  return {
    domain: "warehouse", bounds, config, bytes: configureContract("warehouse", config),
    legacy: warehouseMachine(legacyModel), legacyReport: () => analyzeWarehouse(legacyModel),
    project({ world, history, controller, analysis }) {
      const { phase, releaseAttempts, observation } = controller;
      const operation = "release:W-21";
      const requests = requestKeys(history.restockKeys, operation);
      const operations = history.restockKeys.length ? [operation] : [];
      if (phase !== "RESERVE") { requests.push(key("hold:W-21")); operations.push("hold:W-21"); }
      if (world.courierBooked) { requests.push(key("booking:W-21")); operations.push("booking:W-21"); }
      return {
        provider: guarantee(world.provider), position: { RESERVE: "reserve", BOOK: "book", RELEASE: "release",
          FULFILLED: "fulfilled", ABORTED: "aborted", REVIEW_REQUIRED: "review" }[phase], observation,
        current: { available: world.available, courierBooked: world.courierBooked, holdActive: world.reservationActive },
        history: history.restockKeys.length, operationAttempts: releaseAttempts,
        stepAttempts: phase === "RELEASE" ? releaseAttempts : 0, remainingFaults: config.faults - analysis.releaseFaults,
        requests: sorted(requests), operations: sorted(operations),
      };
    },
  };
}

function normalizedAction(id: string): string {
  const [step, attempt, outcome] = id.split("/");
  if (step === "prepare" || step === "reserve") return `${step}/outcome/${step === "prepare" ? "PREPARED" : "RESERVED"}`;
  return `${step}/outcome/${step === "book" ? attempt : outcome}`;
}

function compare<State>(pair: Pair<State>) {
  const { bounds, legacy } = pair;
  const validated = validateContract(pair.bytes);
  assert.ok(validated.ok, JSON.stringify(validated));
  const machine = compileContract(validated.contract);
  const isVoucher = pair.domain === "voucher";
  const writer = isVoucher ? "issueVoucher" : "releaseStock";
  const operation = isVoucher ? "voucher:O-17" : "release:W-21";
  const pool = isVoucher ? "issue" : "release";
  const oldClasses: Record<string, string> = { COMPLETE: "success", FULFILLED: "success", ABORTED: "compensated", REVIEW_REQUIRED: "review" };
  const worldProvider = new Map(machine.worlds.map(({ id, guarantees }) => [id, guarantees[writer] ?? guarantee(pair.config.guarantee as "declared" | "absent")]));

  function oldSnapshot(state: State, violated: boolean): Projection {
    const terminal = legacy.terminal(state);
    const rules = sorted(legacy.violations(state));
    return { ...pair.project(state), terminal: terminal ? oldClasses[terminal] : null, rules, priorViolation: violated || rules.length > 0 };
  }

  function newSnapshot(state: InterpretedState): Projection {
    const { position, observation, operationAttempts } = state.controller;
    assert.ok(position.kind === "step" || position.kind === "terminal", JSON.stringify(position));
    return {
      provider: worldProvider.get(state.assumptionWorld)!, position: position.id, observation,
      current: state.world.facts, history: state.world.history[isVoucher ? "issued" : "restockCredits"],
      operationAttempts: operationAttempts[operation] ?? 0, stepAttempts: position.kind === "step" ? position.attempts : 0,
      remainingFaults: state.remainingFaults[pool], requests: [...state.world.appliedRequests], operations: [...state.world.appliedOperations],
      terminal: machine.terminal(state), rules: sorted(machine.violations(state).map((rule) => rule.replace(/^invariant\//, ""))),
      priorViolation: state.hasViolation,
    };
  }

  type Visit = { old: State; current: InterpretedState; labels: string[]; violated: boolean };
  const queue: Visit[] = legacy.initial.map((old) => {
    const provider = pair.project(old).provider;
    const current = machine.initial.find((state) => worldProvider.get(state.assumptionWorld) === provider);
    assert.ok(current, provider);
    return { old, current, labels: [], violated: false };
  });
  assert.equal(queue.length, machine.initial.length);
  const groups = new Map<string, { signature: unknown; keys: Set<string>; paths: string[][]; state: Projection }>();
  const shortest = new Map<string, number>();
  const completions = new Set<string>();
  const visits = new Map<string, Visit>();
  for (let n = 0; n < queue.length; n++) {
    const visit = queue[n];
    const old = oldSnapshot(visit.old, visit.violated);
    const current = newSnapshot(visit.current);
    const describe = `${pair.domain} ${old.provider} ${visit.labels.join(" → ")}`;
    assert.deepEqual(current, old, describe);
    visits.set(JSON.stringify([old.provider, ...visit.labels]), visit);
    for (const rule of old.rules) {
      const id = `${old.provider}/${rule}`;
      if (!shortest.has(id)) shortest.set(id, visit.labels.length);
    }
    if (old.terminal && !old.priorViolation) completions.add(`${old.provider}/${old.position}`);

    const left = legacy.successors(visit.old);
    const right = machine.successors(visit.current);
    assert.deepEqual(right.map(({ id }) => id), left.map(({ id }) => normalizedAction(id)), describe);
    const successorProjections = left.map(({ state }, i) => {
      const target = right[i];
      const projection = oldSnapshot(state, old.priorViolation);
      assert.deepEqual(newSnapshot(target.state), projection, `${describe} → ${target.id}`);
      if (visit.labels.length < bounds.maxTransitions) {
        queue.push({ old: state, current: target.state, labels: [...visit.labels, target.id], violated: old.priorViolation });
      }
      return [target.id, projection, machine.key(target.state)];
    });
    const productionKey = machine.key(visit.current);
    const signature = [old, successorProjections];
    const group = groups.get(productionKey) ?? { signature, keys: new Set<string>(), paths: [], state: old };
    assert.deepEqual(signature, group.signature, `Invalid merge: ${describe}`);
    group.keys.add(legacy.key(visit.old));
    group.paths.push(visit.labels);
    groups.set(productionKey, group);
  }

  const newReport = analyzeDeclarative(pair.bytes);
  const oldReport = pair.legacyReport();
  assert.equal(newReport.coverage.stateLimitReached, false);
  assert.equal(newReport.coverage.statesExplored, groups.size);
  assert.equal(newReport.coverage.horizonFrontier > 0, oldReport.search.horizonFrontier > 0);
  const expected = !newReport.coverage.complete && oldReport.safety.status === "pass-within-bounds" ? "incomplete" : oldReport.safety.status;
  assert.equal(newReport.safety.status, expected);
  const found = explore(machine, bounds, (state, rule) => `${state.assumptionWorld}/${rule}`).findings;
  assert.deepEqual([...found.map(({ invariant, trace }) => [`${worldProvider.get(trace.initial.assumptionWorld)}/${invariant.replace(/^invariant\//, "")}`, trace.steps.length])].sort(), [...shortest].sort());

  for (const world of newReport.completion) {
    for (const terminal of world.terminals) {
      const reached = completions.has(`${worldProvider.get(world.assumptionWorld)}/${terminal.terminal}`);
      assert.equal(terminal.reachableWithoutViolation, reached ? "reachable" : newReport.coverage.complete ? "not-reached-within-bounds" : "undetermined");
      assert.equal(terminal.validCompletion, reached && ["success", "compensated"].includes(terminal.classification));
    }
  }

  const witness = newReport.safety.counterexample?.proof;
  const reference = oldReport.safety.counterexample;
  assert.equal(witness?.trace.steps.length, reference?.trace.steps.length);
  if (witness && reference) {
    const newLabels = witness.trace.steps.map(({ transition }) => transition);
    const legacyLabels = reference.trace.steps.map(({ transition }) => normalizedAction(transition));
    const selectedOld = visits.get(JSON.stringify([worldProvider.get(witness.trace.initial.assumptionWorld), ...newLabels]));
    const selectedNew = visits.get(JSON.stringify([pair.project(reference.trace.initial).provider, ...legacyLabels]));
    assert.ok(selectedOld);
    assert.ok(selectedNew);
    assert.ok(legacy.violations(selectedOld.old).includes(witness.invariant.replace(/^invariant\//, "")));
    assert.ok(machine.violations(selectedNew.current).includes(`invariant/${reference.invariant}`));
    for (const [index, { state }] of witness.trace.steps.entries()) {
      const prefix = visits.get(JSON.stringify([worldProvider.get(state.assumptionWorld), ...newLabels.slice(0, index + 1)]));
      assert.ok(prefix);
      assert.deepEqual(newSnapshot(state), oldSnapshot(prefix.old, prefix.violated));
    }
    for (const [index, { state }] of reference.trace.steps.entries()) {
      const prefix = visits.get(JSON.stringify([pair.project(state).provider, ...legacyLabels.slice(0, index + 1)]));
      assert.ok(prefix);
      assert.deepEqual(oldSnapshot(state, prefix.violated), newSnapshot(prefix.current));
    }
  }
  return {
    paths: queue.length,
    merges: [...groups.values()].filter(({ keys }) => keys.size > 1),
    legacyStates: oldReport.search.statesExplored,
    declarativeStates: newReport.coverage.statesExplored,
  };
}

function configuration(domain: "voucher" | "warehouse", changes: Partial<Configuration> = {}): Configuration {
  return { policy: "same-key", guarantee: "absent", attempts: 2, faults: domain === "voucher" ? 1 : 2,
    horizon: 4, cap: domain === "voucher" ? 100 : 128, ...changes };
}

for (const domain of ["voucher", "warehouse"] as const) {
  function verify(config: Configuration) {
    return domain === "voucher" ? compare(voucher(config)) : compare(warehouse(config));
  }
  test(`${domain} policies agree on every reachable paired prefix across all guarantee variants`, (t) => {
    const policies: Policy[] = ["same-key", "fresh-key", "stop-for-review"];
    if (domain === "warehouse") policies.push("abort-on-failure");
    let prefixes = 0;
    for (const policy of policies) {
      for (const provider of ["declared", "absent", "unknown"] as const) {
        prefixes += verify(configuration(domain, { policy, guarantee: provider })).paths;
      }
    }
    t.diagnostic(`${policies.length * 3} policy/guarantee cases, ${prefixes} compared history prefixes`);
  });

  test(`${domain} boundaries agree at one attempt, zero faults, extended attempts and short horizons`, (t) => {
    const cases = [
      { attempts: 1, faults: 1 }, { guarantee: "declared", attempts: 3, faults: 0, horizon: 5 },
      { policy: "fresh-key", guarantee: "declared", attempts: 3, faults: 2, horizon: 5 },
      { guarantee: "unknown", attempts: 3, faults: 3, horizon: 5 },
      ...[0, 1, 2, 3].map((horizon) => ({ horizon })),
    ] as const;
    const prefixes = cases.reduce((count, settings) => count + verify(configuration(domain, settings)).paths, 0);
    t.diagnostic(`${cases.length} boundary cases, ${prefixes} compared history prefixes`);
  });

  test(`${domain} merge audit checks equivalent futures in all fixtures with reduced state counts`, (t) => {
    for (const provider of (domain === "voucher" ? ["declared", "unknown"] : ["declared", "absent", "unknown"]) as Configuration["guarantee"][]) {
      const audit = verify(configuration(domain, { guarantee: provider }));
      const collapsed = audit.merges.reduce((count, group) => count + group.keys.size - 1, 0);
      assert.equal(collapsed, audit.legacyStates - audit.declarativeStates);
      assert.ok(collapsed > 0);
      t.diagnostic(`${provider}: ${audit.merges.length} merge groups account for ${collapsed} reference states (${audit.legacyStates} -> ${audit.declarativeStates})`);
    }
  });
}

test("state-cap comparisons account for native state keys rather than claiming an equal frontier", () => {
  for (const domain of ["voucher", "warehouse"] as const) {
    for (const cap of [1, 2, 3]) {
      const config = configuration(domain, { cap, guarantee: "unknown" });
      const pair = domain === "voucher" ? voucher(config) : warehouse(config);
      const old = pair.legacyReport();
      const current = analyzeDeclarative(pair.bytes);
      assert.equal(old.search.stateLimitReached, true);
      assert.equal(current.coverage.stateLimitReached, true);
      assert.equal(old.safety.status, "incomplete");
      assert.equal(current.safety.status, "incomplete");
      assert.ok(current.completion.every((world) => world.terminals.every((entry) => entry.reachableWithoutViolation === "undetermined")));
    }
  }

  const merged = voucher(configuration("voucher", { cap: 6, guarantee: "declared" }));
  assert.equal(merged.legacyReport().safety.status, "incomplete");
  assert.equal(analyzeDeclarative(merged.bytes).safety.status, "pass-within-bounds");
  const verified = compare(voucher(configuration("voucher", { guarantee: "declared" })));
  assert.deepEqual([verified.legacyStates, verified.declarativeStates], [7, 6]);

  const witnessed = warehouse(configuration("warehouse", { cap: 6, policy: "abort-on-failure", guarantee: "declared" }));
  const old = witnessed.legacyReport();
  const current = analyzeDeclarative(witnessed.bytes);
  assert.equal(old.search.stateLimitReached, true);
  assert.equal(current.coverage.stateLimitReached, true);
  assert.equal(old.safety.status, "violation");
  assert.equal(current.safety.status, "violation");
  assert.equal(current.safety.counterexample?.proof.invariant, `invariant/${old.safety.counterexample?.invariant}`);
});

test("all seven checked-in reference/declarative pairs match directly", () => {
  const names = ["", "-repaired", "-unknown"] as const;
  const guarantees = ["absent", "declared", "unknown"] as const;
  const contract = (name: string) => readFileSync(new URL(`../fixtures/contracts/${name}.json`, import.meta.url));
  for (const [i, suffix] of names.entries()) {
    const v = voucher(configuration("voucher", { guarantee: guarantees[i] }));
    compare({ ...v, bytes: contract(`voucher${suffix}`) });
    const w = warehouse(configuration("warehouse", { guarantee: guarantees[i] }));
    compare({ ...w, bytes: contract(`warehouse${suffix}`) });
  }
  const abort = warehouse(configuration("warehouse", { policy: "abort-on-failure", guarantee: "declared" }));
  compare({ ...abort, bytes: contract("warehouse-abort") });
});

test("converging nonterminal compensation histories keep the same retry, fault, and future choices", () => {
  const audit = compare(warehouse(configuration("warehouse", { attempts: 3, faults: 3, horizon: 5, guarantee: "declared" })));
  const firstRejected = "release/outcome/REJECTED_NO_EFFECT";
  const timeout = "release/outcome/TIMEOUT_NO_EFFECT";
  const merged = audit.merges.find(({ state, paths }) => state.position === "release" &&
    paths.some((path) => path.at(-2) === firstRejected && path.at(-1) === timeout) &&
    paths.some((path) => path.at(-2) === timeout && path.at(-1) === timeout));
  assert.ok(merged, "both histories share an audited nonterminal key");
  assert.equal(merged.state.operationAttempts, 2);
  assert.equal(merged.state.stepAttempts, 2);
  assert.equal(merged.state.remainingFaults, 1);
  assert.equal(merged.state.current.holdActive, true);
  assert.equal(merged.state.history, 0);
  assert.equal(merged.state.priorViolation, false);
});
