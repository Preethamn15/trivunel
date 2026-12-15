import { useMemo, useState } from "react";
import type { ContractV1 } from "../../src/contract-schema.ts";
import type { PortableReport } from "../../src/report.ts";
import { DataRows, EmptyState, Icon, SectionTitle, humanize } from "./ui.tsx";

type Route = { source: string; target: string; label: string };
const nodeWidth = 168;
const nodeHeight = 88;
const columnWidth = 219;
const rowHeight = 110;
const inset = 20;

function routes(contract: ContractV1): Route[] {
  return Object.entries(contract.steps).flatMap(([source, step]) => [
    ...Object.entries(step.on).map(([observe, target]) => ({ source, target, label: observe })),
    ...(step.retry ? [{ source, target: step.retry.exhausted, label: "Retries exhausted" }] : []),
  ]);
}

function placeNodes(contract: ContractV1, graphRoutes: Route[]) {
  const depth = new Map([[contract.start, 0]]);
  const remaining = new Set([...Object.keys(contract.steps), ...Object.keys(contract.terminals)]);
  // Validation guarantees a reachable DAG for explicit routes.
  while (remaining.size) {
    for (const name of remaining) {
      const parents = graphRoutes.filter(({ target }) => target === name).map(({ source }) => source);
      if (parents.some((parent) => remaining.has(parent))) continue;
      if (parents.length) depth.set(name, Math.max(...parents.map((parent) => depth.get(parent)!)) + 1);
      remaining.delete(name);
    }
  }
  const rows = new Map<number, number>();
  return new Map([...depth].map(([id, column]) => {
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    return [id, { x: inset + column * columnWidth, y: inset + row * rowHeight }];
  }));
}

