import type { ReactNode } from "react";
import { exampleRun, VARIANTS } from "./examples.ts";
import type { ExampleId, ExampleRun, Variant } from "./examples.ts";
import { factChanges } from "./Inspector.tsx";
import { DataRows, Icon, SectionTitle, Verdict, humanize, ruleName } from "./ui.tsx";

function recovery({ contract }: ExampleRun) {
  const steps = Object.entries(contract.steps).filter(([, step]) => step.retry || step.compensates || step.reconciles);
  if (!steps.length) return <span className="subtle">No retries, compensation or reconciliation steps declared.</span>;
  return <ul className="plain-list compare-list">{steps.map(([name, step]) => <li key={name}>
    <strong>{humanize(name)}</strong>
    {step.retry && <span>{step.retry.key === "same" ? "Same key" : "Fresh key"} · up to {step.retry.maxAttempts} attempts.</span>}
    {step.compensates && <span>Compensates <code>{step.compensates}</code>.</span>}
    {step.reconciles && <span>Probe for <code>{step.reconciles}</code>.</span>}
    <small>{[
      ...Object.entries(step.on).map(([obs, target]) => `${obs} → ${target}`),
      ...(step.retry ? [`${step.retry.on.join(", ")} → retry; exhausted → ${step.retry.exhausted}`] : []),
    ].join(" · ")}</small>
  </li>)}</ul>;
}

function findings({ report, variant }: ExampleRun) {
  if (!report.findings.length) return <span>{variant === "repaired" && report.verdict === "pass-within-bounds"
    ? "Repaired policy verified within these bounds." : "No failure found in the modeled paths."}</span>;
  return <ul className="plain-list compare-list">{report.findings.map(({ rule, classification }) =>
    <li key={rule}>{ruleName(rule)}<small>{humanize(classification)}</small></li>)}</ul>;
}

function completion({ report }: ExampleRun) {
  return <><p>{report.completion.reachableInEveryWorld ? "Violation-free completion in every world" : "Completion not established in every world"}</p>
    <ul className="plain-list compare-list">{report.completion.byWorld.map(({ assumptionWorld, terminals }) => {
      const completed = terminals.filter(({ validCompletion }) => validCompletion).map(({ terminal }) => terminal);
      const review = terminals.filter(({ classification }) => classification === "review").reduce((sum, row) => sum + row.safeStates, 0);
      return <li key={assumptionWorld}><code>{assumptionWorld}</code><small>
        {completed.length ? `Completion: ${completed.join(", ")}` : "No safe completion reached"} · {review} violation-free review states
      </small></li>;
    })}</ul>
  </>;
}

function effects({ report, contract }: ExampleRun) {
  const witness = report.counterexamples[0]?.witness.proof.trace;
  const changes = witness ? factChanges(witness.initial, witness.steps.at(-1)?.state ?? witness.initial) : [];
  const tools = Object.entries(contract.tools).flatMap(([tool, definition]) =>
    definition.kind === "write" ? [[tool, definition.effects.map(([action, fact, value]) =>
      `${action} ${fact} ${String(value)}`).join(" · ")] as const] : []);
  return <>
    {witness ? <DataRows rows={changes.map(({ name, previous, value }) => [name, `${String(previous)} → ${String(value)}`])}
      empty="No net fact changes in the witness." /> : <p className="subtle">This report has no witness snapshots.</p>}
    <details className="inline-details"><summary>Declared write effects</summary>
      <DataRows rows={tools} empty="No write effects declared." /></details>
  </>;
}

const rows: readonly (readonly [string, (run: ExampleRun) => ReactNode])[] = [
  ["Safety verdict", ({ report }) => <Verdict value={report.verdict} />],
  ["Coverage", ({ report }) => <>{report.coverage.complete ? "Complete" : "Incomplete"} · {report.coverage.statesExplored} states
    <small className="cell-note">{report.bounds.effective.maxStates} state limit · {report.bounds.effective.maxTransitions} transition limit</small></>],
  ["Findings", findings],
  ["Recovery policy", recovery],
  ["Guarantees", ({ report }) => <DataRows empty="No guarantees declared." rows={Object.entries(report.declaredGuarantees).map(([tool, guarantee]) =>
    [tool, guarantee.kind === "write" ? guarantee.deduplication : guarantee.certainty])} />],
  ["Completion and review", completion],
  ["External effects", effects],
];

export function Comparison({ example, open }: { example: ExampleId; open: (variant: Variant) => void }) {
  const runs = VARIANTS.map((variant) => exampleRun(example, variant));
  return <section className="panel comparison" aria-labelledby="comparison-title">
    <SectionTitle id="comparison-title" title="Compare recovery policies"
      description="Compare the checked-in CLI results for the unsafe, repaired, and unknown-guarantee contracts." />
    {example === "voucher" && <p className="comparison-note comparison-insight">
      All three voucher variants use the same request key on retries. Their declared provider deduplication changes.
      A same-key retry prevents duplicate effects only when the provider guarantee covers the operation, payload, key, and retry window.
      Verify that guarantee with the actual provider.
    </p>}
    <div className="comparison-grid">
      {runs.map((run) => <article className="comparison-column" key={run.variant}>
        <header><h3>{run.variant === "unknown" ? "Unknown guarantee" : humanize(run.variant)}</h3>
          <button type="button" className="text-button" onClick={() => open(run.variant)} aria-label={`Open ${run.variant} run`}>Open run <Icon name="arrow" size={14} /></button></header>
        {rows.map(([label, cell]) => <section key={label}><h4>{label}</h4>{cell(run)}</section>)}
      </article>)}
    </div>
    <p className="comparison-note">Completion counts violation-free success or compensated states. Review outcomes remain separate.</p>
  </section>;
}
