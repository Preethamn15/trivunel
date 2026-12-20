import type { Analysis } from "./analysis.ts";
import { enumerateWorlds, unknownWriteTools } from "./assumptions.ts";
import { CONTRACT_LIMITS } from "./contract-schema.ts";
import { decodeBoundedJson, DECLARATIVE_WITNESS_LIMIT } from "./contract-json.ts";
import { checkStructure } from "./contract-structure.ts";
import { isRecord } from "./model-input.ts";
import { REPORT_EXCLUSIONS, REPORT_LIMIT, REPORT_SCHEMA_V1, REPORT_VERSION } from "./report-schema.ts";
import type { PortableReport } from "./report-assembly.ts";
import { decodeTransition } from "./witness-format.ts";
import { checkWitnessSnapshots } from "./report-witness-consistency.ts";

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
  if (!Object.values(report.declaredGuarantees).some(({ kind }) => kind === "write")) {
    throw new ReportError("Report declared guarantees must include a write tool");
  }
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
        (finding.rule.startsWith("precondition/") && finding.shortestTransitions === 0) ||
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
  checkCoverageBounds(report, admittedWorlds);
  return { modeledAlternative, admittedWorlds };
}

/** Necessary bounds on the first-discovery forest, independent of the contract. */
function checkCoverageBounds(report: PortableReport, admittedWorlds: ReadonlySet<string>): void {
  const { coverage, completion, findings, runtimeDiagnostics, bounds: { effective } } = report;
  const { maxStates, maxTransitions: horizon } = effective;
  const { statesExplored: states, deduplicatedTransitions: duplicates, stateLimitReached } = coverage;
  const starts = admittedWorlds.size;
  const branching = CONTRACT_LIMITS.outcomes;
  // Saturate above the effective cap. No caller needs the astronomical full tree.
  const ceiling = maxStates + 1;
  let tree = 1, leaves = 1, parents = 0;
  for (let depth = 0; depth < horizon; depth++) {
    parents = tree;
    leaves = Math.min(ceiling, leaves * branching);
    tree = Math.min(ceiling, 1 + branching * tree);
  }

  const diagnostics = new Set<string>();
  const exceptionalEnds = new Map<string, number>();
  const addEnd = (world: string) => exceptionalEnds.set(world, (exceptionalEnds.get(world) ?? 0) + 1);
  for (const { rule, worlds } of findings) {
    if (rule.startsWith("precondition/")) worlds.forEach(addEnd);
  }
  for (const { diagnostic, affectedWorlds } of runtimeDiagnostics) {
    if (diagnostic.code === "counter-out-of-domain" && (diagnostic.outcome === undefined ||
        diagnostic.fact === undefined || diagnostic.attemptedValue === undefined || diagnostic.attemptedValue === 0)) {
      throw new ReportError("Report counter diagnostic is missing an out-of-domain effect");
    }
    const key = JSON.stringify([diagnostic.code, diagnostic.step, diagnostic.message, diagnostic.outcome,
      diagnostic.fact, diagnostic.attemptedValue]);
    if (diagnostics.has(key) || new Set(affectedWorlds).size !== affectedWorlds.length) {
      throw new ReportError("Report repeats a runtime diagnostic or its affected worlds");
    }
    diagnostics.add(key);
    affectedWorlds.forEach(addEnd);
  }

  let ends = 0, minimumStates = 0;
  const minimumDepth = new Map<string, number>();
  for (const { shortestTransitions, worlds } of findings) {
    for (const world of worlds) minimumDepth.set(world, Math.max(minimumDepth.get(world) ?? 0, shortestTransitions));
  }
  for (const { assumptionWorld, terminals } of completion.byWorld) {
    if (!admittedWorlds.has(assumptionWorld)) continue;
    const worldEnds = terminals.reduce((sum, row) => sum + row.safeStates + row.unsafeStates, 0)
      + (exceptionalEnds.get(assumptionWorld) ?? 0);
    // A tree with B-way branches and L leaves needs at least ceil((L-1)/(B-1))
    // internal nodes. Declared and exceptional terminal visits are leaves.
    const internal = Math.max(1, Math.ceil((worldEnds - 1) / (branching - 1)));
    const example = report.counterexamples[0];
    const witness = example?.assumptionWorld === assumptionWorld ? example.witness.proof.trace : undefined;
    const last = witness?.steps.at(-1)?.state ?? witness?.initial;
    const witnessInterior = witness ? witness.steps.length + (last?.controller.position.kind === "step" ? 1 : 0) : 0;
    const minimum = Math.max(worldEnds + Math.max(internal, witnessInterior), 1 + (minimumDepth.get(assumptionWorld) ?? 0),
      horizon > 0 && !stateLimitReached ? 2 : 1);
    if (worldEnds > leaves || minimum > tree || (coverage.complete && worldEnds === 0)) {
      throw new ReportError("Report world terminal states or findings exceed feasible coverage");
    }
    minimumStates += minimum;
    ends += worldEnds;
  }

  const frontier = horizon > 0 ? coverage.horizonFrontier : 0;
  // A live frontier has a shortest prefix of horizon-1 nonterminal descendants
  // before it. Frontier visits and terminal visits never enqueue successors.
  const interiorPrefix = frontier > 0 ? horizon - 1 : 0;
  const expanded = Math.min(starts * parents, states - ends - frontier);
  const rejectedEdge = stateLimitReached && starts === report.assumptionWorlds.length ? 1 : 0;
  // Every live state in a write-only search has one accumulated attempt per
  // transition. Its next dispatch (or precondition block) cannot merge with
  // an admitted state at the horizon. A complete pass has no such live leaf.
  if (report.verdict === "pass-within-bounds" &&
      Object.values(report.declaredGuarantees).every(({ kind }) => kind === "write") &&
      states - ends > starts * parents) {
    throw new ReportError("Report write-only pass exceeds the available states before its horizon");
  }
  if (states + rejectedEdge > starts * tree || minimumStates > states ||
      starts + ends + frontier + interiorPrefix > states ||
      ends + coverage.horizonFrontier > starts * leaves ||
      states - starts + duplicates + rejectedEdge > branching * expanded ||
      (states === starts && (duplicates > 0 || (horizon > 0 && !stateLimitReached)))) {
    throw new ReportError("Report exceeds feasible coverage for its horizon, state cap or branching limit");
  }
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
  // The initial request ledger is empty in every alternative, so deduplication
  // cannot distinguish first dispatches. Without a cap refusal the first layer
  // has identical terminal counts, admissions and duplicate edges in each world.
  if (report.bounds.effective.maxTransitions === 1 && !coverage.stateLimitReached && worldIds.size > 1) {
    const first = new Map(completion.byWorld[0].terminals.map((row) => [row.terminal, row]));
    if (coverage.statesExplored % worldIds.size !== 0 || coverage.deduplicatedTransitions % worldIds.size !== 0 ||
        completion.byWorld.some(({ terminals }) => terminals.some((row) => {
          const expected = first.get(row.terminal)!;
          return row.safeStates !== expected.safeStates || row.unsafeStates !== expected.unsafeStates;
        }))) {
      throw new ReportError("Report first-transition counts disagree across assumption worlds");
    }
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
    checkWitnessSnapshots(report, counterexample, (detail) => {
      throw new ReportError(`Report counterexample snapshots or call annotations disagree: ${detail}; witness does not reproduce a locally consistent trace`);
    });
    encodeJson(witness, DECLARATIVE_WITNESS_LIMIT, "Witness");
  }
  return report;
}
