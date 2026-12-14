import { explore } from "./explorer.ts";
import type { SearchBounds, StateModel } from "./explorer.ts";
import { choice, integer, isRecord, matchesKeys, orderId } from "./model-input.ts";
import { CHECKER_VERSION, hashJson, makeCounterexample, replayCounterexample } from "./witness.ts";

const RELEASE_OUTCOMES = ["ACK_APPLIED", "REJECTED_NO_EFFECT", "TIMEOUT_NO_EFFECT", "TIMEOUT_APPLIED"] as const;
const RECOVERY_POLICIES = ["same-key", "fresh-key", "stop-for-review", "abort-on-failure"] as const;
const GUARANTEES = ["declared", "absent", "unknown"] as const;

type ReleaseOutcome = (typeof RELEASE_OUTCOMES)[number];
type RecoveryPolicy = (typeof RECOVERY_POLICIES)[number];
type Guarantee = (typeof GUARANTEES)[number];
type Provider = Exclude<Guarantee, "unknown">;
type Terminal = "FULFILLED" | "ABORTED" | "REVIEW_REQUIRED";
type Observation = "NONE" | "RESERVED" | "BOOKING_ACK" | "BOOKING_REJECTED" |
  "RELEASE_ACK" | "RELEASE_REJECTED" | "RELEASE_TIMEOUT";
type Invariant = "NO_DUPLICATE_RESTOCK" | "ABORT_WITHOUT_RESIDUAL_EFFECTS" |
  "ABORT_REQUIRES_RELEASE_ACK" | "FULFILLMENT_REQUIRES_BOOKING_AND_HOLD";

export type WarehouseModel = {
  schemaVersion: 1;
  workflow: "warehouse-compensation";
  orderId: string;
  recovery: RecoveryPolicy;
  releaseDeduplication: Guarantee;
  bounds: SearchBounds & { maxReleaseAttempts: number; maxReleaseFaults: number };
};

export type WarehouseState = {
  world: { provider: Provider; available: number; reservationActive: boolean; courierBooked: boolean };
  history: { restockKeys: readonly string[] };
  controller: { phase: "RESERVE" | "BOOK" | "RELEASE" | Terminal; observation: Observation; releaseAttempts: number };
  analysis: { releaseFaults: number; firstReleaseOutcome: ReleaseOutcome | null };
};

export function parseWarehouseModel(input: unknown): WarehouseModel {
  const keys = ["schemaVersion", "workflow", "orderId", "recovery", "releaseDeduplication", "bounds"];
  if (!isRecord(input) || !matchesKeys(input, keys) || input.schemaVersion !== 1 ||
      input.workflow !== "warehouse-compensation") {
    throw new Error("Expected a version 1 warehouse-compensation model with the documented fields");
  }
  const identifier = orderId(input.orderId);
  const bounds = input.bounds;
  if (!isRecord(bounds) ||
      !matchesKeys(bounds, ["maxReleaseAttempts", "maxReleaseFaults", "maxTransitions", "maxStates"])) {
    throw new Error("bounds must contain maxReleaseAttempts, maxReleaseFaults, maxTransitions, and maxStates");
  }

  const maxReleaseAttempts = integer(bounds.maxReleaseAttempts, 1, 8, "maxReleaseAttempts");
  return {
    schemaVersion: 1,
    workflow: "warehouse-compensation",
    orderId: identifier,
    recovery: choice(input.recovery, RECOVERY_POLICIES, "recovery"),
    releaseDeduplication: choice(input.releaseDeduplication, GUARANTEES, "releaseDeduplication"),
    bounds: {
      maxReleaseAttempts,
      maxReleaseFaults: integer(bounds.maxReleaseFaults, 0, maxReleaseAttempts, "maxReleaseFaults"),
      maxTransitions: integer(bounds.maxTransitions, 0, 32, "maxTransitions"),
      maxStates: integer(bounds.maxStates, 1, 10_000, "maxStates"),
    },
  };
}

function terminal(state: WarehouseState): Terminal | null {
  const { phase } = state.controller;
  return phase === "FULFILLED" || phase === "ABORTED" || phase === "REVIEW_REQUIRED" ? phase : null;
}

function violations({ world, history, controller }: WarehouseState): Invariant[] {
  const failed: Invariant[] = [];
  if (history.restockKeys.length > 1) failed.push("NO_DUPLICATE_RESTOCK");
  if (controller.phase === "ABORTED") {
    if (world.reservationActive || world.courierBooked) failed.push("ABORT_WITHOUT_RESIDUAL_EFFECTS");
    if (controller.observation !== "RELEASE_ACK") failed.push("ABORT_REQUIRES_RELEASE_ACK");
  }
  if (controller.phase === "FULFILLED" &&
      (!world.courierBooked || !world.reservationActive || controller.observation !== "BOOKING_ACK")) {
    failed.push("FULFILLMENT_REQUIRES_BOOKING_AND_HOLD");
  }
  return failed;
}

function advanceAfterRelease(
  controller: WarehouseState["controller"],
  observation: Observation,
  model: WarehouseModel,
): WarehouseState["controller"] {
  const releaseAttempts = controller.releaseAttempts + 1;
  let phase: WarehouseState["controller"]["phase"] = "RELEASE";
  if (observation === "RELEASE_ACK" || model.recovery === "abort-on-failure") phase = "ABORTED";
  else if (model.recovery === "stop-for-review" || releaseAttempts >= model.bounds.maxReleaseAttempts) {
    phase = "REVIEW_REQUIRED";
  }
  return { phase, observation, releaseAttempts };
}

