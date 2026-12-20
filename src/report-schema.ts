import { CONTRACT_LIMITS as limits } from "./contract-schema.ts";
import type { Schema } from "./contract-schema.ts";

export const REPORT_VERSION = 1;
export const REPORT_LIMIT = 4 * 1024 * 1024;
export const REPORT_EXCLUSIONS = [
  "provider-conformance", "parallel-workflows", "late-commits", "partial-effects",
  "crash-recovery", "dynamic-payloads", "key-expiry", "provider-inconsistency",
] as const;

const literal = (value: string | number | boolean): Schema => ({ const: value });
const pick = (...values: string[]): Schema => ({ enum: values });
const either = (...values: Schema[]): Schema => ({ anyOf: values });
const int = (maximum: number, minimum = 0): Schema => ({ type: "integer", minimum, maximum });
const list = (items: Schema, maxItems: number, minItems = 0): Schema => ({ type: "array", items, minItems, maxItems });
const object = (properties: Record<string, Schema>, optional: Record<string, Schema> = {}): Schema => ({
  type: "object", properties: { ...properties, ...optional }, required: Object.keys(properties),
  additionalProperties: false, maxProperties: Object.keys(properties).length + Object.keys(optional).length,
});
const bool: Schema = { type: "boolean" };
const text = (limit: number): Schema => ({ type: "string", pattern: `^[^\\u0000-\\u001f\\u007f-\\u009f]{1,${limit}}$` });
const token: Schema = {
  type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$",
  not: { enum: ["__proto__", "constructor", "prototype"] },
};
const operation = { ...token, pattern: "^[A-Za-z][A-Za-z0-9_:-]{0,95}$" };
const rule: Schema = { type: "string", pattern: "^(invariant|precondition)/[A-Za-z][A-Za-z0-9_-]{0,63}$" };
const hash: Schema = { type: "string", pattern: "^[0-9a-f]{64}$" };
const version: Schema = { type: "string", pattern: "^[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}$" };
const world: Schema = { type: "string", pattern: "^world-([1-9]|1[0-6])$" };
const map = (value: Schema, maxProperties: number, propertyNames = token): Schema => ({
  type: "object", propertyNames, additionalProperties: value, maxProperties,
});
const known = pick("guaranteed", "absent");
const declared = pick("guaranteed", "absent", "unknown");
const terminalClass = pick("success", "compensated", "review", "stopped");
const worlds = list(world, limits.assumptionWorlds, 1);
const diagnostic = object({
  code: pick("counter-out-of-domain", "unsupported-runtime"), step: token, message: text(512),
}, { outcome: token, fact: token, attemptedValue: int(2 * limits.magnitude, -limits.magnitude) });
const position = either(
  object({ kind: literal("step"), id: token, attempts: int(limits.attempts) }),
  object({ kind: literal("terminal"), id: token, classification: terminalClass }),
  object({ kind: literal("blocked"), step: token, predicate: int(limits.predicates - 1) }),
  object({ kind: literal("incomplete"), diagnostic }),
);
const faultMap = map(int(limits.faults), limits.faultPools);
const state = object({
  assumptionWorld: world,
  world: object({
    facts: map(either(bool, int(limits.magnitude)), limits.facts),
    history: map(int(limits.magnitude), limits.facts),
    appliedOperations: list(operation, limits.transitions),
    appliedRequests: list({
      type: "string", pattern: '^\\["[A-Za-z][A-Za-z0-9_:-]{0,95}",(?:[1-9]|[12][0-9]|3[0-2])\\]$',
    }, limits.transitions),
  }),
  controller: object({
    position, observation: token,
    operationAttempts: map(int(limits.transitions, 1), limits.transitions, operation),
  }),
  remainingFaults: faultMap,
  hasViolation: bool,
});
const witness = object({
  formatVersion: literal(2), contractHash: hash, semanticsVersion: version,
  proof: object({
    formatVersion: literal(1), checkerVersion: version, modelHash: hash,
    basis: pick("modeled-alternative", "declared-contract"), invariant: rule,
    trace: object({
      initial: state,
      steps: list(object({ transition: text(150), state }), limits.transitions),
    }),
    checksum: hash,
  }),
});
const search = {
  maxTransitions: int(limits.transitions), maxStates: int(limits.states, 1),
};
const classifiedFinding = pick("violation", "conditional-risk");
const verdict = pick("pass-within-bounds", "violation", "conditional-risk", "incomplete");
const terminal = object({
  terminal: token, classification: terminalClass, safeStates: int(limits.states), unsafeStates: int(limits.states),
  reachableWithoutViolation: pick("reachable", "not-reached-within-bounds", "undetermined"),
  validCompletion: bool,
});

export const REPORT_SCHEMA_V1 = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "AgentPreflight portable analysis report v1",
  ...object({
    reportVersion: literal(REPORT_VERSION),
    versions: object({ analyzer: version, interpreter: version }),
    contract: object({ id: token, schemaVersion: literal(1), canonicalHash: hash }),
    verdict,
    gate: object({
      status: pick("passed", "blocked"),
      reason: pick("passed", "violation", "conditional-risk", "incomplete", "completion-required"),
      requireCompletion: bool,
    }),
    coverage: object({
      complete: bool, statesExplored: int(limits.states, 1),
      deduplicatedTransitions: int(limits.states * limits.outcomes + limits.assumptionWorlds),
      horizonFrontier: int(limits.states), stateLimitReached: bool,
    }),
    bounds: object({ declared: object(search), effective: object(search), faults: faultMap }),
    assumptionWorlds: list(object({ id: world, guarantees: map(known, limits.tools) }), limits.assumptionWorlds, 1),
    declaredGuarantees: { ...map(either(
      object({ kind: literal("write"), deduplication: declared }),
      object({ kind: literal("probe"), certainty: pick("authoritative", "unknown") }),
    ), limits.tools), minProperties: 1 },
    excludedBehaviors: list(pick(...REPORT_EXCLUSIONS), REPORT_EXCLUSIONS.length, REPORT_EXCLUSIONS.length),
    findings: list(object({
      rule, classification: classifiedFinding, worlds, shortestTransitions: int(limits.transitions),
      explanation: text(256), recommendations: list(object({
        action: text(512), requiredAssumptions: list(text(512), 4, 1),
      }), 2),
    }), limits.invariants + limits.steps),
    conditionalFindings: list(rule, limits.invariants + limits.steps),
    completion: object({
      reachableInEveryWorld: bool,
      byWorld: list(object({
        assumptionWorld: world, terminals: list(terminal, limits.terminals, 1),
      }), limits.assumptionWorlds, 1),
    }),
    reviewOutcomes: list(object({
      assumptionWorld: world, terminal: token, safeStates: int(limits.states), unsafeStates: int(limits.states),
      reachableWithoutViolation: pick("reachable", "not-reached-within-bounds", "undetermined"),
    }), limits.assumptionWorlds * limits.terminals),
    runtimeDiagnostics: list(object({
      diagnostic, affectedWorlds: worlds,
    }), limits.states),
    counterexamples: list(object({
      witness, assumptionWorld: world,
      calls: list(object({
        transition: text(150), step: token, tool: token,
        dispatch: pick("write", "probe", "blocked", "unavailable"),
      }, { outcome: token, operation, compensates: operation, reconciles: operation }), limits.transitions),
    }), 1),
  }),
} satisfies Schema & { $schema: string; title: string };
