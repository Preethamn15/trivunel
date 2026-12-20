import type { PortableReport } from "../../src/report.ts";
import { DataRows, Icon, SectionTitle, Verdict, humanize, ruleName, verdictInfo } from "./ui.tsx";

export function Metrics({ report, unverified = false }: { report: PortableReport; unverified?: boolean }) {
  const { verdict, gate, coverage, bounds, assumptionWorlds } = report;
  const meta = verdictInfo(verdict);
  return <section className="metrics" aria-label="Analysis summary">
    <article className={`metric primary ${unverified ? "warning" : meta.tone}`}>
      <span>{unverified ? "Reported safety verdict" : "Safety verdict"}</span><Verdict value={verdict} unverified={unverified} />
      <small>{unverified ? "Unverified claim from the imported file." : meta.detail}</small>
    </article>
    <article className="metric">
      <span>{unverified ? "Reported states explored" : "States explored"}</span><strong>{coverage.statesExplored.toLocaleString("en-US")}</strong>
      <small>of {bounds.effective.maxStates.toLocaleString("en-US")} maximum states</small>
    </article>
    <article className="metric">
      <span>{unverified ? "Reported search coverage" : "Search coverage"}</span><strong className={coverage.complete ? "" : "incomplete-text"}>{coverage.complete ? "Complete" : "Incomplete"}</strong>
      <small>{coverage.horizonFrontier} live frontier {coverage.horizonFrontier === 1 ? "state" : "states"}{coverage.stateLimitReached ? " · state limit reached" : ""}</small>
    </article>
    <article className="metric">
      <span>Assumption worlds</span><strong>{assumptionWorlds.length}</strong>
      <small className="gate-status"><Icon name={unverified ? "question" : gate.status === "passed" ? "check" : "alert"} size={13} />
        {unverified ? `Reported gate ${gate.status} · unverified` : `Gate ${gate.status}`}{gate.requireCompletion ? " · completion required" : ""}</small>
    </article>
  </section>;
}

function primaryFinding(report: PortableReport) {
  const invariant = report.counterexamples[0]?.witness.proof.invariant;
  return report.findings.find(({ rule }) => rule === invariant) ?? report.findings[0];
}

export function reportHeadline(report: PortableReport) {
  const finding = primaryFinding(report);
  const proof = report.counterexamples[0];
  if (proof?.witness.proof.invariant === "invariant/AT_MOST_ONE_VOUCHER") {
    const trace = proof.witness.proof.trace;
    const repeatsIssuance = proof.calls.some((call, index) => {
      const before = trace.steps[index - 1]?.state ?? trace.initial;
      const after = trace.steps[index].state;
      return call.tool === "issueVoucher" && !!call.operation && before.world.appliedOperations.includes(call.operation) &&
        typeof before.world.history.issued === "number" && typeof after.world.history.issued === "number" &&
        after.world.history.issued > before.world.history.issued && after.world.history.issued > 1 && after.hasViolation;
    });
    if (repeatsIssuance) return "Retry can issue a second voucher";
  }
  if (finding) return ruleName(finding.rule);
  return report.coverage.complete ? "No modeled failure reached" : "Exploration ended with open paths";
}

export function FindingLead({ report, openTrace, headlineShown = false, unverified = false }: {
  report: PortableReport; openTrace: () => void; headlineShown?: boolean; unverified?: boolean;
}) {
  const witness = report.counterexamples[0]?.witness;
  const finding = primaryFinding(report);
  const meta = verdictInfo(report.verdict);
  const label = unverified ? "Reported finding" : finding ? "Primary finding" : "Result summary";
  return <section className={`finding-lead ${unverified ? "warning" : meta.tone}`} aria-labelledby="finding-lead-title">
    <div className="lead-icon"><Icon name={unverified ? "question" : meta.icon} size={20} /></div>
    <div>{headlineShown ? <h2 className="lead-label" id="finding-lead-title">{label}</h2> :
      <><p className="lead-label">{label}</p><h2 id="finding-lead-title">{reportHeadline(report)}</h2></>}
      <p>{finding ? `${unverified ? "Reported in" : "Reached in"} ${finding.worlds.length} of ${report.assumptionWorlds.length} assumption worlds. Shortest reported path takes ${finding.shortestTransitions} ${finding.shortestTransitions === 1 ? "transition" : "transitions"}.` : unverified ? "The imported file reports incomplete exploration." : meta.detail}
        {report.gate.reason === "completion-required" &&
        (unverified ? " The file reports that the completion requirement was unsatisfied." :
          " The gate requires a violation-free completion that the analysis did not establish.")}</p>
    </div>
    {witness && <button className="button primary-button" type="button" onClick={openTrace}>
      Open counterexample <Icon name="arrow" size={14} /></button>}
  </section>;
}

