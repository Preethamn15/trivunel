import { CONTRACT_LIMITS } from "./contract-schema.ts";
import type { ContractPredicate, ContractStep, ContractTool, ContractV1 } from "./contract-schema.ts";
import { pointer } from "./contract-diagnostics.ts";
import type { ContractDiagnostic } from "./contract-diagnostics.ts";

type Report = (code: string, path: string, message: string) => void;
type WriteSite = { id: string; step: ContractStep };
type Links = Map<string, string[]>;

function observations(tool: ContractTool): Set<string> {
  if (tool.kind === "write") return new Set(tool.outcomes.map(({ observe }) => observe));
  if (tool.certainty === "unknown") return new Set(["UNKNOWN"]);
  return new Set(tool.fault === undefined ? ["APPLIED", "NOT_APPLIED"] : ["APPLIED", "NOT_APPLIED", "UNKNOWN"]);
}

function reachable(start: string, links: Links, omit?: string): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (seen.has(id) || id === omit) continue;
    seen.add(id);
    queue.push(...(links.get(id) ?? []));
  }
  return seen;
}

function workflowGraph(contract: ContractV1, report: Report): Links | undefined {
  const links: Links = new Map();
  let usable = true;
  function invalid(code: string, path: string, message: string): void {
    usable = false;
    report(code, path, message);
  }

  if (!Object.hasOwn(contract.steps, contract.start)) invalid("invalid-reference", "/start", "Start must name a step");
  for (const [id, step] of Object.entries(contract.steps)) {
    if (Object.hasOwn(contract.terminals, id)) invalid("duplicate-node", pointer("/steps", id), "A step and terminal share this ID");
    const path = pointer("/steps", id);
    const destinations = Object.entries(step.on).map(([observe, target]) => ({ target, path: pointer(`${path}/on`, observe) }));
    if (step.retry) destinations.push({ target: step.retry.exhausted, path: `${path}/retry/exhausted` });
    for (const destination of destinations) {
      if (!Object.hasOwn(contract.steps, destination.target) && !Object.hasOwn(contract.terminals, destination.target)) {
        invalid("invalid-reference", destination.path, "Destination must name a step or terminal");
      }
    }
    links.set(id, destinations.map(({ target }) => target));
  }
  if (!usable) return;

  const active = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string): void {
    if (active.has(id)) {
      invalid("cycle", pointer("/steps", id), "Explicit destinations must be acyclic. Use bounded retry instead");
      return;
    }
    if (visited.has(id) || !links.has(id)) return;
    active.add(id);
    for (const target of links.get(id)!) visit(target);
    active.delete(id);
    visited.add(id);
  }
  for (const id of links.keys()) visit(id);
  if (!usable) return;

  const reached = reachable(contract.start, links);
  for (const id of links.keys()) {
    if (!reached.has(id)) invalid("unreachable-node", pointer("/steps", id), "Step has no structural path from start");
  }
  for (const id of Object.keys(contract.terminals)) {
    if (!reached.has(id)) invalid("unreachable-node", pointer("/terminals", id), "Terminal has no structural path from start");
  }
  return usable ? links : undefined;
}

function verifyOperationRefs(contract: ContractV1, links: Links, sites: Map<string, WriteSite[]>, report: Report): void {
  const owners = new Map<string, string>();
  const avoided = new Map<string, Set<string>>();
  function dominates(owner: string, id: string): boolean {
    if (!avoided.has(owner)) avoided.set(owner, reachable(contract.start, links, owner));
    return !avoided.get(owner)!.has(id);
  }

  for (const [operation, writes] of sites) {
    const owner = writes.find((candidate) => writes.every(({ id }) => dominates(candidate.id, id)));
    if (!owner) {
      for (const { id } of writes) report("operation-owner", `${pointer("/steps", id)}/operation`, "Operation must have one owner that dominates all reuse sites");
      continue;
    }
    owners.set(operation, owner.id);
    for (const { id, step } of writes) {
      const path = pointer("/steps", id);
      if (step.tool !== owner.step.tool) report("operation-tool", `${path}/tool`, "An operation must always use its owner's tool");
      if ((step.retry?.key ?? "same") !== (owner.step.retry?.key ?? "same")) {
        report("retry-key", `${path}/${step.retry ? "retry/key" : "operation"}`, "An operation must use the same key mode at every write site");
      }
      if (step.compensates !== owner.step.compensates) {
        report("compensation-target", `${path}/compensates`, "Reusing a compensator requires the same compensation target");
      }
    }
  }

  for (const [id, step] of Object.entries(contract.steps)) {
    for (const field of ["compensates", "reconciles"] as const) {
      const operation = step[field];
      if (!operation) continue;
      const path = `${pointer("/steps", id)}/${field}`;
      const owner = owners.get(operation);
      if (!owner) report("invalid-reference", path, "Reference must name an operation with a valid owner");
      else if (owner === id || operation === step.operation || !dominates(owner, id)) {
        report("operation-dominance", path, "Referenced operation must precede this step on every path and be distinct");
      }
    }
  }
}

