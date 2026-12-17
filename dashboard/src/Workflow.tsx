import { useEffect, useMemo, useRef, useState } from "react";
import type { ContractV1 } from "../../src/contract-schema.ts";
import type { PortableReport } from "../../src/report.ts";
import { DataRows, EmptyState, Icon, SectionTitle, humanize } from "./ui.tsx";

import { useTracePlayback } from "./TracePlayback.tsx";

type Route = { source: string; target: string; observation: string; kind: "forward" | "retry" | "exhausted" };
type Counterexample = PortableReport["counterexamples"][number];
type Point = { x: number; y: number };
const routeKey = ({ source, target, observation, kind }: Route) => `${source}/${target}/${observation}/${kind}`;

const nodeWidth = 168;
const nodeHeight = 88;
const columnWidth = 302;
const rowHeight = 124;
const inset = 20;
const graphTop = 76;

function routes(contract: ContractV1): Route[] {
  return Object.entries(contract.steps).flatMap(([source, step]): Route[] => [
    ...Object.entries(step.on).map(([observation, target]): Route => ({ source, target, observation, kind: "forward" })),
    ...(step.retry?.on.flatMap((observation): Route[] => [
      ...(step.retry!.maxAttempts > 1 ? [{ source, target: source, observation, kind: "retry" as const }] : []),
      { source, target: step.retry!.exhausted, observation, kind: "exhausted" },
    ]) ?? []),
  ]);
}

function recordedRoutes(contract: ContractV1, proof: Counterexample | undefined) {
  return proof?.calls.map((call, index) => {
    const state = proof.witness.proof.trace.steps[index].state;
    const target = state.controller.position;
    const observation = state.controller.observation;
    const source = call.step;
    const retry = contract.steps[source]?.retry;
    const kind = target.kind === "step" && source === target.id ? "retry"
      : retry?.on.includes(observation) ? "exhausted" : "forward";
    return { ...call, index: index + 1, observation,
      to: target.kind === "step" || target.kind === "terminal" ? target.id : target.kind,
      edge: target.kind === "step" || target.kind === "terminal"
        ? routeKey({ source, target: target.id, observation, kind }) : undefined,
    };
  }) ?? [];
}

function drawRoute(start: Point, end: Point, route: Route, offset: number) {
  const center = start.y + nodeHeight / 2;
  if (route.kind === "retry") {
    const x = start.x + nodeWidth / 2;
    return { path: `M ${x + 40} ${start.y} C ${x + 60} ${start.y - 42 + offset}, ${x - 60} ${start.y - 42 + offset}, ${x - 40} ${start.y - 1}`,
      x, y: start.y - 33 + offset };
  }
  const x = start.x + nodeWidth;
  const y = center + offset;
  const ey = end.y + nodeHeight / 2 + offset;
  const mid = (x + end.x) / 2;
  return { path: `M ${x} ${y} C ${mid} ${y}, ${mid} ${ey}, ${end.x - 2} ${ey}`, x: mid, y: (y + ey) / 2 - 6 };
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
    return [id, { x: inset + column * columnWidth, y: graphTop + row * rowHeight }];
  }));
}

