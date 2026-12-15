import { decodeBoundedJson, DECLARATIVE_WITNESS_LIMIT } from "./contract-json.ts";
import { checkStructure } from "./contract-structure.ts";
import type { analyzeContract } from "./declarative.ts";
import { isRecord } from "./model-input.ts";
import { REPORT_EXCLUSIONS, REPORT_LIMIT, REPORT_SCHEMA_V1, REPORT_VERSION } from "./report-schema.ts";
import type { PortableReport } from "./report.ts";

type Analysis = ReturnType<typeof analyzeContract>;
export class ReportError extends Error {}

export function reviewOutcomes(completion: Analysis["completion"]) {
  return completion.flatMap(({ assumptionWorld, terminals }) => terminals
    .filter(({ classification }) => classification === "review")
    .map(({ terminal, safeStates, unsafeStates, reachableWithoutViolation }) =>
      ({ assumptionWorld, terminal, safeStates, unsafeStates, reachableWithoutViolation })));
}

type GateReason = Exclude<Analysis["safety"]["status"], "pass-within-bounds"> | "completion-required" | "passed";

export function gateReason(verdict: Analysis["safety"]["status"], requiresCompletion: boolean, reachable: boolean): GateReason {
  if (verdict !== "pass-within-bounds") return verdict;
  return requiresCompletion && !reachable ? "completion-required" : "passed";
}

export function encodeJson(value: unknown, limit: number, label: string): string {
  const json = `${JSON.stringify(value)}\n`;
  if (new TextEncoder().encode(json).byteLength > limit) throw new ReportError(`${label} exceeds ${limit / 1024} KiB`);
  return json;
}

function checkAssumptionWorlds(report: PortableReport): boolean {
  const unknownWrites = Object.entries(report.declaredGuarantees)
    .filter(([, guarantee]) => guarantee.kind === "write" && guarantee.deduplication === "unknown")
    .map(([tool]) => tool);
  const alternatives = new Set<string>();
  for (const { guarantees } of report.assumptionWorlds) {
    if (Object.keys(guarantees).length !== unknownWrites.length ||
        unknownWrites.some((tool) => !Object.hasOwn(guarantees, tool))) {
      throw new ReportError("Report assumption worlds disagree with declared guarantees");
    }
    alternatives.add(JSON.stringify(unknownWrites.map((tool) => guarantees[tool])));
  }
  if (alternatives.size !== 2 ** unknownWrites.length || alternatives.size !== report.assumptionWorlds.length) {
    throw new ReportError("Report omits or repeats a declared assumption alternative");
  }
  return unknownWrites.length > 0;
}

