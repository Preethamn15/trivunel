import type { Analysis } from "./analysis.ts";
import { enumerateWorlds, unknownWriteTools } from "./assumptions.ts";
import { CONTRACT_LIMITS } from "./contract-schema.ts";
import { decodeBoundedJson, DECLARATIVE_WITNESS_LIMIT } from "./contract-json.ts";
import { checkStructure } from "./contract-structure.ts";
import { isRecord } from "./model-input.ts";
import { REPORT_EXCLUSIONS, REPORT_LIMIT, REPORT_SCHEMA_V1, REPORT_VERSION } from "./report-schema.ts";
import type { PortableReport } from "./report-assembly.ts";
import { decodeTransition } from "./witness-format.ts";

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
  const unknownWrites = unknownWriteTools(report.declaredGuarantees);
  const alternatives = new Set<string>();
  for (const { guarantees } of report.assumptionWorlds) {
    if (Object.keys(guarantees).length !== unknownWrites.length ||
        unknownWrites.some((tool) => !Object.hasOwn(guarantees, tool))) {
      throw new ReportError("Report assumption worlds disagree with declared guarantees");
    }
    alternatives.add(JSON.stringify(unknownWrites.map((tool) => guarantees[tool])));
  }
  const expectedCount = 2 ** unknownWrites.length;
  if (expectedCount > CONTRACT_LIMITS.assumptionWorlds ||
      alternatives.size !== expectedCount || alternatives.size !== report.assumptionWorlds.length) {
    throw new ReportError("Report omits or repeats a declared assumption alternative");
  }
  const expected = enumerateWorlds(unknownWrites);
  if (expected.some(({ id, guarantees }, index) => {
    const actual = report.assumptionWorlds[index];
    return actual.id !== id || unknownWrites.some((tool) => actual.guarantees[tool] !== guarantees[tool]);
  })) throw new ReportError("Report assumption worlds disagree with canonical provider alternatives");
  return unknownWrites.length > 0;
}