export function Findings({ report, unverified = false }: { report: PortableReport; unverified?: boolean }) {
  return <section className="panel" aria-labelledby="findings-title">
    <SectionTitle id="findings-title" title={unverified ? "Reported findings" : "Findings"} description={unverified ? "Findings claimed by the imported report." : "Rules violated by admitted execution paths."}
      action={report.conditionalFindings.length > 0 && <span className="quiet-badge">{report.conditionalFindings.length} conditional</span>} />
    {!report.findings.length ? <p className="panel-text">{unverified ? "The file reports no invariant or precondition failure." : report.coverage.complete
      ? "No invariant or precondition failure was found within the reported bounds."
      : "No failure was found in the admitted search. Coverage remains incomplete."}</p>
      : <div className="finding-list">{report.findings.map((finding) => {
        const hasWitness = report.counterexamples[0]?.witness.proof.invariant === finding.rule;
        return <article key={finding.rule} className="finding">
          <div className="split"><h3>{ruleName(finding.rule)}</h3><Verdict value={finding.classification} unverified={unverified} /></div>
          <code>{finding.rule}</code>
          <p>{finding.explanation}</p>
          <p className="subtle">{finding.worlds.join(", ")} · shortest path {finding.shortestTransitions}
            {finding.shortestTransitions === 1 ? " transition" : " transitions"} · {hasWitness ? "witness attached" : "summary only"}</p>
          {finding.recommendations.length > 0 && <details className="inline-details">
            <summary>Suggested recovery strategies</summary>
            {finding.recommendations.map(({ action, requiredAssumptions }) => <div key={action} className="recommendation">
              <p>{action}</p>
              <h4>Required assumptions</h4>
              <ul>{requiredAssumptions.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>)}
            <p className="subtle">Reanalyze the edited contract to verify a candidate change.</p>
          </details>}
        </article>;
      })}</div>}
  </section>;
}

export function Reachability({ report, unverified = false }: { report: PortableReport; unverified?: boolean }) {
  const completion = report.completion.reachableInEveryWorld
    ? "A violation-free success or compensated outcome was reached in every world."
    : report.coverage.complete
      ? "At least one world had no violation-free completion within the bounds."
      : "The admitted search did not establish completion in every world.";
  return <section className="panel" aria-labelledby="completion-title">
    <SectionTitle id="completion-title" title={unverified ? "Reported completion and review" : "Completion and review"}
      description={unverified ? "Terminal counts and reachability claimed by the imported file." : completion} />
    <div className="panel-body">
      {report.completion.byWorld.map(({ assumptionWorld, terminals }) => <details key={assumptionWorld} className="context-details"
        open={report.completion.byWorld.length <= 2}>
        <summary><code>{assumptionWorld}</code><span>{terminals.length} {terminals.length === 1 ? "terminal" : "terminals"}</span></summary>
        {!terminals.length && <p className="subtle">No terminal outcomes were declared.</p>}
        {terminals.length > 0 && <div className="table-wrap" tabIndex={0} role="region" aria-label={`Completion for ${assumptionWorld}`}><table>
          <thead><tr><th scope="col">Terminal</th><th scope="col">Class</th><th scope="col">Violation-free</th><th scope="col">With violation</th><th scope="col">Reachability</th></tr></thead>
          <tbody>{terminals.map((row) => <tr key={row.terminal}>
            <th scope="row"><code>{row.terminal}</code></th>
            <td>{humanize(row.classification)}{row.validCompletion && <span className="small-label">Valid completion</span>}</td>
            <td>{row.safeStates}</td><td>{row.unsafeStates}</td><td>{humanize(row.reachableWithoutViolation)}</td>
          </tr>)}</tbody>
        </table></div>}
      </details>)}
      <h3 className="panel-subtitle">Review outcomes</h3>
      {report.reviewOutcomes.length === 0 ? <p className="subtle">No review terminals in this report.</p>
        : <ul className="plain-list review-list">{report.reviewOutcomes.map((row) =>
          <li key={`${row.assumptionWorld}/${row.terminal}`}><code>{row.assumptionWorld} / {row.terminal}</code>
            <span>{row.safeStates} violation-free · {row.unsafeStates} with violation</span></li>)}</ul>}
      <p className="subtle">Review states require a separate decision and do not count toward completion.</p>
    </div>
  </section>;
}

export function AnalysisContext({ report, unverified = false }: { report: PortableReport; unverified?: boolean }) {
  return <section className="panel" aria-labelledby="context-title">
    <SectionTitle id="context-title" title="Bounds and assumptions" description={unverified
      ? "Model bounds and provider guarantees recorded in the imported file." : report.verdict === "pass-within-bounds"
      ? "The pass applies to this model and its declared guarantees. Provider behavior must be verified separately."
      : "The conditions under which this report applies."} />
    <div className="panel-body context-grid">
      <div><h3>Exploration bounds</h3>
        <DataRows empty="No bounds." rows={[
          ["maxStates", `${report.bounds.effective.maxStates} effective / ${report.bounds.declared.maxStates} declared`],
          ["maxTransitions", `${report.bounds.effective.maxTransitions} effective / ${report.bounds.declared.maxTransitions} declared`],
          ["deduplicatedTransitions", report.coverage.deduplicatedTransitions],
        ]} />
        <h3>Declared fault budgets</h3><DataRows rows={Object.entries(report.bounds.faults)} empty="No fault budgets declared." />
        <h3>Excluded behavior</h3><ul className="exclusions">{report.excludedBehaviors.map((item) => <li key={item}>{humanize(item)}</li>)}</ul>
      </div>
      <div><h3>Declared guarantees</h3>
        <DataRows rows={Object.entries(report.declaredGuarantees).map(([tool, g]) =>
          [tool, g.kind === "write" ? `Deduplication · ${g.deduplication}` : `Probe · ${g.certainty}`])}
          empty="No tool guarantees declared." />
        <h3>Assumption worlds</h3>
        {report.assumptionWorlds.map(({ id, guarantees }) => <details key={id} className="context-details">
          <summary><code>{id}</code></summary><DataRows rows={Object.entries(guarantees)} empty="Uses the declared guarantees without alternatives." />
        </details>)}
      </div>
      {report.runtimeDiagnostics.length > 0 && <div className="diagnostics">
        <h3>Runtime diagnostics</h3>
        <ul>{report.runtimeDiagnostics.map(({ diagnostic, affectedWorlds }, index) => <li key={index}>
          <code>{diagnostic.code} / {diagnostic.step}</code> {diagnostic.message} ({affectedWorlds.join(", ")})
        </li>)}</ul>
      </div>}
    </div>
  </section>;
}
