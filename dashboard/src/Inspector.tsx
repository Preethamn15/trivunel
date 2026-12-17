import type { ContractV1 } from "../../src/contract-schema.ts";
import type { PortableReport } from "../../src/report.ts";
import { DataRows, EmptyState, Icon, SectionTitle, humanize, ruleName } from "./ui.tsx";

import { useTracePlayback } from "./TracePlayback.tsx";

type Counterexample = PortableReport["counterexamples"][number];
type Trace = Counterexample["witness"]["proof"]["trace"];
type Snapshot = Trace["initial"];

export function initialFrame(report: PortableReport, contract?: ContractV1): number {
  const proof = report.counterexamples[0];
  if (!proof) return 0;
  if (contract) {
    const index = proof.calls.findIndex(({ dispatch, tool, outcome }) => {
      const definition = contract.tools[tool];
      if (dispatch !== "write" || definition.kind !== "write") return false;
      const selected = definition.outcomes.find(({ id }) => id === outcome);
      return selected?.apply === true && definition.outcomes.some(({ observe, apply }) => observe === selected.observe && !apply);
    });
    if (index !== -1) return index + 1;
  }
  return proof.calls.length;
}

export function factChanges(before: Snapshot, after: Snapshot) {
  return (["facts", "history"] as const).flatMap((kind) =>
    Object.entries(after.world[kind]).filter(([name, value]) => before.world[kind][name] !== value)
      .map(([name, value]) => ({ kind, name, previous: before.world[kind][name], value })));
}

function positionLabel(state: Snapshot): string {
  const position = state.controller.position;
  if (position.kind === "step" || position.kind === "terminal") return position.id;
  if (position.kind === "blocked") return `${position.step} · blocked`;
  return `${position.diagnostic.step} · incomplete`;
}

function FrameFacts({ state, call, previous }: {
  state: Snapshot; call?: Counterexample["calls"][number]; previous?: Snapshot;
}) {
  const changes = previous ? factChanges(previous, state) : [];
  const repeatedEffect = call?.operation && previous?.world.appliedOperations.includes(call.operation) &&
    changes.some(({ kind, previous: old, value }) => kind === "history" && Number(value) > Number(old));
  const newRequest = previous ? state.world.appliedRequests.some((key) => !previous.world.appliedRequests.includes(key)) : false;

  return <>
    <div className="state-pair">
      <section className="state-card controller" aria-labelledby="controller-heading">
        <h3 id="controller-heading"><Icon name="terminal" size={15} />Controller observation</h3>
        <p className="observation"><code>{state.controller.observation}</code></p>
        <p className="state-position">Position <code>{positionLabel(state)}</code></p>
      </section>
      <section className="state-card external" aria-labelledby="world-heading">
        <h3 id="world-heading"><Icon name="world" size={15} />External world</h3>
        {call?.outcome && <p className="call-outcome">Modeled outcome <code>{call.outcome}</code></p>}
        {repeatedEffect && <p className="repeat-effect"><Icon name="alert" size={14} />Duplicate external effect</p>}
        {changes.length > 0
          ? <dl className="effect-list">{changes.map(({ kind, name, previous: old, value }) =>
            <div key={name}><dt><code>{name}</code><span>{kind === "history" ? "Historical" : "Current"}</span></dt>
              <dd><code>{String(old)}</code><Icon name="arrow" size={12} /><strong>{String(value)}</strong></dd></div>)}</dl>
          : <p className="state-message">{previous ? "No current or historical fact changed." : "External state before any tool call."}</p>}
        {newRequest && <p className="call-outcome">A request was added to the applied ledger.</p>}
        {call?.dispatch === "probe" && <p className="call-outcome">This transition is a read-only probe.</p>}
      </section>
    </div>
    <details className="snapshot-details">
      <summary>Inspect full state</summary>
      <div className="state-extra">
        <div><h4>Tool call</h4>
          {call ? <DataRows empty="No call." rows={[
            ["tool", <code>{call.tool}</code>], ["dispatch", call.dispatch],
            ...(call.operation ? [["operation", <code>{call.operation}</code>] as const] : []),
            ...(call.compensates ? [["compensates", <code>{call.compensates}</code>] as const] : []),
            ...(call.reconciles ? [["reconciles", <code>{call.reconciles}</code>] as const] : []),
          ]} /> : <p className="subtle">No call in this snapshot.</p>}
          <h4>Operation attempts</h4><DataRows rows={Object.entries(state.controller.operationAttempts)} empty="No operations attempted." />
          <h4>Remaining fault budgets</h4><DataRows rows={Object.entries(state.remainingFaults)} empty="No fault budgets declared." />
        </div>
        <div><h4>Current facts</h4><DataRows rows={Object.entries(state.world.facts).map(([key, value]) => [key, String(value)])} empty="No current facts." />
          <h4>Historical facts</h4><DataRows rows={Object.entries(state.world.history)} empty="No historical counters." />
          <h4>Applied operations</h4>
          {state.world.appliedOperations.length ? <ul className="plain-list">{state.world.appliedOperations.map((item) => <li key={item}><code>{item}</code></li>)}</ul>
            : <p className="subtle">No operation applied.</p>}
          <h4>Applied request keys</h4>
          {state.world.appliedRequests.length ? <ul className="plain-list">{state.world.appliedRequests.map((item) => <li key={item}><code>{item}</code></li>)}</ul>
            : <p className="subtle">No requests recorded.</p>}
        </div>
      </div>
    </details>
  </>;
}

