import { isDeepStrictEqual } from "node:util";
import { decodeBoundedJson } from "./contract-json.ts";
import { checkStructure } from "./contract-structure.ts";
import type { ContractV1 } from "./contract-schema.ts";
import { analyzeContract, DECLARATIVE_WITNESS_LIMIT, replayContract } from "./declarative.ts";
import type { SearchBounds } from "./explorer.ts";
import { isRecord } from "./model-input.ts";
import { REPORT_EXCLUSIONS, REPORT_LIMIT, REPORT_SCHEMA_V1, REPORT_VERSION } from "./report-schema.ts";
import { CHECKER_VERSION } from "./witness.ts";

type Analysis = ReturnType<typeof analyzeContract>;
type Witness = NonNullable<Analysis["safety"]["counterexample"]>;
type Recommendation = { action: string; requiredAssumptions: readonly string[] };
export class ReportError extends Error {}

function explainFinding(contract: ContractV1, rule: string, witness: Witness | null) {
  const recommendations: Recommendation[] = [];
  if (rule.startsWith("precondition/")) {
    recommendations.push({
      action: "Check that the required external facts hold before dispatching this step.",
      requiredAssumptions: ["The precondition describes a real prerequisite for dispatch."],
    });
    return { explanation: "The workflow reached a tool step whose declared precondition was false.", recommendations };
  }
  const definition = contract.invariants.find(({ id }) => rule === `invariant/${id}`);
  if (!definition) throw new Error("Analysis returned an unknown invariant");
  const terminal = definition.at ? contract.terminals[definition.at] : undefined;
  if (terminal === "compensated" && definition.require.some(([, fact]) => fact !== "$observation")) {
    recommendations.push({
      action: "Confirm the required external facts before claiming compensation is complete. Keep unresolved effects open for review.",
      requiredAssumptions: [
        "The terminal invariant identifies the external facts that must hold after compensation.",
        "The controller can obtain trustworthy evidence about those facts.",
      ],
    });
  } else if ((terminal === "success" || terminal === "compensated") &&
      definition.require.some(([, fact]) => fact === "$observation")) {
    recommendations.push({
      action: "Require the modeled evidence before claiming completion. Route ambiguous outcomes to review while evidence is unavailable.",
      requiredAssumptions: ["The terminal invariant identifies evidence that the controller can obtain and trust."],
    });
  }
  if (witness?.proof.invariant === rule) {
    const { initial, steps } = witness.proof.trace;
    const last = steps.at(-1);
    const before = steps.at(-2)?.state ?? initial;
    if (last && before.controller.position.kind === "step") {
      const prior = contract.steps[before.controller.position.id];
      const tool = contract.tools[prior.tool];
      const repeated = prior.operation !== undefined && before.world.appliedOperations.includes(prior.operation);
      const crossedHistoryLimit = definition.require.some(([comparison, fact, maximum]) =>
        comparison === "lte" && typeof maximum === "number" &&
        Object.hasOwn(before.world.history, fact) && before.world.history[fact] <= maximum &&
        last.state.world.history[fact] > maximum);
      if (tool.kind === "write" && repeated && crossedHistoryLimit) {
        recommendations.push({
          action: `Use one stable request key for retries through ${prior.tool} if provider deduplication is established. Otherwise reconcile the earlier write or route uncertainty to review.`,
          requiredAssumptions: [
            "Deduplication covers the same operation, payload and key for the full retry window.",
            "Retry after reconciliation requires authoritative evidence of non-application and no late commit.",
          ],
        });
      }
    }
  }
  const explanation = definition.at
    ? `A reached state at terminal ${definition.at} failed the declared invariant.`
    : "A reached state failed the declared invariant.";
  return { explanation, recommendations };
}

function describeWitness(contract: ContractV1, witness: Witness) {
  const { initial, steps } = witness.proof.trace;
  const calls = steps.map(({ transition }, index) => {
    const { position } = (steps[index - 1]?.state ?? initial).controller;
    if (position.kind !== "step") throw new Error("Witness transitioned from a non-step position");
    const { tool, operation, compensates, reconciles } = contract.steps[position.id];
    const [, marker, outcome] = transition.split("/");
    const dispatch = marker === "outcome" ? "write"
      : marker === "probe" ? "probe" : marker === "precondition" ? "blocked" : "unavailable";
    return {
      transition, step: position.id, tool, dispatch,
      ...(outcome === undefined ? {} : { outcome }),
      ...(operation === undefined ? {} : { operation }),
      ...(compensates === undefined ? {} : { compensates }),
      ...(reconciles === undefined ? {} : { reconciles }),
    };
  });
  return { witness, assumptionWorld: initial.assumptionWorld, calls };
}

