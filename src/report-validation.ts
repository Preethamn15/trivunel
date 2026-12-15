import { decodeBoundedJson, DECLARATIVE_WITNESS_LIMIT } from "./contract-json.ts";
import { checkStructure } from "./contract-structure.ts";
import type { analyzeContract } from "./declarative.ts";
import { isRecord } from "./model-input.ts";
import { REPORT_LIMIT, REPORT_SCHEMA_V1, REPORT_VERSION } from "./report-schema.ts";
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
  if (report.verdict !== verdict || (conditional.length !== report.conditionalFindings.length ||
        conditional.some((rule, index) => rule !== report.conditionalFindings[index])) ||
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