export function Inspector({ report, frame, setFrame, expanded = false }: {
  report: PortableReport; frame: number; setFrame: (frame: number) => void; expanded?: boolean;
}) {
  const proof = report.counterexamples[0];
  const playback = useTracePlayback(frame, proof?.calls.length ?? 0, setFrame);
  function selectFrame(index: number) {
    playback.stop();
    setFrame(index);
  }
  if (!proof) return <section className="panel" aria-labelledby="trace-title">
    <SectionTitle id="trace-title" title="Counterexample" />
    <EmptyState title="No counterexample in this report" detail={report.coverage.complete
      ? "The bounded search found no failing path under the reported assumptions."
      : "The admitted search found no failing path before exploration stopped."} />
  </section>;
  const { witness, calls, assumptionWorld } = proof;
  const { trace, invariant, basis } = witness.proof;
  const selected = trace.steps[frame - 1]?.state ?? trace.initial;
  const previous = frame > 0 ? trace.steps[frame - 2]?.state ?? trace.initial : undefined;
  const call = calls[frame - 1];
  const assumptions = report.assumptionWorlds.find(({ id }) => id === assumptionWorld)?.guarantees ?? {};
  const count = trace.steps.length;
  const firstViolation = [trace.initial, ...trace.steps.map(({ state }) => state)].findIndex(({ hasViolation }) => hasViolation);
  const selectedStatus = !selected.hasViolation ? "No violation reached in this prefix"
    : frame === firstViolation ? "Violation reached" : "Earlier violation remains on this path";
  const other = report.findings.length - 1;

  return <section className="panel trace-panel" aria-labelledby="trace-title">
    <SectionTitle id="trace-title" title="Counterexample"
      description="Follow the failing path one modeled transition at a time."
      action={<span className="quiet-badge"><Icon name="graph" size={14} />{count} {count === 1 ? "transition" : "transitions"}</span>} />
    <div className="trace-layout">
      <ol className="trace-steps" aria-label="Execution timeline">
        {[null, ...calls].map((step, index) => <li key={index}>
          <button type="button" onClick={() => selectFrame(index)} aria-current={frame === index ? "step" : undefined}
            className={frame === index ? "selected" : ""}>
            <span className="step-index">{String(index).padStart(2, "0")}</span>
            <span className="step-text"><strong>{step ? humanize(step.tool) : "Initial state"}</strong>
              <small>{step ? trace.steps[index - 1].state.controller.observation : "Before dispatch"}</small>
              {index === firstViolation && <small className="first-violation">First violation</small>}</span>
            {frame === index && <Icon name="right" size={13} />}
          </button>
        </li>)}
      </ol>
      <div className="trace-detail">
        <div className="trace-toolbar">
          <div><span className="mono muted" aria-live="polite">Step {frame} of {count}</span>
            <h3>{call ? humanize(call.tool) : "Initial state"}</h3></div>
          <div className="step-actions">
            {expanded && count > 0 && <button type="button" className="button playback-button" onClick={playback.toggle}>
              {playback.playing ? "Pause trace" : "Play trace"}
            </button>}
            <button type="button" className="icon-button" aria-label="Previous transition" disabled={frame === 0} onClick={() => selectFrame(frame - 1)}><Icon name="left" size={16} /></button>
            <button type="button" className="icon-button" aria-label="Next transition" disabled={frame === count} onClick={() => selectFrame(frame + 1)}><Icon name="right" size={16} /></button>
          </div>
        </div>
        <p className={selected.hasViolation ? "frame-status frame-violation" : "frame-status"} aria-live="polite">
          <strong>Selected step</strong> <span>{selectedStatus}</span>
        </p>
        <FrameFacts state={selected} call={call} previous={previous} />
      </div>
    </div>
    <div className="trace-rule">
      <Icon name="alert" size={16} /><div><strong>{ruleName(invariant)}</strong>
        <span>Witness finding in <code>{assumptionWorld}</code> · first violation at step {firstViolation}
          {other > 0 && ` · ${other} additional ${other === 1 ? "finding has a summary only" : "findings have summaries only"}`}</span></div>
    </div>
    {expanded && <details className="context-details" open>
      <summary>Counterexample assumptions</summary>
      <p>The witness uses {basis === "modeled-alternative" ? "one modeled provider alternative" : "the declared contract guarantees"}.</p>
      <DataRows rows={Object.entries(assumptions).map(([key, value]) => [key, humanize(value)])}
        empty="This world adds no alternatives to the declared guarantees." />
    </details>}
  </section>;
}