function reviewOutcomes(completion: Analysis["completion"]) {
  return completion.flatMap(({ assumptionWorld, terminals }) => terminals
    .filter(({ classification }) => classification === "review")
    .map(({ terminal, safeStates, unsafeStates, reachableWithoutViolation }) =>
      ({ assumptionWorld, terminal, safeStates, unsafeStates, reachableWithoutViolation })));
}

export function makeReport(contract: ContractV1, limits: SearchBounds, requireCompletion: boolean) {
  const analysis = analyzeContract(contract, limits);
  const { safety, coverage: { runtimeDiagnostics, ...coverage }, completion } = analysis;
  const { maxStates, maxTransitions, faults } = analysis.bounds;
  const reachableInEveryWorld = completion.every(({ terminals }) => terminals.some(({ validCompletion }) => validCompletion));
  const reason = gateReason(safety.status, requireCompletion, reachableInEveryWorld);
  const declaredGuarantees = Object.fromEntries(Object.keys(contract.tools).sort().map((id) => {
    const tool = contract.tools[id];
    return [id, tool.kind === "write" ? { kind: tool.kind, deduplication: tool.deduplication }
      : { kind: tool.kind, certainty: tool.certainty }];
  }));
  return {
    reportVersion: REPORT_VERSION,
    versions: { analyzer: CHECKER_VERSION, interpreter: analysis.semanticsVersion },
    contract: { id: analysis.contractId, schemaVersion: contract.schemaVersion, canonicalHash: analysis.contractHash },
    verdict: safety.status,
    gate: { status: reason === "passed" ? "passed" : "blocked", reason, requireCompletion },
    coverage,
    bounds: {
      declared: { maxTransitions: contract.bounds.maxTransitions, maxStates: contract.bounds.maxStates },
      effective: { maxTransitions, maxStates }, faults,
    },
    assumptionWorlds: analysis.assumptions,
    declaredGuarantees,
    excludedBehaviors: REPORT_EXCLUSIONS,
    findings: safety.findings.map((finding) => ({ ...finding, ...explainFinding(contract, finding.rule, safety.counterexample) })),
    conditionalFindings: safety.findings.filter(({ classification }) => classification === "conditional-risk").map(({ rule }) => rule),
    completion: { reachableInEveryWorld, byWorld: completion },
    reviewOutcomes: reviewOutcomes(completion),
    runtimeDiagnostics,
    counterexamples: safety.counterexample ? [describeWitness(contract, safety.counterexample)] : [],
  };
}

export type PortableReport = ReturnType<typeof makeReport>;

type GateReason = Exclude<Analysis["safety"]["status"], "pass-within-bounds"> | "completion-required" | "passed";

function gateReason(verdict: Analysis["safety"]["status"], requiresCompletion: boolean, reachable: boolean): GateReason {
  if (verdict !== "pass-within-bounds") return verdict;
  return requiresCompletion && !reachable ? "completion-required" : "passed";
}

export function encodeJson(value: unknown, limit: number, label: string): string {
  const json = `${JSON.stringify(value)}\n`;
  if (Buffer.byteLength(json) > limit) throw new ReportError(`${label} exceeds ${limit / 1024} KiB`);
  return json;
}

function checkReportConsistency(report: PortableReport): void {
  const worldIds = new Set(report.assumptionWorlds.map(({ id }) => id));
  const { coverage, runtimeDiagnostics, bounds: { effective, declared } } = report;
  const complete = !coverage.stateLimitReached && coverage.horizonFrontier === 0 && runtimeDiagnostics.length === 0;
  if (worldIds.size !== report.assumptionWorlds.length || coverage.complete !== complete ||
      effective.maxStates > declared.maxStates || effective.maxTransitions > declared.maxTransitions ||
      coverage.statesExplored > effective.maxStates || coverage.horizonFrontier > coverage.statesExplored ||
      (coverage.stateLimitReached && coverage.statesExplored !== effective.maxStates)) {
    throw new ReportError("Report coverage, assumption worlds or bounds disagree");
  }
  const violatingWorlds = new Set<string>();
  const rules = new Set<string>();
  for (const finding of report.findings) {
    const affected = new Set(finding.worlds);
    if (rules.has(finding.rule) || affected.size !== finding.worlds.length ||
        finding.worlds.some((world) => !worldIds.has(world)) ||
        finding.shortestTransitions > effective.maxTransitions ||
        finding.shortestTransitions >= coverage.statesExplored ||
        finding.classification !== (affected.size === worldIds.size ? "violation" : "conditional-risk")) {
      throw new ReportError("Report finding disagrees with the explored worlds or bounds");
    }
    rules.add(finding.rule);
    for (const world of affected) violatingWorlds.add(world);
  }
  const conditional = report.findings.filter(({ classification }) => classification === "conditional-risk").map(({ rule }) => rule);
  const verdict = violatingWorlds.size === worldIds.size ? "violation"
    : violatingWorlds.size > 0 ? "conditional-risk" : complete ? "pass-within-bounds" : "incomplete";
  if (report.verdict !== verdict || !isDeepStrictEqual(conditional, report.conditionalFindings) ||
      report.counterexamples.length !== (report.findings.length ? 1 : 0) ||
      runtimeDiagnostics.some(({ affectedWorlds }) => affectedWorlds.some((id) => !worldIds.has(id)))) {
    throw new ReportError("Report finding, verdict or diagnostic summary disagrees with coverage");
  }
  checkCompletion(report, worldIds);
}

