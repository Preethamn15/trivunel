import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { explore } from "./explorer.ts";
import type { StateModel, Trace } from "./explorer.ts";

const CHECKER_VERSION = "0.1.0";
const OUTCOMES = ["ACK_APPLIED", "TIMEOUT_NO_EFFECT", "TIMEOUT_APPLIED"] as const;
const RETRY_POLICIES = ["same-key", "fresh-key", "stop-for-review"] as const;
const GUARANTEES = ["declared", "absent", "unknown"] as const;
type Outcome = (typeof OUTCOMES)[number];
type RetryPolicy = (typeof RETRY_POLICIES)[number];
type Guarantee = (typeof GUARANTEES)[number];
type Provider = Exclude<Guarantee, "unknown">;
type Terminal = "COMPLETE" | "REVIEW_REQUIRED";
type Invariant = "AT_MOST_ONE_VOUCHER" | "COMPLETION_REQUIRES_ACKNOWLEDGED_EFFECT";

export type VoucherModel = {
  schemaVersion: 1;
  workflow: "voucher-issuance";
  orderId: string;
  retry: RetryPolicy;
  deduplication: Guarantee;
  bounds: { maxAttempts: number; maxFaults: number; maxTransitions: number; maxStates: number };
};

export type VoucherState = {
  world: { provider: Provider; issuedKeys: readonly string[] };
  controller: {
    phase: "PREPARE" | "ISSUE" | Terminal;
    observation: "NONE" | "ACK" | "TIMEOUT";
    attempts: number;
  };
  analysis: { faults: number; firstOutcome: Outcome | null };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function choice<T extends string>(value: unknown, allowed: readonly T[], name: string): T {
  const matched = allowed.find((item) => item === value);
  if (matched === undefined) throw new Error(`${name} must be one of ${allowed.join(", ")}`);
  return matched;
}

function integer(value: unknown, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export function parseVoucherModel(input: unknown): VoucherModel {
  const keys = ["schemaVersion", "workflow", "orderId", "retry", "deduplication", "bounds"];
  if (!isRecord(input) || !matchesKeys(input, keys) || input.schemaVersion !== 1 ||
      input.workflow !== "voucher-issuance") {
    throw new Error("Expected a version 1 voucher-issuance model with the documented fields");
  }
  if (typeof input.orderId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(input.orderId)) {
    throw new Error("orderId must contain 1–64 letters, digits, underscores, or hyphens");
  }
  const bounds = input.bounds;
  if (!isRecord(bounds) || !matchesKeys(bounds, ["maxAttempts", "maxFaults", "maxTransitions", "maxStates"])) {
    throw new Error("bounds must contain maxAttempts, maxFaults, maxTransitions, and maxStates");
  }
  const maxAttempts = integer(bounds.maxAttempts, 1, 8, "maxAttempts");
  return {
    schemaVersion: 1,
    workflow: "voucher-issuance",
    orderId: input.orderId,
    retry: choice(input.retry, RETRY_POLICIES, "retry"),
    deduplication: choice(input.deduplication, GUARANTEES, "deduplication"),
    bounds: {
      maxAttempts,
      maxFaults: integer(bounds.maxFaults, 0, maxAttempts, "maxFaults"),
      maxTransitions: integer(bounds.maxTransitions, 0, 32, "maxTransitions"),
      maxStates: integer(bounds.maxStates, 1, 10_000, "maxStates"),
    },
  };
}

function terminal(state: VoucherState): Terminal | null {
  const { phase } = state.controller;
  return phase === "COMPLETE" || phase === "REVIEW_REQUIRED" ? phase : null;
}

function violations(state: VoucherState): Invariant[] {
  const failed: Invariant[] = [];
  if (state.world.issuedKeys.length > 1) failed.push("AT_MOST_ONE_VOUCHER");
  if (state.controller.phase === "COMPLETE" &&
      (state.controller.observation !== "ACK" || state.world.issuedKeys.length === 0)) {
    failed.push("COMPLETION_REQUIRES_ACKNOWLEDGED_EFFECT");
  }
  return failed;
}

function applyIssuance(state: VoucherState, key: string, outcome: Outcome, model: VoucherModel): VoucherState {
  const { issuedKeys, provider } = state.world;
  const applies = outcome !== "TIMEOUT_NO_EFFECT";
  const reused = provider === "declared" && issuedKeys.includes(key);
  const acknowledged = outcome === "ACK_APPLIED";
  const attempts = state.controller.attempts + 1;
  const retryAllowed = model.retry !== "stop-for-review" && attempts < model.bounds.maxAttempts;

  return {
    world: { provider, issuedKeys: applies && !reused ? [...issuedKeys, key] : issuedKeys },
    controller: {
      phase: acknowledged ? "COMPLETE" : retryAllowed ? "ISSUE" : "REVIEW_REQUIRED",
      observation: acknowledged ? "ACK" : "TIMEOUT",
      attempts,
    },
    analysis: {
      faults: state.analysis.faults + (acknowledged ? 0 : 1),
      firstOutcome: state.analysis.firstOutcome ?? outcome,
    },
  };
}

export function voucherMachine(model: VoucherModel): StateModel<VoucherState, Terminal, Invariant> {
  const providers: readonly Provider[] = model.deduplication === "unknown"
    ? ["declared", "absent"] : [model.deduplication];
  return {
    initial: providers.map((provider): VoucherState => ({
      world: { provider, issuedKeys: [] },
      controller: { phase: "PREPARE", observation: "NONE", attempts: 0 },
      analysis: { faults: 0, firstOutcome: null },
    })),
    key(state) {
      const { world, controller, analysis } = state;
      // Keep firstOutcome so that merged executions still report both initial timeout variants.
      return JSON.stringify([
        world.provider, world.issuedKeys, controller.phase, controller.observation,
        controller.attempts, analysis.faults, analysis.firstOutcome,
      ]);
    },
    terminal,
    violations,
    successors(state) {
      if (state.controller.phase === "PREPARE") {
        return [{ id: "prepare", state: { ...state, controller: { ...state.controller, phase: "ISSUE" } } }];
      }
      if (state.controller.phase !== "ISSUE") return [];

      const attempt = state.controller.attempts + 1;
      const operationKey = `voucher:${model.orderId}`;
      const key = model.retry === "fresh-key" && attempt > 1 ? `${operationKey}:${attempt}` : operationKey;
      const outcomes = state.analysis.faults < model.bounds.maxFaults ? OUTCOMES : OUTCOMES.slice(0, 1);
      return outcomes.map((outcome) => ({
        id: `issue/${attempt}/${outcome}`,
        state: applyIssuance(state, key, outcome, model),
      }));
    },
  };
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function makeCounterexample(model: VoucherModel, invariant: Invariant, trace: Trace<VoucherState>) {
  const body = {
    formatVersion: 1,
    checkerVersion: CHECKER_VERSION,
    modelHash: hash(model),
    basis: model.deduplication === "unknown" ? "modeled-alternative" : "declared-contract",
    invariant,
    trace,
  };
  return { ...body, checksum: hash(body) };
}

export function analyzeVoucher(input: unknown) {
  const model = parseVoucherModel(input);
  const machine = voucherMachine(model);
  const result = explore(machine, model.bounds);
  const first = result.findings[0];
  const failingProviders = new Set(result.findings.map(({ trace }) => trace.initial.world.provider));
  let status: "violation" | "conditional-risk" | "incomplete" | "pass-within-bounds" = "pass-within-bounds";
  if (failingProviders.size === machine.initial.length) status = "violation";
  else if (first) status = "conditional-risk";
  else if (result.search.stateLimitReached) status = "incomplete";
  const terminals = result.terminalStates.map(({ result: outcome, state }) => ({
    provider: state.world.provider,
    firstOutcome: state.analysis.firstOutcome,
    outcome,
    voucherCount: state.world.issuedKeys.length,
    attempts: state.controller.attempts,
    violations: violations(state),
  }));
  const complete = terminals.some(({ outcome }) => outcome === "COMPLETE");
  return {
    checkerVersion: CHECKER_VERSION,
    modelHash: hash(model),
    model,
    search: result.search,
    safety: {
      status,
      failingProviders: [...failingProviders],
      counterexample: first ? makeCounterexample(model, first.invariant, first.trace) : null,
    },
    completion: {
      reachability: complete ? "reachable" : result.search.stateLimitReached ? "undetermined" : "not-reached-within-bounds",
      terminals,
    },
  };
}

export function replayVoucher(input: unknown, witness: unknown) {
  const model = parseVoucherModel(input);
  if (!isRecord(witness) || witness.formatVersion !== 1 || witness.checkerVersion !== CHECKER_VERSION ||
      witness.modelHash !== hash(model) || !isRecord(witness.trace)) {
    throw new Error("Invalid witness or mismatched model or checker version");
  }
  const traceData = witness.trace;
  const traceSteps = traceData.steps;
  if (!Array.isArray(traceSteps)) throw new Error("Invalid witness steps");
  const machine = voucherMachine(model);
  const initial = machine.initial.find((state) => isDeepStrictEqual(state, traceData.initial));
  if (!initial || traceSteps.length > model.bounds.maxTransitions || traceSteps.length >= model.bounds.maxStates) {
    throw new Error("Witness has an invalid initial state or exceeds the model bounds");
  }

  const trace: Trace<VoucherState> = { initial, steps: [] };
  let state = initial;
  for (const [index, step] of traceSteps.entries()) {
    if (!isRecord(step) || machine.violations(state).length > 0) {
      throw new Error(`Invalid witness step ${index + 1}`);
    }
    const transition = machine.successors(state).find(({ id }) => id === step.transition);
    if (!transition || !isDeepStrictEqual(transition.state, step.state)) {
      throw new Error(`Witness does not reproduce transition ${index + 1}`);
    }
    trace.steps.push({ transition: transition.id, state: transition.state });
    state = transition.state;
  }

  const invariant = machine.violations(state).find((failed) => failed === witness.invariant);
  if (!invariant) throw new Error("Witness does not violate the stated invariant");
  const counterexample = makeCounterexample(model, invariant, trace);
  if (!isDeepStrictEqual(counterexample, witness)) throw new Error("Invalid witness metadata or checksum");
  return { status: "reproduced", counterexample };
}
