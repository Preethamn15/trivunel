import { explore } from "./explorer.ts";
import type { StateModel } from "./explorer.ts";
import { choice, integer, isRecord, matchesKeys, orderId } from "./model-input.ts";
import { CHECKER_VERSION, hashJson, makeCounterexample, replayCounterexample } from "./witness.ts";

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

export function parseVoucherModel(input: unknown): VoucherModel {
  const keys = ["schemaVersion", "workflow", "orderId", "retry", "deduplication", "bounds"];
  if (!isRecord(input) || !matchesKeys(input, keys) || input.schemaVersion !== 1 ||
      input.workflow !== "voucher-issuance") {
    throw new Error("Expected a version 1 voucher-issuance model with the documented fields");
  }
  const identifier = orderId(input.orderId);
  const bounds = input.bounds;
  if (!isRecord(bounds) || !matchesKeys(bounds, ["maxAttempts", "maxFaults", "maxTransitions", "maxStates"])) {
    throw new Error("bounds must contain maxAttempts, maxFaults, maxTransitions, and maxStates");
  }
  const maxAttempts = integer(bounds.maxAttempts, 1, 8, "maxAttempts");
  return {
    schemaVersion: 1,
    workflow: "voucher-issuance",
    orderId: identifier,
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

export function analyzeVoucher(input: unknown) {
  const model = parseVoucherModel(input);
  const basis = model.deduplication === "unknown" ? "modeled-alternative" : "declared-contract";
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
    modelHash: hashJson(model),
    model,
    search: result.search,
    safety: {
      status,
      failingProviders: [...failingProviders],
      counterexample: first ? makeCounterexample(model, basis, first.invariant, first.trace) : null,
    },
    completion: {
      reachability: complete ? "reachable" : result.search.stateLimitReached ? "undetermined" : "not-reached-within-bounds",
      terminals,
    },
  };
}

export function replayVoucher(input: unknown, witness: unknown) {
  const model = parseVoucherModel(input);
  const basis = model.deduplication === "unknown" ? "modeled-alternative" : "declared-contract";
  return replayCounterexample(model, basis, voucherMachine(model), witness);
}