function checkCompletion(report: PortableReport, worldIds: ReadonlySet<string>): void {
  const { completion, coverage, gate } = report;
  const byWorld = new Set<string>();
  let terminalStates = 0;
  for (const { assumptionWorld, terminals } of completion.byWorld) {
    if (!worldIds.has(assumptionWorld) || byWorld.has(assumptionWorld)) {
      throw new ReportError("Report completion does not match assumption worlds");
    }
    byWorld.add(assumptionWorld);
    const terminalIds = new Set<string>();
    for (const row of terminals) {
      const expected = row.safeStates ? "reachable" : coverage.complete ? "not-reached-within-bounds" : "undetermined";
      const valid = row.safeStates > 0 && (row.classification === "success" || row.classification === "compensated");
      if (terminalIds.has(row.terminal) || row.reachableWithoutViolation !== expected || row.validCompletion !== valid) {
        throw new ReportError("Report terminal states disagree with completion reachability");
      }
      terminalIds.add(row.terminal);
      terminalStates += row.safeStates + row.unsafeStates;
    }
  }
  const reachable = completion.byWorld.every(({ terminals }) => terminals.some(({ validCompletion }) => validCompletion));
  const reason = gateReason(report.verdict, gate.requireCompletion, reachable);
  if (byWorld.size !== worldIds.size || terminalStates > coverage.statesExplored ||
      completion.reachableInEveryWorld !== reachable || gate.reason !== reason ||
      gate.status !== (reason === "passed" ? "passed" : "blocked") ||
      !isDeepStrictEqual(reviewOutcomes(completion.byWorld), report.reviewOutcomes)) {
    throw new ReportError("Report completion, review outcomes or gate disagree");
  }
}

export function readReport(bytes: Uint8Array): PortableReport {
  const decoded = decodeBoundedJson(bytes, "Report", REPORT_LIMIT);
  if ("diagnostic" in decoded) throw new ReportError(`Invalid report JSON: ${decoded.diagnostic.message}`);
  const { value } = decoded;
  if (!isRecord(value) || !Object.hasOwn(value, "reportVersion")) throw new ReportError("Report version is required");
  if (value.reportVersion !== REPORT_VERSION) throw new ReportError("Unsupported report version");
  const [error] = checkStructure(REPORT_SCHEMA_V1, value);
  if (error) throw new ReportError(`Invalid report at ${error.path || "/"}: ${error.message}`);
  // The closed schema above checks every field before consumers can use it.
  const report = value as PortableReport;
  checkReportConsistency(report);
  for (const counterexample of report.counterexamples) {
    const { witness, assumptionWorld, calls } = counterexample;
    if (witness.contractHash !== report.contract.canonicalHash || witness.semanticsVersion !== report.versions.interpreter ||
        witness.proof.checkerVersion !== report.versions.analyzer || assumptionWorld !== witness.proof.trace.initial.assumptionWorld ||
        !report.assumptionWorlds.some(({ id }) => id === assumptionWorld) ||
        calls.length !== witness.proof.trace.steps.length ||
        calls.some(({ transition }, index) => transition !== witness.proof.trace.steps[index].transition) ||
        calls.length > report.bounds.effective.maxTransitions || calls.length >= report.bounds.effective.maxStates ||
        !report.findings.some(({ rule, worlds, shortestTransitions }) =>
          rule === witness.proof.invariant && worlds.includes(assumptionWorld) && calls.length === shortestTransitions)) {
      throw new ReportError("Report and counterexample disagree");
    }
    encodeJson(witness, DECLARATIVE_WITNESS_LIMIT, "Witness");
  }
  return report;
}

export function replayFromReport(contract: ContractV1, report: PortableReport) {
  const entry = report.counterexamples[0];
  if (!entry) throw new ReportError("Report contains no replayable counterexample");
  const bytes = Buffer.from(encodeJson(entry.witness, DECLARATIVE_WITNESS_LIMIT, "Witness"));
  const result = replayContract(contract, bytes);
  if (report.contract.id !== contract.id || !isDeepStrictEqual(describeWitness(contract, result.witness), entry)) {
    throw new ReportError("Report annotations do not match the replayed counterexample");
  }
  return result;
}