export function Workflow({ contract, report, frame, openTrace }: {
  contract?: ContractV1; report: PortableReport; frame: number; openTrace: (index: number) => void;
}) {
  const [selection, select] = useState(contract?.start);
  const graphRoutes = useMemo(() => contract ? routes(contract) : [], [contract]);
  const positions = useMemo(() => contract ? placeNodes(contract, graphRoutes) : new Map<string, { x: number; y: number }>(), [contract, graphRoutes]);
  const proof = report.counterexamples[0];

  if (!contract) return <section className="panel" aria-labelledby="workflow-title">
    <SectionTitle id="workflow-title" title="Workflow" description="Portable reports can include an execution path. Full contract topology is available for the bundled examples." />
    {proof ? <div className="panel-body">
      <h3>Recorded execution path</h3>
      <div className="recorded-path">
        {proof.calls.map((call, index) => <button type="button" className="button" key={index} onClick={() => openTrace(index + 1)}>
          {index + 1}. {humanize(call.step)} <Icon name="arrow" size={14} /></button>)}
        {!proof.calls.length && <button type="button" className="button" onClick={() => openTrace(0)}>Inspect initial state</button>}
      </div>
    </div> : <EmptyState title="Only terminal reachability is available" detail="This report has no embedded execution witness." />}
    <div className="panel-body">
      <h3>Reported terminal outcomes</h3>
      {report.completion.byWorld.map(({ assumptionWorld, terminals }) => <details key={assumptionWorld} className="context-details"
        open={report.completion.byWorld.length === 1}>
        <summary><code>{assumptionWorld}</code></summary>
        <DataRows rows={terminals.map((row) => [row.terminal,
          `${humanize(row.classification)} · ${row.safeStates} violation-free · ${row.unsafeStates} with violation`])}
          empty="No terminal outcomes were declared." />
      </details>)}
    </div>
  </section>;

  const links = graphRoutes.filter((edge, index) =>
    graphRoutes.findIndex(({ source, target }) => source === edge.source && target === edge.target) === index);
  const used = new Set(proof?.calls.map(({ step }) => step));
  used.add(contract.start);
  for (const { state } of proof?.witness.proof.trace.steps ?? []) {
    const pos = state.controller.position;
    if (pos.kind === "step" || pos.kind === "terminal") used.add(pos.id);
  }
  const pathEdges = new Set(proof?.calls.flatMap(({ step }, index) => {
    const pos = proof.witness.proof.trace.steps[index].state.controller.position;
    return pos.kind === "step" || pos.kind === "terminal" ? [`${step}/${pos.id}`] : [];
  }));
  const width = Math.max(...[...positions.values()].map(({ x }) => x)) + nodeWidth + inset;
  const height = Math.max(...[...positions.values()].map(({ y }) => y)) + nodeHeight + inset;
  const id = selection ?? contract.start;
  const step = Object.hasOwn(contract.steps, id) ? contract.steps[id] : undefined;
  const selectedCall = proof?.calls[frame - 1]?.step;

  return <section className="panel workflow-panel" aria-labelledby="workflow-title">
    <SectionTitle id="workflow-title" title="Workflow graph"
      description="The declared contract structure. Select a node to inspect its observation routes."
      action={proof && <span className="quiet-badge"><i className="legend-line" />Counterexample path</span>} />
    <div className="graph-scroll" role="region" aria-label="Contract graph" tabIndex={0}>
      <div className="graph-canvas" style={{ width, height }}>
        <svg className="graph-edges" width={width} height={height} aria-hidden="true">
          <defs>
            <marker id="graph-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <polygon points="0 0, 7 3.5, 0 7" fill="#73758e" />
            </marker>
            <marker id="trace-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <polygon points="0 0, 7 3.5, 0 7" fill="#b2a0ff" />
            </marker>
          </defs>
          {links.map(({ source, target }) => {
            const start = positions.get(source)!;
            const end = positions.get(target)!;
            const x = start.x + nodeWidth;
            const y = start.y + nodeHeight / 2;
            const ey = end.y + nodeHeight / 2;
            const drawn = pathEdges.has(`${source}/${target}`);
            return <path key={`${source}/${target}`} d={`M ${x} ${y} C ${x + 20} ${y}, ${end.x - 22} ${ey}, ${end.x - 2} ${ey}`}
              stroke={drawn ? "#b2a0ff" : "#73758e"} strokeWidth={drawn ? 2 : 1.4} fill="none"
              markerEnd={drawn ? "url(#trace-arrow)" : "url(#graph-arrow)"} />;
          })}
        </svg>
        {[...positions].map(([name, { x, y }]) => {
          const node = Object.hasOwn(contract.steps, name) ? contract.steps[name] : undefined;
          const kind = node ? node.reconciles ? "Reconcile" : node.compensates ? "Compensate" : node.retry ? "Write with retry" : "Write"
            : humanize(contract.terminals[name]);
          return <button className={`graph-node ${proof && used.has(name) ? "path-node" : ""} ${name === id ? "selected" : ""}`}
            type="button" aria-pressed={name === id} key={name} onClick={() => select(name)}
            style={{ left: x, top: y, width: nodeWidth, height: nodeHeight }}>
            <span>{name === contract.start ? "Start · " : ""}{kind}</span>
            <strong>{humanize(name)}</strong>
            <small>{selectedCall === name ? "Selected transition" : node ? node.tool : "Terminal"}</small>
          </button>;
        })}
      </div>
    </div>
    <div className="panel-body graph-detail">
      <div><h3>{humanize(id)}</h3>
        {step ? <DataRows empty="No step data." rows={[
          ["tool", <code>{step.tool}</code>],
          ...(step.operation ? [["operation", <code>{step.operation}</code>] as const] : []),
          ...(step.compensates ? [["compensates", <code>{step.compensates}</code>] as const] : []),
          ...(step.reconciles ? [["reconciles", <code>{step.reconciles}</code>] as const] : []),
          ...(step.retry ? [["retry", `${step.retry.key === "same" ? "Same key" : "Fresh key"} · at most ${step.retry.maxAttempts} attempts`] as const] : []),
        ]} /> : <p>Declared {humanize(contract.terminals[id]).toLowerCase()} terminal.</p>}
      </div>
      {step && <div><h3>Observation routes</h3>
        <DataRows empty="No outgoing routes." rows={[
          ...Object.entries(step.on).map(([observe, target]) =>
            [observe, <button type="button" className="text-button" onClick={() => select(target)}>{humanize(target)} <Icon name="arrow" size={13} /></button>] as const),
          ...(step.retry ? [
            ...step.retry.on.map((observe) => [observe, "Retry this step until attempts are exhausted"] as const),
            ["Retries exhausted", <button type="button" className="text-button" onClick={() => select(step.retry!.exhausted)}>{humanize(step.retry.exhausted)} <Icon name="arrow" size={13} /></button>] as const,
          ] : []),
        ]} />
      </div>}
      {proof?.calls.some(({ step: called }) => called === id) && <button type="button" className="button"
        onClick={() => openTrace(proof.calls.findIndex(({ step: called }) => called === id) + 1)}>
        Inspect recorded transition <Icon name="arrow" size={14} /></button>}
    </div>
  </section>;
}
