import type { ContractV1 } from "./contract-schema.ts";

type Guarantee = "guaranteed" | "absent";
type ToolGuarantee = { kind: "write"; deduplication: Guarantee | "unknown" }
  | { kind: "probe"; certainty: "authoritative" | "unknown" };

export type AssumptionWorld = {
  id: string;
  guarantees: Readonly<Record<string, Guarantee>>;
};

export function declaredGuarantees(contract: ContractV1): Record<string, ToolGuarantee> {
  return Object.fromEntries(Object.keys(contract.tools).sort().map((id) => {
    const tool = contract.tools[id];
    return [id, tool.kind === "write" ? { kind: tool.kind, deduplication: tool.deduplication }
      : { kind: tool.kind, certainty: tool.certainty }];
  }));
}

export function unknownWriteTools(tools: Readonly<Record<string, ToolGuarantee>>): string[] {
  return Object.keys(tools).sort().filter((id) => {
    const tool = tools[id];
    return tool.kind === "write" && tool.deduplication === "unknown";
  });
}

// Callers validate the world limit before expanding the alternatives.
export function enumerateWorlds(unknownWrites: readonly string[]): AssumptionWorld[] {
  let alternatives: AssumptionWorld["guarantees"][] = [{}];
  for (const id of unknownWrites) {
    alternatives = alternatives.flatMap((guarantees) => [
      { ...guarantees, [id]: "guaranteed" }, { ...guarantees, [id]: "absent" },
    ]);
  }
  return alternatives.map((guarantees, index) => ({ id: `world-${index + 1}`, guarantees }));
}
