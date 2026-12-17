import { useState } from "react";
import { Inspector, initialFrame } from "./Inspector.tsx";
import { AnalysisContext, FindingLead, Metrics } from "./Overview.tsx";
import type { LocalRun, PlaygroundState } from "./playground.ts";
import { RunComparison } from "./RunComparison.tsx";
import { Icon } from "./ui.tsx";

export type DemoStep = "finding" | "trace" | "guarantee" | "comparison";

const steps: Record<DemoStep, string> = {
  finding: "Find the failure", trace: "Inspect the witness", guarantee: "Change the guarantee", comparison: "Compare results",
};

export function VoucherDemo({ model, step, go, openPlayground }: {
  model: PlaygroundState; step: DemoStep; go: (step: DemoStep) => void; openPlayground: () => void;
}) {
  const [frame, setFrame] = useState(0);
  const unsafe = model.baseline ?? model.latest;
  const latest = model.latest;
  const contract: LocalRun["contract"] = JSON.parse(model.draft);
  const tool = contract.tools.issueVoucher;
  const guarantee = tool.kind === "write" ? tool.deduplication : "absent";
  const current = !unsafe ? "finding" : step === "comparison" && latest === unsafe ? "guarantee" : step;
  const run = (next: DemoStep) => void model.run(() => go(next));
  const canCompare = current === "comparison" && latest && latest !== unsafe;

  function inspect(result: LocalRun) {
    setFrame(initialFrame(result.report, result.contract));
    go("trace");
  }

  function changeGuarantee(value: "absent" | "guaranteed") {
    if (tool.kind !== "write") return;
    const tools = { ...contract.tools, issueVoucher: { ...tool, deduplication: value } };
    model.editValidated(JSON.stringify({ ...contract, tools }, null, 2) + "\n");
  }

  return <div className="product-stack judge-demo">
    <header className="page-title">
      <h1>Voucher demo</h1>
      <p>Follow a failed retry, then change one declared guarantee and run the model again.</p>
    </header>
    <ol className="demo-steps" aria-label="Demo steps">
      {Object.entries(steps).map(([id, label]) => <li key={id} aria-current={current === id ? "step" : undefined}>{label}</li>)}
    </ol>
    {!unsafe && <>
      <p className="panel-text">Run the voucher contract with same-key retries and no provider deduplication.</p>
      {!model.busy && <div><button type="button" className="button primary-button" onClick={() => run("finding")}>Analyze unsafe example</button></div>}
    </>}
    {unsafe && current === "finding" && <>
      <FindingLead report={unsafe.report} openTrace={() => inspect(unsafe)} />
      <Metrics report={unsafe.report} />
    </>}
    {unsafe && current === "trace" && <>
      <p className="demo-note">The controller sees a timeout. The external world shows the first voucher was already issued. Play the recorded trace to see what the retry changes.</p>
      <Inspector report={unsafe.report} frame={frame} setFrame={setFrame} expanded />
      <div><button type="button" className="button primary-button" onClick={() => {
        model.setBaseline(unsafe);
        go("guarantee");
      }}>Pin unsafe baseline and continue <Icon name="arrow" size={16} /></button></div>
    </>}
    {unsafe && current === "guarantee" && <section className="panel demo-policy" aria-labelledby="demo-policy">
      <h2 id="demo-policy">Change the provider assumption</h2>
      <p>The unsafe run is pinned. Keep the same request key and change deduplication from Absent to Guaranteed.</p>
      <label htmlFor="demo-deduplication">Declared provider deduplication</label>
      <select id="demo-deduplication" value={guarantee} disabled={model.busy} onChange={(event) =>
        changeGuarantee(event.target.value === "guaranteed" ? "guaranteed" : "absent")}>
        <option value="absent">Absent</option>
        <option value="guaranteed">Guaranteed</option>
      </select>
      <p className="subtle">This tells the model what to assume. Verify the guarantee separately with the actual provider.</p>
      <div><button type="button" className="button primary-button" disabled={guarantee !== "guaranteed" || model.busy}
        onClick={() => run("comparison")}>Analyze revised model</button></div>
    </section>}
    {canCompare && <>
      <Metrics report={latest.report} />
      <RunComparison baseline={unsafe} latest={latest} />
      <AnalysisContext report={latest.report} />
    </>}
    <div className="action-row">
      {model.busy && <button type="button" className="button" onClick={() => model.cancel()}>Cancel analysis</button>}
      <button type="button" className="text-button" onClick={openPlayground}>Open full Playground <Icon name="arrow" size={16} /></button>
    </div>
    <p className="subtle" role="status">{model.message}</p>
  </div>;
}