export function checkSemantics(contract: ContractV1): ContractDiagnostic[] {
  const found: ContractDiagnostic[] = [];
  const report: Report = (code, path, message) => found.push({ code, path, message });
  const usedFacts = new Set<string>();
  const usedTools = new Set<string>();
  const usedFaults = new Set<string>();
  const allObservations = new Set(["NONE"]);
  const sites = new Map<string, WriteSite[]>();
  let assumptionWorlds = 1;

  function readFact(name: string, path: string) {
    if (!Object.hasOwn(contract.facts, name)) {
      report("invalid-reference", path, "Reference must name a declared fact");
      return;
    }
    usedFacts.add(name);
    return contract.facts[name];
  }

  function predicates(list: readonly ContractPredicate[], path: string, allowObservation: boolean): void {
    for (const [index, [comparison, name, value]] of list.entries()) {
      const item = pointer(path, index);
      if (name === "$observation") {
        if (!allowObservation) report("hidden-reference", `${item}/1`, "Tool preconditions can inspect only external facts");
        else if (typeof value !== "string" || !allObservations.has(value)) {
          report("invalid-observation", `${item}/2`, "Observation comparison must name a declared observation or NONE");
        }
        continue;
      }
      const fact = readFact(name, `${item}/1`);
      if (!fact) continue;
      if (comparison !== "eq" && fact.type !== "counter") report("fact-type", `${item}/1`, "Ordered comparisons require a counter fact");
      else if (typeof value !== (fact.type === "bool" ? "boolean" : "number")) {
        report("fact-type", `${item}/2`, "Comparison literal must match the fact type");
      }
    }
  }

  function useFault(name: string | undefined, path: string): void {
    if (name === undefined) return;
    if (!Object.hasOwn(contract.bounds.faults, name)) report("invalid-reference", path, "Reference must name a declared fault pool");
    else usedFaults.add(name);
  }

  for (const [name, fact] of Object.entries(contract.facts)) {
    if (fact.type !== "counter") continue;
    const path = pointer("/facts", name);
    if (fact.initial > fact.max) report("counter-domain", `${path}/initial`, "Initial value exceeds the counter maximum");
    if (fact.historical && fact.initial !== 0) report("historical-counter", `${path}/initial`, "Historical counters must start at zero");
  }

  for (const [name, tool] of Object.entries(contract.tools)) {
    const path = pointer("/tools", name);
    for (const observation of observations(tool)) allObservations.add(observation);
    if (tool.kind === "probe") {
      if (tool.certainty === "unknown" && tool.fault !== undefined) report("probe-fault", `${path}/fault`, "An unknown probe already admits UNKNOWN without a fault budget");
      else useFault(tool.fault, `${path}/fault`);
      continue;
    }
    if (tool.deduplication === "unknown") {
      assumptionWorlds *= 2;
      if (assumptionWorlds > CONTRACT_LIMITS.assumptionWorlds) {
        report("assumption-limit", `${path}/deduplication`, `Contract exceeds ${CONTRACT_LIMITS.assumptionWorlds} provider alternatives`);
      }
    }
    predicates(tool.requires, `${path}/requires`, false);
    const writes = new Set<string>();
    for (const [index, [operation, name, value]] of tool.effects.entries()) {
      const item = `${path}/effects/${index}`;
      const fact = readFact(name, `${item}/1`);
      if (writes.has(name)) report("duplicate-effect", `${item}/1`, "An atomic effect list may write a fact only once");
      writes.add(name);
      if (!fact) continue;
      if (operation === "set" && fact.type !== "bool") report("fact-type", `${item}/1`, "Set effects require a Boolean fact");
      if (operation === "add" && fact.type !== "counter") report("fact-type", `${item}/1`, "Add effects require a counter fact");
      if (operation === "add" && fact.type === "counter" && fact.historical && value <= 0) {
        report("historical-counter", `${item}/2`, "Historical counters accept only positive additions");
      }
    }

    const outcomes = new Set<string>();
    for (const [index, outcome] of tool.outcomes.entries()) {
      const item = `${path}/outcomes/${index}`;
      if (outcomes.has(outcome.id)) report("duplicate-outcome", `${item}/id`, "Outcome IDs must be unique within a tool");
      outcomes.add(outcome.id);
      useFault(outcome.fault, `${item}/fault`);
    }
    if (tool.outcomes.every(({ fault }) => fault !== undefined)) {
      report("no-fault-free-outcome", `${path}/outcomes`, "A write requires at least one outcome without a fault cost");
    }
  }

  const invariantIds = new Set<string>();
  for (const [index, invariant] of contract.invariants.entries()) {
    const path = `/invariants/${index}`;
    if (invariantIds.has(invariant.id)) report("duplicate-invariant", `${path}/id`, "Invariant IDs must be unique");
    invariantIds.add(invariant.id);
    if (invariant.at !== undefined && !Object.hasOwn(contract.terminals, invariant.at)) {
      report("invalid-reference", `${path}/at`, "Invariant scope must name a terminal");
    }
    predicates(invariant.require, `${path}/require`, true);
  }

  for (const [id, step] of Object.entries(contract.steps)) {
    const path = pointer("/steps", id);
    if (!Object.hasOwn(contract.tools, step.tool)) {
      report("invalid-reference", `${path}/tool`, "Reference must name a declared tool");
      continue;
    }
    const tool = contract.tools[step.tool];
    usedTools.add(step.tool);
    if (tool.kind === "write") {
      if (step.reconciles) report("step-kind", `${path}/reconciles`, "Only a probe may reconcile an operation");
      if (!step.operation) report("missing-operation", `${path}/operation`, "A write requires a logical operation ID");
      else {
        const writes = sites.get(step.operation) ?? [];
        writes.push({ id, step });
        sites.set(step.operation, writes);
      }
    } else {
      if (!step.reconciles) report("missing-reconciliation", `${path}/reconciles`, "A probe requires an operation to reconcile");
      for (const field of ["operation", "retry", "compensates"] as const) {
        if (step[field] !== undefined) report("step-kind", `${path}/${field}`, "Field is only valid on a write step");
      }
    }

    const expected = observations(tool);
    const routed = new Set(Object.keys(step.on));
    for (const observe of routed) {
      if (!expected.has(observe)) report("unexpected-route", pointer(`${path}/on`, observe), "Tool cannot emit this observation");
    }
    for (const [index, observe] of (step.retry?.on ?? []).entries()) {
      const retryPath = `${path}/retry/on/${index}`;
      if (routed.has(observe)) report("overlapping-route", retryPath, "Observation already routes through on");
      if (!expected.has(observe)) report("unexpected-route", retryPath, "Tool cannot emit this observation");
      routed.add(observe);
    }
    for (const observe of expected) {
      if (!routed.has(observe)) report("missing-route", pointer(`${path}/on`, observe), "No destination for an observation the tool can emit");
    }
  }

  for (const [path, names, used] of [
    ["/facts", Object.keys(contract.facts), usedFacts],
    ["/tools", Object.keys(contract.tools), usedTools],
    ["/bounds/faults", Object.keys(contract.bounds.faults), usedFaults],
  ] as const) {
    for (const name of names) {
      if (!used.has(name)) report("unused-declaration", pointer(path, name), "Declaration is never referenced");
    }
  }

  const links = workflowGraph(contract, report);
  if (links) verifyOperationRefs(contract, links, sites, report);
  return found;
}
