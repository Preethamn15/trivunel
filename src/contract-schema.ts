export const CONTRACT_LIMITS = {
  bytes: 256 * 1024,
  depth: 16,
  facts: 32,
  tools: 24,
  steps: 64,
  terminals: 64,
  invariants: 64,
  outcomes: 8,
  predicates: 32,
  effects: 32,
  faultPools: 32,
  assumptionWorlds: 16,
  attempts: 8,
  faults: 32,
  transitions: 32,
  states: 10_000,
  magnitude: 1_000_000,
} as const;

type Scalar = string | number | boolean;
type Properties = Readonly<Record<string, Schema>>;
export type Schema = {
  readonly type?: "string" | "integer" | "boolean" | "array" | "object";
  readonly const?: Scalar;
  readonly enum?: readonly Scalar[];
  readonly not?: { readonly enum: readonly Scalar[] };
  readonly pattern?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly anyOf?: readonly Schema[];
  readonly items?: Schema | false;
  readonly prefixItems?: readonly Schema[];
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly uniqueItems?: boolean;
  readonly properties?: Properties;
  readonly propertyNames?: Schema;
  readonly required?: readonly string[];
  readonly additionalProperties?: false | Schema;
  readonly minProperties?: number;
  readonly maxProperties?: number;
};

const literal = <const T extends Scalar>(value: T) => ({ const: value } as const);
const choices = <const T extends readonly Scalar[]>(...values: T) => ({ enum: values } as const);
const union = <const T extends readonly Schema[]>(...variants: T) => ({ anyOf: variants } as const);
const integer = (minimum: number, maximum: number) => ({ type: "integer", minimum, maximum } as const);
const bool = { type: "boolean" } as const;

function object<const R extends Properties, const O extends Properties = Record<never, never>>(required: R, optional?: O) {
  return {
    type: "object",
    properties: { ...required, ...optional } as R & O,
    required: Object.keys(required) as (keyof R & string)[],
    additionalProperties: false,
  } as const;
}

function list<const T extends Schema>(items: T, maxItems: number, minItems = 0) {
  return { type: "array", items, minItems, maxItems } as const;
}

function tuple<const T extends readonly Schema[]>(...prefixItems: T) {
  return { type: "array", prefixItems, items: false, minItems: prefixItems.length, maxItems: prefixItems.length } as const;
}

function map<const T extends Schema>(additionalProperties: T, maxProperties: number, minProperties = 0) {
  return { type: "object", propertyNames: identifier, additionalProperties, minProperties, maxProperties } as const;
}

const reserved = { enum: ["__proto__", "constructor", "prototype"] } as const;
const identifier = { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$", not: reserved } as const;
const operation = { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_:-]{0,95}$", not: reserved } as const;
const observation = { ...identifier, not: { enum: [...reserved.enum, "NONE"] } } as const;
const number = integer(-CONTRACT_LIMITS.magnitude, CONTRACT_LIMITS.magnitude);
const natural = integer(0, CONTRACT_LIMITS.magnitude);
const fact = union(
  object({ type: literal("bool"), initial: bool }),
  object({ type: literal("counter"), initial: natural, max: natural }, { historical: bool }),
);
const predicate = union(
  tuple(literal("eq"), union(identifier, literal("$observation")), union(bool, number, identifier)),
  tuple(literal("gte"), identifier, number),
  tuple(literal("lte"), identifier, number),
);
const effect = union(tuple(literal("set"), identifier, bool), tuple(literal("add"), identifier, number));
const outcome = object({ id: identifier, observe: observation, apply: bool }, { fault: identifier });
const tool = union(
  object({
    kind: literal("write"),
    requires: list(predicate, CONTRACT_LIMITS.predicates),
    effects: list(effect, CONTRACT_LIMITS.effects, 1),
    deduplication: choices("guaranteed", "absent", "unknown"),
    outcomes: list(outcome, CONTRACT_LIMITS.outcomes, 1),
  }),
  object({ kind: literal("probe"), certainty: choices("authoritative", "unknown") }, { fault: identifier }),
);
const invariant = object({ id: identifier, require: list(predicate, CONTRACT_LIMITS.predicates, 1) }, { at: identifier });
const retry = object({
  on: { ...list(observation, CONTRACT_LIMITS.outcomes, 1), uniqueItems: true },
  maxAttempts: integer(1, CONTRACT_LIMITS.attempts),
  key: choices("same", "fresh"),
  exhausted: identifier,
});
const step = object({ tool: identifier, on: map(identifier, CONTRACT_LIMITS.outcomes) }, {
  operation,
  retry,
  compensates: operation,
  reconciles: operation,
});

export const CONTRACT_SCHEMA_V1 = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "AgentPreflight contract v1",
  ...object({
    schemaVersion: literal(1),
    id: identifier,
    facts: map(fact, CONTRACT_LIMITS.facts),
    tools: map(tool, CONTRACT_LIMITS.tools, 1),
    start: identifier,
    steps: map(step, CONTRACT_LIMITS.steps, 1),
    terminals: map(choices("success", "compensated", "review", "stopped"), CONTRACT_LIMITS.terminals, 1),
    invariants: list(invariant, CONTRACT_LIMITS.invariants, 1),
    bounds: object({
      maxTransitions: integer(0, CONTRACT_LIMITS.transitions),
      maxStates: integer(1, CONTRACT_LIMITS.states),
      faults: map(integer(0, CONTRACT_LIMITS.faults), CONTRACT_LIMITS.faultPools),
    }),
  }),
} as const satisfies Schema & { $schema: string; title: string };

type Infer<S> = S extends { readonly const: infer C } ? C
  : S extends { readonly enum: readonly (infer E)[] } ? E
  : S extends { readonly anyOf: readonly (infer A)[] } ? Infer<A>
  : S extends { readonly type: "string" } ? string
  : S extends { readonly type: "integer" } ? number
  : S extends { readonly type: "boolean" } ? boolean
  : S extends { readonly prefixItems: infer P extends readonly unknown[] } ? { readonly [K in keyof P]: Infer<P[K]> }
  : S extends { readonly type: "array"; readonly items: infer I } ? readonly Infer<I>[]
  : S extends { readonly properties: infer P; readonly required: readonly (infer R)[] }
    ? { readonly [K in keyof P as K extends R ? K : never]: Infer<P[K]> } &
      { readonly [K in keyof P as K extends R ? never : K]?: Infer<P[K]> }
  : S extends { readonly type: "object"; readonly additionalProperties: infer A } ? Readonly<Record<string, Infer<A>>>
  : never;

export type ContractV1 = Infer<typeof CONTRACT_SCHEMA_V1>;
export type ContractTool = ContractV1["tools"][string];
export type ContractStep = ContractV1["steps"][string];
export type ContractPredicate = Infer<typeof predicate>;
export type ContractEffect = Infer<typeof effect>;