export function Workflow({ contract, report, frame, setFrame, openTrace }: {
  contract?: ContractV1; report: PortableReport; frame: number; setFrame: (index: number) => void; openTrace: (index: number) => void;
}) {
  const [selection, select] = useState<string>();
  const scroll = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(0);
  const follow = useRef(false);
  const graphRoutes = useMemo(() => contract ? routes(contract) : [], [contract]);
  const positions = useMemo(() => contract ? placeNodes(contract, graphRoutes.filter(({ kind }) => kind !== "retry")) : new Map<string, { x: number; y: number }>(), [contract, graphRoutes]);
  const proof = report.counterexamples[0];
  const playback = useTracePlayback(frame, proof?.calls.length ?? 0, setFrame);
  const id = selection ?? proof?.calls[frame - 1]?.step ?? contract?.start;

  useEffect(() => {
    const viewport = scroll.current;
    if (!fit || !viewport) return;
    const measure = () => setViewportWidth(viewport.clientWidth);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(viewport);
    return () => resize.disconnect();
  }, [fit]);

  useEffect(() => {
    if (fit || !follow.current || !scroll.current || !id) return;
    const point = positions.get(id);
    if (!point) return;
    const viewport = scroll.current;
    const outsideX = point.x < viewport.scrollLeft || point.x + nodeWidth > viewport.scrollLeft + viewport.clientWidth;
    const outsideY = point.y < viewport.scrollTop || point.y + nodeHeight > viewport.scrollTop + viewport.clientHeight;
    if (!outsideX && !outsideY) return;
    viewport.scrollTo({
      left: outsideX ? point.x - (viewport.clientWidth - nodeWidth) / 2 : viewport.scrollLeft,
      top: outsideY ? point.y - (viewport.clientHeight - nodeHeight) / 2 : viewport.scrollTop,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }, [fit, frame, id, positions, playback.playing]);

  function selectNode(name: string) {
    follow.current = true;
    playback.stop();
    select(name);
  }

  if (!contract) return <section className="panel" aria-labelledby="workflow-title">
    <SectionTitle id="workflow-title" title="Workflow" description="Portable reports can include an execution path. Full topology requires the original contract." />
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

  const recorded = recordedRoutes(contract, proof);
  const used = new Set(proof ? [contract.start, ...recorded.flatMap(({ step, to }) => [step, to])] : []);
  const pathEdges = new Set(recorded.map(({ edge }) => edge));
  const width = Math.max(...[...positions.values()].map(({ x }) => x)) + nodeWidth + inset;
  const height = Math.max(...[...positions.values()].map(({ y }) => y)) + nodeHeight + inset;
  const scale = fit && viewportWidth > 0 ? Math.min(1, viewportWidth / width, 380 / height) : 1;
  const selectedNode = id ?? contract.start;
  const step = Object.hasOwn(contract.steps, selectedNode) ? contract.steps[selectedNode] : undefined;
  const selectedCall = recorded[frame - 1];
  const reachedViolation = frame > 0 ? proof?.witness.proof.trace.steps[frame - 1]?.state.hasViolation : proof?.witness.proof.trace.initial.hasViolation;
  const callsAtNode = recorded.filter(({ step: called }) => called === id);

  return <section className="panel workflow-panel" aria-labelledby="workflow-title">
    <SectionTitle id="workflow-title" title="Workflow graph"
      description="The declared contract structure. Select a node to inspect its observation routes."
      action={<div className="graph-playback">
        <button className="button" type="button" aria-pressed={fit} onClick={() => {
          follow.current = fit;
          setViewportWidth(scroll.current?.clientWidth ?? 0);
          setFit(!fit);
        }}>Fit graph</button>
        {proof && proof.calls.length > 0 && <>
        <div className="graph-frame" aria-live="polite">
          <span className="mono muted">Step {frame} of {proof.calls.length}</span>
          {reachedViolation && <span className="graph-violation"><Icon name="alert" size={13} /> Violation reached</span>}
        </div>
        <button className="button playback-button" type="button" onClick={() => {
          follow.current = !playback.playing;
          select(undefined);
          playback.toggle();
        }}>
          {playback.playing ? "Pause trace" : "Play trace"}
        </button>
        </>}
      </div>}
    />
    <ul className="graph-legend" aria-label="Route legend">
      <li><i className="legend-line route-declared" />Declared route</li>
      <li><i className="legend-line route-exhausted" />Retry exhausted</li>
      {proof && <li><i className="legend-line" />Counterexample path</li>}
    </ul>
    <div className="graph-scroll" role="region" aria-label="Contract graph" tabIndex={0} ref={scroll}>
      <div className="graph-canvas" style={{ width, height, zoom: scale }}>
        <svg className="graph-edges" width={width} height={height} aria-hidden="true">
          <defs>
            <marker id="graph-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <polygon points="0 0, 7 3.5, 0 7" fill="var(--graph-route)" />
            </marker>
            <marker id="trace-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <polygon points="0 0, 7 3.5, 0 7" fill="var(--graph-witness)" />
            </marker>
          </defs>
          {graphRoutes.map((route) => {
            const { source, target, kind, observation } = route;
            const siblings = graphRoutes.filter((other) => other.source === source && other.target === target);
            const offset = (siblings.indexOf(route) - (siblings.length - 1) / 2) * Math.min(16, 58 / siblings.length);
            const { path, x, y } = drawRoute(positions.get(source)!, positions.get(target)!, route, offset);
            const key = routeKey(route);
            const drawn = pathEdges.has(key);
            const selected = selectedCall?.edge === key;
            const text = observation.length > 13 ? `${observation.slice(0, 12)}…` : observation;
            const label = kind === "forward" ? text : `${text} · ${kind === "retry" ? "retry" : "exhausted"}`;
            return <g key={key} className={selected ? "edge-selected" : drawn ? "edge-recorded" : undefined}>
              <title>{source} to {target} · {observation} ({kind})</title>
              <path d={path} stroke={drawn ? "var(--graph-witness)" : "var(--graph-route)"} strokeWidth={selected ? 3 : drawn ? 2 : 1.4}
                strokeDasharray={kind === "exhausted" ? "5 4" : undefined} fill="none"
                markerEnd={drawn ? "url(#trace-arrow)" : "url(#graph-arrow)"} />
              {selected && <path key={frame} className="edge-signal" d={path} pathLength="100" />}
              <text x={x} y={y} className="graph-edge-label" textAnchor="middle">{label}</text>
            </g>;
          })}
        </svg>
        {[...positions].map(([name, { x, y }]) => {
          const node = Object.hasOwn(contract.steps, name) ? contract.steps[name] : undefined;
          const kind = node ? node.reconciles ? "Reconcile" : node.compensates ? "Compensate" : node.retry ? "Write with retry" : "Write"
            : humanize(contract.terminals[name]);
          return <button className={`graph-node ${proof && used.has(name) ? "path-node" : ""} ${name === id ? "selected" : ""}`}
            type="button" title={`${humanize(name)} · ${kind}${node ? ` · ${node.tool}` : ""}`} aria-pressed={name === id} key={name} onClick={() => selectNode(name)}
            style={{ left: x, top: y, width: nodeWidth, height: nodeHeight }}>
            <span>{name === contract.start ? "Start · " : ""}{kind}</span>
            <strong>{humanize(name)}</strong>
            <small>{selectedCall?.step === name ? "Selected transition" : node ? node.tool : "Terminal"}</small>
          </button>;
        })}
      </div>
    </div>
    <div className="panel-body graph-detail">
      <div><h3>{humanize(selectedNode)}</h3>
        {step ? <DataRows empty="No step data." rows={[
          ["tool", <code>{step.tool}</code>],
          ...(step.operation ? [["operation", <code>{step.operation}</code>] as const] : []),
          ...(step.compensates ? [["compensates", <code>{step.compensates}</code>] as const] : []),
          ...(step.reconciles ? [["reconciles", <code>{step.reconciles}</code>] as const] : []),
          ...(step.retry ? [["retry", `${step.retry.key === "same" ? "Same key" : "Fresh key"} · at most ${step.retry.maxAttempts} attempts`] as const] : []),
        ]} /> : <p>Declared {humanize(contract.terminals[selectedNode]).toLowerCase()} terminal.</p>}
      </div>
      {step && <div><h3>Observation routes</h3>
        <DataRows empty="No outgoing routes." rows={[
          ...graphRoutes.filter(({ source }) => source === id).map(({ observation, target, kind }) =>
            [kind === "forward" ? observation : `${observation} · ${kind === "retry" ? "Retry" : "Retries exhausted"}`,
              kind === "retry" ? `Repeat this step (maximum ${step.retry!.maxAttempts} attempts)` :
                <button type="button" className="text-button" onClick={() => selectNode(target)}>{humanize(target)} <Icon name="arrow" size={13} /></button>] as const),
        ]} />
      </div>}
      {!!callsAtNode.length && <section className="graph-recorded" aria-labelledby="recorded-title">
        <h3 id="recorded-title">Recorded counterexample transitions</h3>
        <ul className="plain-list">{callsAtNode.map((call, index) => <li key={call.index}>
          <button type="button" className="text-button" onClick={() => openTrace(call.index)}
            aria-current={call.index === frame ? "step" : undefined}
           >
            {index === 0 ? "Inspect recorded transition" : `Inspect recorded transition ${call.index}`} <Icon name="arrow" size={13} />
          </button><p><code>Step {call.index} · </code><code>{call.transition}</code></p><p>{call.edge ? <><code>{call.observation}</code> → <code>{call.to}</code></>
            : <>No outgoing contract edge · <code>{call.to}</code></>}</p>
        </li>)}</ul>
      </section>}
    </div>
  </section>;
}