function applyRelease(state: WarehouseState, key: string, outcome: ReleaseOutcome, model: WarehouseModel): WarehouseState {
  const { world, history, controller, analysis } = state;
  const applied = outcome === "ACK_APPLIED" || outcome === "TIMEOUT_APPLIED";
  const deduplicated = world.provider === "declared" && history.restockKeys.includes(key);
  const creditsStock = applied && !deduplicated;
  const observation = outcome === "ACK_APPLIED" ? "RELEASE_ACK"
    : outcome === "REJECTED_NO_EFFECT" ? "RELEASE_REJECTED" : "RELEASE_TIMEOUT";

  return {
    world: creditsStock ? { ...world, available: world.available + 1, reservationActive: false } : world,
    history: creditsStock ? { restockKeys: [...history.restockKeys, key] } : history,
    controller: advanceAfterRelease(controller, observation, model),
    analysis: {
      releaseFaults: analysis.releaseFaults + (observation === "RELEASE_ACK" ? 0 : 1),
      firstReleaseOutcome: analysis.firstReleaseOutcome ?? outcome,
    },
  };
}

export function warehouseMachine(model: WarehouseModel): StateModel<WarehouseState, Terminal, Invariant> {
  const providers: readonly Provider[] = model.releaseDeduplication === "unknown"
    ? ["declared", "absent"] : [model.releaseDeduplication];
  return {
    initial: providers.map((provider): WarehouseState => ({
      world: { provider, available: 1, reservationActive: false, courierBooked: false },
      history: { restockKeys: [] },
      controller: { phase: "RESERVE", observation: "NONE", releaseAttempts: 0 },
      analysis: { releaseFaults: 0, firstReleaseOutcome: null },
    })),
    key({ world, history, controller, analysis }) {
      return JSON.stringify([
        world.provider, world.available, world.reservationActive, world.courierBooked, history.restockKeys,
        controller.phase, controller.observation, controller.releaseAttempts,
        analysis.releaseFaults, analysis.firstReleaseOutcome,
      ]);
    },
    terminal,
    violations,
    successors(state) {
      const { world, controller, analysis } = state;
      switch (controller.phase) {
        case "RESERVE":
          return [{
            id: "reserve",
            state: {
              ...state,
              world: { ...world, available: world.available - 1, reservationActive: true },
              controller: { ...controller, phase: "BOOK", observation: "RESERVED" },
            },
          }];
        case "BOOK":
          return [
            { id: "book/ACK", state: {
              ...state,
              world: { ...world, courierBooked: true },
              controller: { ...controller, phase: "FULFILLED", observation: "BOOKING_ACK" },
            } },
            { id: "book/REJECTED_NO_EFFECT", state: {
              ...state, controller: { ...controller, phase: "RELEASE", observation: "BOOKING_REJECTED" },
            } },
          ];
        case "RELEASE": {
          const attempt = controller.releaseAttempts + 1;
          const operationKey = `release:${model.orderId}`;
          const key = model.recovery === "fresh-key" && attempt > 1 ? `${operationKey}:${attempt}` : operationKey;
          const outcomes = analysis.releaseFaults < model.bounds.maxReleaseFaults
            ? RELEASE_OUTCOMES : RELEASE_OUTCOMES.slice(0, 1);
          return outcomes.map((outcome) => ({
            id: `release/${attempt}/${outcome}`,
            state: applyRelease(state, key, outcome, model),
          }));
        }
        default:
          return [];
      }
    },
  };
}

export function analyzeWarehouse(input: unknown) {
  const model = parseWarehouseModel(input);
  const machine = warehouseMachine(model);
  const basis = model.releaseDeduplication === "unknown" ? "modeled-alternative" : "declared-contract";
  const result = explore(machine, model.bounds);
  const first = result.findings[0];
  const failingProviders = new Set(result.findings.map(({ trace }) => trace.initial.world.provider));
  let status: "violation" | "conditional-risk" | "incomplete" | "pass-within-bounds" = "pass-within-bounds";
  if (failingProviders.size === machine.initial.length) status = "violation";
  else if (first) status = "conditional-risk";
  else if (result.search.stateLimitReached) status = "incomplete";

  const terminals = result.terminalStates.map(({ result: outcome, state }) => ({
    provider: state.world.provider,
    firstReleaseOutcome: state.analysis.firstReleaseOutcome,
    outcome,
    observation: state.controller.observation,
    attempts: state.controller.releaseAttempts,
    available: state.world.available,
    reservationActive: state.world.reservationActive,
    courierBooked: state.world.courierBooked,
    restockCredits: state.history.restockKeys.length,
    violations: violations(state),
  }));
  function reachability(outcome: Terminal) {
    if (terminals.some((item) => item.outcome === outcome && item.violations.length === 0)) return "reachable";
    return result.search.stateLimitReached ? "undetermined" : "not-reached-within-bounds";
  }
  return {
    checkerVersion: CHECKER_VERSION,
    modelHash: hashJson(model),
    model,
    search: result.search,
    safety: {
      status,
      failingProviders: [...failingProviders],
      failingInvariants: [...new Set(result.findings.map(({ invariant }) => invariant))],
      counterexample: first ? makeCounterexample(model, basis, first.invariant, first.trace) : null,
    },
    completion: {
      fulfillment: reachability("FULFILLED"),
      compensatedAbort: reachability("ABORTED"),
      terminals,
    },
  };
}

export function replayWarehouse(input: unknown, witness: unknown) {
  const model = parseWarehouseModel(input);
  const basis = model.releaseDeduplication === "unknown" ? "modeled-alternative" : "declared-contract";
  return replayCounterexample(model, basis, warehouseMachine(model), witness);
}