function checkReportConsistency(report: PortableReport) {
  const modeledAlternative = checkAssumptionWorlds(report);
  const worldIds = new Set(report.assumptionWorlds.map(({ id }) => id));
  const { coverage, runtimeDiagnostics, bounds: { effective, declared } } = report;
  const initialCount = Math.min(effective.maxStates, worldIds.size);
  const admittedWorlds = new Set(report.assumptionWorlds.slice(0, initialCount).map(({ id }) => id));
  const complete = !coverage.stateLimitReached && coverage.horizonFrontier === 0 && runtimeDiagnostics.length === 0;
  if (worldIds.size !== report.assumptionWorlds.length || coverage.complete !== complete ||
      effective.maxStates > declared.maxStates || effective.maxTransitions > declared.maxTransitions ||
      coverage.statesExplored > effective.maxStates || coverage.horizonFrontier > coverage.statesExplored ||
      coverage.statesExplored < initialCount ||
      (initialCount < worldIds.size && !coverage.stateLimitReached) ||
      (coverage.stateLimitReached && coverage.statesExplored !== effective.maxStates)) {
    throw new ReportError("Report coverage, assumption worlds or bounds disagree");
  }
  // Every v1 initial state is a live step. At depth zero only those states
  // can have been admitted, and none can be a terminal or runtime diagnostic.
  if (effective.maxTransitions === 0 && (coverage.statesExplored !== initialCount ||
      coverage.horizonFrontier !== initialCount || coverage.deduplicatedTransitions !== 0 ||
      coverage.stateLimitReached !== (initialCount < worldIds.size) || runtimeDiagnostics.length > 0)) {
    throw new ReportError("Report coverage disagrees with the zero-transition horizon");
  }
  const violatingWorlds = new Set<string>();
  const rules = new Set<string>();
  for (const finding of report.findings) {
    const affected = new Set(finding.worlds);
    if (rules.has(finding.rule) || affected.size !== finding.worlds.length ||
        finding.worlds.some((world) => !admittedWorlds.has(world)) ||
        finding.shortestTransitions > effective.maxTransitions ||
        finding.shortestTransitions + initialCount > coverage.statesExplored ||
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
      runtimeDiagnostics.some(({ affectedWorlds }) => affectedWorlds.some((id) => !admittedWorlds.has(id)))) {
    throw new ReportError("Report finding, verdict or diagnostic summary disagrees with coverage");
  }
  if (new Set(report.excludedBehaviors).size !== REPORT_EXCLUSIONS.length) {
    throw new ReportError("Report coverage exclusions must name each v1 exclusion exactly once");
  }
  checkCompletion(report, worldIds, admittedWorlds, violatingWorlds);
  return { modeledAlternative, admittedWorlds };
}

function checkCompletion(report: PortableReport, worldIds: ReadonlySet<string>, admittedWorlds: ReadonlySet<string>,
  violatingWorlds: ReadonlySet<string>): void {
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
          (row.safeStates + row.unsafeStates > 0 && !admittedWorlds.has(assumptionWorld)) ||
          row.reachableWithoutViolation !== expected || row.validCompletion !== valid) {
        throw new ReportError("Report terminal states disagree with completion reachability");
      }
      terminalIds.add(row.terminal);
      terminalStates += row.safeStates + row.unsafeStates;
    }
    // Exhausting a world without a failure requires reaching a declared terminal.
    if (coverage.complete && !violatingWorlds.has(assumptionWorld) &&
        !terminals.some(({ safeStates }) => safeStates > 0)) {
      throw new ReportError("Report terminal states disagree with complete coverage");
    }
  }
  const reachable = completion.byWorld.every(({ terminals }) => terminals.some(({ validCompletion }) => validCompletion));
  const reason = gateReason(report.verdict, gate.requireCompletion, reachable);
  const review = reviewOutcomes(completion.byWorld);
  // A nonzero horizon's frontier and the declared terminals are separate from
  // each other and from the initial states. At zero the frontier is the starts.
  const frontier = report.bounds.effective.maxTransitions > 0 ? coverage.horizonFrontier : 0;
  if (byWorld.size !== worldIds.size || terminalStates + admittedWorlds.size + frontier > coverage.statesExplored ||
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
  const { modeledAlternative, admittedWorlds } = checkReportConsistency(report);
  for (const counterexample of report.counterexamples) {
    const { witness, assumptionWorld, calls } = counterexample;
    if (witness.contractHash !== report.contract.canonicalHash || witness.semanticsVersion !== report.versions.interpreter ||
        witness.proof.checkerVersion !== report.versions.analyzer || assumptionWorld !== witness.proof.trace.initial.assumptionWorld ||
        witness.proof.basis !== (modeledAlternative ? "modeled-alternative" : "declared-contract") ||
        !admittedWorlds.has(assumptionWorld) ||
        calls.length !== witness.proof.trace.steps.length ||
        calls.some(({ transition }, index) => transition !== witness.proof.trace.steps[index].transition) ||
        calls.length > report.bounds.effective.maxTransitions || calls.length >= report.bounds.effective.maxStates ||
        report.findings.some(({ shortestTransitions }) => shortestTransitions < calls.length) ||
        !report.findings.some(({ rule, worlds, shortestTransitions }) =>
          rule === witness.proof.invariant && worlds.includes(assumptionWorld) && calls.length === shortestTransitions)) {
      throw new ReportError("Report and counterexample disagree");
    }
    const { initial, steps } = witness.proof.trace;
    const faultNames = Object.keys(report.bounds.faults);
    if (initial.controller.position.kind !== "step" || initial.controller.position.attempts !== 0 ||
        initial.controller.observation !== "NONE" || Object.keys(initial.controller.operationAttempts).length ||
        initial.world.appliedOperations.length || initial.world.appliedRequests.length ||
        Object.keys(initial.remainingFaults).length !== faultNames.length ||
        faultNames.some((name) => !Object.hasOwn(initial.remainingFaults, name) ||
          initial.remainingFaults[name] !== report.bounds.faults[name])) {
      throw new ReportError("Report counterexample initial snapshot disagrees with declared bounds or start");
    }
    let previous = initial;
    for (const [index, { state, transition }] of steps.entries()) {
      const call = calls[index];
      const position = previous.controller.position;
      const tool = Object.hasOwn(report.declaredGuarantees, call.tool) ? report.declaredGuarantees[call.tool] : undefined;
      const decoded = decodeTransition(transition);
      if (state.assumptionWorld !== assumptionWorld || (previous.hasViolation && !state.hasViolation) ||
          position.kind !== "step" || position.id !== call.step || !decoded || decoded.step !== call.step ||
          decoded.dispatch !== call.dispatch || decoded.outcome !== call.outcome ||
          !tool || (call.dispatch !== "unavailable" && tool.kind !== (call.dispatch === "probe" ? "probe" : "write"))) {
        throw new ReportError("Report counterexample snapshots or call annotations disagree");
      }
      previous = state;
    }
    if (!previous.hasViolation) throw new ReportError("Report counterexample must end in a violated state");
    const terminal = previous.controller.position;
    if (terminal.kind === "terminal" && !report.completion.byWorld.some((world) =>
      world.assumptionWorld === assumptionWorld && world.terminals.some((row) =>
        row.terminal === terminal.id && row.classification === terminal.classification && row.unsafeStates > 0))) {
      throw new ReportError("Report counterexample terminal disagrees with completion counts");
    }
    encodeJson(witness, DECLARATIVE_WITNESS_LIMIT, "Witness");
  }
  return report;
}