function checkReportConsistency(report: PortableReport): boolean {
  const modeledAlternative = checkAssumptionWorlds(report);
  const worldIds = new Set(report.assumptionWorlds.map(({ id }) => id));
  const { coverage, runtimeDiagnostics, bounds: { effective, declared } } = report;
  const complete = !coverage.stateLimitReached && coverage.horizonFrontier === 0 && runtimeDiagnostics.length === 0;
  if (worldIds.size !== report.assumptionWorlds.length || coverage.complete !== complete ||
      effective.maxStates > declared.maxStates || effective.maxTransitions > declared.maxTransitions ||
      coverage.statesExplored > effective.maxStates || coverage.horizonFrontier > coverage.statesExplored ||
      (!coverage.stateLimitReached && coverage.statesExplored < worldIds.size) ||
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
  if (report.verdict !== verdict || (conditional.length !== report.conditionalFindings.length ||
        conditional.some((rule, index) => rule !== report.conditionalFindings[index])) ||
      report.counterexamples.length !== (report.findings.length ? 1 : 0) ||
      runtimeDiagnostics.some(({ affectedWorlds }) => affectedWorlds.some((id) => !worldIds.has(id)))) {
    throw new ReportError("Report finding, verdict or diagnostic summary disagrees with coverage");
  }
  if (new Set(report.excludedBehaviors).size !== REPORT_EXCLUSIONS.length) {
    throw new ReportError("Report coverage exclusions must name each v1 exclusion exactly once");
  }
  checkCompletion(report, worldIds, violatingWorlds);
  return modeledAlternative;
}

function checkCompletion(report: PortableReport, worldIds: ReadonlySet<string>, violatingWorlds: ReadonlySet<string>): void {
  const { completion, coverage, gate } = report;
  const byWorld = new Set<string>();
  const classifications = new Map(completion.byWorld[0].terminals.map(({ terminal, classification }) => [terminal, classification]));
  let terminalStates = 0;
  for (const { assumptionWorld, terminals } of completion.byWorld) {
    if (!worldIds.has(assumptionWorld) || byWorld.has(assumptionWorld) || terminals.length !== classifications.size) {
      throw new ReportError("Report completion does not match assumption worlds");
    }
    byWorld.add(assumptionWorld);
    const terminalIds = new Set<string>();
    for (const row of terminals) {
      const expected = row.safeStates ? "reachable" : coverage.complete ? "not-reached-within-bounds" : "undetermined";
      const valid = row.safeStates > 0 && (row.classification === "success" || row.classification === "compensated");
      if (terminalIds.has(row.terminal) || classifications.get(row.terminal) !== row.classification ||
          (row.unsafeStates > 0 && !violatingWorlds.has(assumptionWorld)) ||
          row.reachableWithoutViolation !== expected || row.validCompletion !== valid) {
        throw new ReportError("Report terminal states disagree with completion reachability");
      }
      terminalIds.add(row.terminal);
      terminalStates += row.safeStates + row.unsafeStates;
    }
  }
  const reachable = completion.byWorld.every(({ terminals }) => terminals.some(({ validCompletion }) => validCompletion));
  const reason = gateReason(report.verdict, gate.requireCompletion, reachable);
  const review = reviewOutcomes(completion.byWorld);
  if (byWorld.size !== worldIds.size || terminalStates > coverage.statesExplored ||
      completion.reachableInEveryWorld !== reachable || gate.reason !== reason ||
      gate.status !== (reason === "passed" ? "passed" : "blocked") ||
      review.length !== report.reviewOutcomes.length || review.some((row, index) => {
        const actual = report.reviewOutcomes[index];
        return row.assumptionWorld !== actual.assumptionWorld || row.terminal !== actual.terminal ||
          row.safeStates !== actual.safeStates || row.unsafeStates !== actual.unsafeStates ||
          row.reachableWithoutViolation !== actual.reachableWithoutViolation;
      })) {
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
  const modeledAlternative = checkReportConsistency(report);
  for (const counterexample of report.counterexamples) {
    const { witness, assumptionWorld, calls } = counterexample;
    if (witness.contractHash !== report.contract.canonicalHash || witness.semanticsVersion !== report.versions.interpreter ||
        witness.proof.checkerVersion !== report.versions.analyzer || assumptionWorld !== witness.proof.trace.initial.assumptionWorld ||
        witness.proof.basis !== (modeledAlternative ? "modeled-alternative" : "declared-contract") ||
        !report.assumptionWorlds.some(({ id }) => id === assumptionWorld) ||
        calls.length !== witness.proof.trace.steps.length ||
        calls.some(({ transition }, index) => transition !== witness.proof.trace.steps[index].transition) ||
        calls.length > report.bounds.effective.maxTransitions || calls.length >= report.bounds.effective.maxStates ||
        !report.findings.some(({ rule, worlds, shortestTransitions }) =>
          rule === witness.proof.invariant && worlds.includes(assumptionWorld) && calls.length === shortestTransitions)) {
      throw new ReportError("Report and counterexample disagree");
    }
    const { initial, steps } = witness.proof.trace;
    let previous = initial;
    for (const [index, { state, transition }] of steps.entries()) {
      const call = calls[index];
      const position = previous.controller.position;
      const tool = Object.hasOwn(report.declaredGuarantees, call.tool) ? report.declaredGuarantees[call.tool] : undefined;
      if (state.assumptionWorld !== assumptionWorld || (previous.hasViolation && !state.hasViolation) ||
          position.kind !== "step" || position.id !== call.step || !transition.startsWith(`${call.step}/`) ||
          !tool || (call.dispatch !== "unavailable" && tool.kind !== (call.dispatch === "probe" ? "probe" : "write"))) {
        throw new ReportError("Report counterexample snapshots or call annotations disagree");
      }
      previous = state;
    }
    if (!previous.hasViolation) throw new ReportError("Report counterexample must end in a violated state");
    encodeJson(witness, DECLARATIVE_WITNESS_LIMIT, "Witness");
  }
  return report;
}
