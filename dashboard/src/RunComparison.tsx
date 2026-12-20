import { canonicalJson } from "../../src/analysis.ts";
import type { LocalRun } from "./playground.ts";
import { SectionTitle, Verdict, humanize } from "./ui.tsx";

type Entries = Record<string, string>;
const valueAt = (entries: Entries, key: string) => Object.hasOwn(entries, key) ? entries[key] : undefined;

function rows(run: LocalRun): Record<string, Entries> {
  const { contract, report } = run;
  const steps = Object.entries(contract.steps);
  const writes = steps.filter(([, step]) => step.operation !== undefined);
  const displayJson = (value: unknown) => JSON.stringify(canonicalJson(value));
  return {
    "Model declarations": Object.fromEntries([
      ["Entry step", contract.start],
      ...Object.entries(contract.facts).map(([id, fact]) => [`Fact · ${id}`, displayJson(fact)]),
      ...Object.entries(contract.terminals).map(([id, terminal]) => [`Terminal · ${id}`, terminal]),
      ...contract.invariants.map(({ id, ...rule }) => [`Invariant · ${id}`, displayJson(rule)]),
      ...Object.entries(contract.tools).map(([id, tool]) => [`Tool behavior · ${id}`, displayJson(tool.kind === "write"
        ? { requires: tool.requires, effects: tool.effects, outcomes: tool.outcomes } : { kind: tool.kind, fault: tool.fault })]),
      ...steps.map(([id, step]) => [`Step · ${id}`, displayJson({ tool: step.tool, operation: step.operation })]),
    ]),
    "Maximum attempts": Object.fromEntries(writes.map(([id, step]) => [id, String(step.retry?.maxAttempts ?? 1)])),
    "Request keys": Object.fromEntries(writes.map(([id, step]) => [id, humanize(step.retry?.key ?? "same")])),
    "Declared provider guarantees": Object.fromEntries(Object.entries(report.declaredGuarantees).map(([id, tool]) =>
      [id, humanize(tool.kind === "write" ? tool.deduplication : tool.certainty)])),
    "Recovery routing": Object.fromEntries(steps.flatMap(([id, step]) => [
      ...Object.entries(step.on).map(([observation, target]) => [`${id} · Observation · ${observation}`, target]),
      ...(step.retry ? [
        [`${id} · Retry`, step.retry.on.slice().sort().join(", ")],
        [`${id} · Exhausted`, step.retry.exhausted],
      ] : []),
      ...(step.compensates ? [[`${id} · Compensates`, step.compensates]] : []),
      ...(step.reconciles ? [[`${id} · Reconciles`, step.reconciles]] : []),
    ])),
    "Analysis settings": {
      "State limit": String(report.bounds.effective.maxStates),
      "Transition limit": String(report.bounds.effective.maxTransitions),
      "Completion required": report.gate.requireCompletion ? "Yes" : "No",
      ...Object.fromEntries(Object.entries(report.bounds.faults).map(([id, value]) => [`Fault budget · ${id}`, String(value)])),
    },
    "Analysis results": {
      "Safety verdict": humanize(report.verdict), "Gate": humanize(report.gate.reason),
      "Coverage": report.coverage.complete ? "Complete" : "Incomplete",
      "States explored": String(report.coverage.statesExplored),
    },
    Findings: Object.fromEntries(report.findings.map(({ rule, classification, shortestTransitions, worlds }) =>
      [rule, `${humanize(classification)} · ${shortestTransitions} transitions · ${worlds.slice().sort().join(", ")}`])),
    "Completion reachability": {
      Summary: report.completion.reachableInEveryWorld ? "Reached in every world" : "Not established in every world",
      ...Object.fromEntries(report.completion.byWorld.flatMap(({ assumptionWorld, terminals }) => terminals
        .map(({ terminal, classification, safeStates, unsafeStates, validCompletion, reachableWithoutViolation }) => [
          `${assumptionWorld} · ${terminal}`,
          `${humanize(classification)} · ${safeStates} violation-free · ${unsafeStates} with violation · ${validCompletion ? "Valid completion reached" : humanize(reachableWithoutViolation)}`,
        ]))),
    },
  };
}

export function RunComparison({ baseline, latest }: { baseline?: LocalRun; latest: LocalRun }) {
  if (!baseline || baseline === latest) return <section className="panel" aria-labelledby="run-diff">
    <SectionTitle id="run-diff" title="Compare analyses" />
    <p className="panel-text">{baseline ? "Baseline pinned. Return to the editor, change the contract, and analyze it again."
      : "Pin this analysis as a baseline, then run another contract or policy to see what changed."}</p>
  </section>;
  const before = rows(baseline);
  const after = rows(latest);
  const voucherDedupChanged = [baseline, latest].every(({ contract }) =>
    contract.steps.issue?.tool === "issueVoucher" && contract.steps.issue.retry?.key === "same") &&
    before["Declared provider guarantees"].issueVoucher !== after["Declared provider guarantees"].issueVoucher;
  const groups = Object.entries(before).map(([group, previous]) => {
    const current = after[group];
    const keys = [...new Set([...Object.keys(previous), ...Object.keys(current)])].sort();
    return { group, previous, current, changed: keys.filter((key) => valueAt(previous, key) !== valueAt(current, key)) };
  });
  const priority = ["Declared provider guarantees", "Analysis results", "Findings"];
  const rank = (group: string) => priority.includes(group) ? priority.indexOf(group) : priority.length;
  groups.sort((left, right) => Number(right.changed.length > 0) - Number(left.changed.length > 0) ||
    (left.changed.length ? rank(left.group) - rank(right.group) : 0));
  return <section className="panel comparison" aria-labelledby="run-diff">
    <SectionTitle id="run-diff" title="Before and after"
      description="Differences are based on two local browser analyses and their effective settings. Provider guarantees are declarations." />
    {voucherDedupChanged && <div className="comparison-note comparison-insight">
      <h3>Declared deduplication: {before["Declared provider guarantees"].issueVoucher} → {after["Declared provider guarantees"].issueVoucher}</h3>
      <p>Both contracts declare same-key retries. Preventing a duplicate requires that guarantee to hold for the actual request.</p>
    </div>}
    <div className="run-diff-summary">
      {([["Pinned baseline", baseline], ["Latest analysis", latest]] as const).map(([label, run]) =>
        <div key={label}><h3>{label}</h3><p><code>{run.report.contract.id}</code> · Revision {run.revision + 1}</p>
          <Verdict value={run.report.verdict} /></div>)}
    </div>
    <div className="run-diff-list">
      {groups.map(({ group, previous, current, changed }) => {
        return <section key={group} className={changed.length > 0 ? "diff-changed" : ""}>
          <h3>{group} <small>{changed.length ? `${changed.length} changed` : "Unchanged"}</small></h3>
          {changed.length > 0 && <div className="table-wrap">
            <table className="diff-table">
              <thead><tr><th scope="col">Field</th><th scope="col">Baseline</th><th scope="col">Latest</th></tr></thead>
              <tbody>{changed.map((key) => {
                const from = valueAt(previous, key);
                const to = valueAt(current, key);
                return <tr key={key}><th scope="row"><code>{key}</code></th>
                  <td>{from ?? (group === "Findings" ? "No finding" : "—")}</td>
                  <td>{to ?? (group === "Findings" ? "No finding" : "—")}
                    {group === "Findings" && from === undefined && <span className="diff-marker">Added</span>}
                    {group === "Findings" && to === undefined && <span className="diff-marker">Removed</span>}
                  </td></tr>;
              })}</tbody>
            </table>
          </div>}
        </section>;
      })}
    </div>
  </section>;
}
