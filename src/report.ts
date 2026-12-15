import { isDeepStrictEqual } from "node:util";
import type { ContractV1 } from "./contract-schema.ts";
import { analyzeContract, DECLARATIVE_WITNESS_LIMIT, replayContract } from "./declarative.ts";
import type { SearchBounds } from "./explorer.ts";
import { REPORT_EXCLUSIONS, REPORT_VERSION } from "./report-schema.ts";
import { encodeJson, gateReason, ReportError, reviewOutcomes } from "./report-validation.ts";
import { CHECKER_VERSION } from "./witness.ts";

export { encodeJson, readReport, ReportError } from "./report-validation.ts";

type Analysis = ReturnType<typeof analyzeContract>;
type Witness = NonNullable<Analysis["safety"]["counterexample"]>;
type Recommendation = { action: string; requiredAssumptions: readonly string[] };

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
