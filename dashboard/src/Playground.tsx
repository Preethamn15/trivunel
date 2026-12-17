import { useDeferredValue, useId, useMemo, useState } from "react";
import { CONTRACT_LIMITS } from "../../src/contract-schema.ts";
import type { ContractV1 } from "../../src/contract-schema.ts";
import { EXAMPLES } from "./examples.ts";
import type { ExampleId } from "./examples.ts";
import { validateDraft } from "./playground.ts";
import type { LocalRun, PlaygroundState } from "./playground.ts";
import { Icon, SectionTitle } from "./ui.tsx";

type Retry = NonNullable<ContractV1["steps"][string]["retry"]>;
type Deduplication = Extract<ContractV1["tools"][string], { kind: "write" }>["deduplication"];

function voucherPolicy(contract: ContractV1) {
  const step = contract.steps.issue;
  const tool = contract.tools.issueVoucher;
  if (step?.tool !== "issueVoucher" || !step.retry || tool?.kind !== "write" ||
      !tool.effects.some(([action, fact, value]) => action === "add" && fact === "issued" && value === 1) ||
      Object.values(contract.steps).some((other) => other !== step && other.tool === step.tool)) return;
  return { tool, retry: step.retry };
}

function Guidance({ contract, model, upToDate }: { contract?: ContractV1; model: PlaygroundState; upToDate: boolean }) {
  const guide = contract && voucherPolicy(contract);
  const id = useId();
  function apply(patch: Partial<Pick<Retry, "maxAttempts" | "key"> & { deduplication: Deduplication }>) {
    // Resolve targets against the exact current draft before updating it.
    const checked = validateDraft(model.draft);
    if (!checked.ok) return;
    const current = voucherPolicy(checked.contract);
    if (!current) return;
    const { deduplication, ...retryChanges } = patch;
    const edited: ContractV1 = {
      ...checked.contract,
      tools: { ...checked.contract.tools, issueVoucher: { ...current.tool, deduplication: deduplication ?? current.tool.deduplication } },
      steps: { ...checked.contract.steps, issue: { ...checked.contract.steps.issue, retry: { ...current.retry, ...retryChanges } } },
    };
    model.editValidated(`${JSON.stringify(edited, null, 2)}\n`);
  }

  return <section className="panel play-side-panel" aria-labelledby={id}>
    <SectionTitle id={id} title="Voucher retry controls" />
    <div className="panel-body">
      <fieldset className="guide-fields" disabled={!guide || !upToDate || model.busy}
        aria-label="Voucher retry policy" aria-describedby={`${id}-availability`}>
        <div>
          <label htmlFor={`${id}-attempts`}>Maximum attempts</label>
          <select id={`${id}-attempts`} value={guide?.retry.maxAttempts ?? ""} aria-describedby={`${id}-attempts-help`}
            onChange={(event) => apply({ maxAttempts: Number(event.target.value) })}>
            {!guide && <option value="">Unavailable</option>}
            {Array.from({ length: CONTRACT_LIMITS.attempts }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
          </select>
          <small id={`${id}-attempts-help`}>Includes the initial attempt.</small>
        </div>
        <div>
          <label htmlFor={`${id}-key`}>Request key</label>
          <select id={`${id}-key`} value={guide?.retry.key ?? ""} onChange={(event) => apply({ key: event.target.value as Retry["key"] })}>
            {!guide && <option value="">Unavailable</option>}
            <option value="same">Same key</option><option value="fresh">Fresh key</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-deduplication`}>Declared provider deduplication</label>
          <select id={`${id}-deduplication`} value={guide?.tool.deduplication ?? ""}
            onChange={(event) => apply({ deduplication: event.target.value as Deduplication })}>
            {!guide && <option value="">Unavailable</option>}
            <option value="absent">Absent</option><option value="guaranteed">Guaranteed</option><option value="unknown">Unknown</option>
          </select>
        </div>
      </fieldset>
      <p className="subtle guide-note" id={`${id}-availability`}>{!upToDate ? "Checking the current draft…"
        : !guide ? "These controls need a valid voucher draft with a dedicated issuance retry step. Use the JSON editor or reset the example."
        : "The controls apply to the issueVoucher tool and its retry step."}</p>
      <p className="subtle guide-note">Guided changes update and format the JSON. Declaring a guarantee changes the model.
        Verify the actual provider separately.</p>
    </div>
  </section>;
}

export function Playground({ model, onComplete, openLatest }: {
  model: PlaygroundState; onComplete: (run: LocalRun) => void; openLatest: () => void;
}) {
  const [selected, setSelected] = useState(model.example);
  const deferred = useDeferredValue(model.draft);
  const checked = useMemo(() => validateDraft(deferred), [deferred]);
  const contract = checked.ok && deferred === model.draft ? checked.contract : undefined;
  return <div className="product-stack">
    <div className="page-title">
      <h1>Playground</h1>
      <p>Edit a v1 contract, run bounded analysis in this browser, and inspect the modeled results.</p>
    </div>
    <div className="play-layout">
      <section className="panel editor-panel" aria-labelledby="draft-title">
        <SectionTitle id="draft-title" title="Contract editor" description="Export the analyzed contract to keep an exact copy." />
        <div className="editor-toolbar">
          <label htmlFor="example-contract">Example contract</label>
          <select id="example-contract" value={selected} onChange={(event) => setSelected(event.target.value as ExampleId)}>
            {Object.entries(EXAMPLES).map(([id, example]) => <option key={id} value={id}>{example.title}</option>)}
          </select>
          <button type="button" className="button" onClick={() => model.load(selected)}>Load example</button>
          <button type="button" className="text-button" onClick={() => { if (model.reset()) setSelected(model.example); }}>Reset to example</button>
        </div>
        <div className="editor-heading">
          <label className="editor-label" htmlFor="contract-json">Contract JSON</label>
          <span>Draft in memory</span>
        </div>
        <textarea id="contract-json" className="json-editor" value={model.draft} onChange={(event) => model.edit(event.target.value)}
          aria-invalid={model.diagnostics.length > 0 || undefined}
          aria-describedby={model.diagnostics.length > 0 ? "draft-diagnostics" : undefined}
          spellCheck={false} autoCapitalize="off" autoComplete="off" autoCorrect="off" wrap="off" />
        <div className="editor-footer">
          <div className="action-row">
            <button type="button" className="button" disabled={model.busy} onClick={model.validate}>Validate</button>
            <button type="button" className="button primary-button" disabled={model.busy} onClick={() => void model.run(onComplete)}>
              <Icon name="activity" size={16} />Analyze</button>
            {model.busy && <button type="button" className="button" onClick={() => model.cancel()}>Cancel analysis</button>}
          </div>
          <p className={`editor-status${model.diagnostics.length ? " has-errors" : ""}`} role="status">{model.message}</p>
          {model.diagnostics.length > 0 && <ul className="diagnostic-list" id="draft-diagnostics" aria-label="Contract diagnostics">
            {model.diagnostics.slice(0, 20).map(({ path, message, code, offset }, index) =>
              <li key={index}><code>{path || "/"}</code><span> {message} </span><small>{code}{offset !== undefined && ` · offset ${offset}`}</small></li>)}
            {model.diagnostics.length > 20 && <li>Showing 20 of {model.diagnostics.length} diagnostics.</li>}
          </ul>}
        </div>
      </section>
      <div className="play-side">
        {model.example === "voucher" && <Guidance contract={contract} model={model} upToDate={deferred === model.draft} />}
        <section className="panel play-side-panel" aria-labelledby="limits-title">
          <SectionTitle id="limits-title" title="Run settings" />
          <div className="panel-body">
            <p className="subtle">{contract ? `Up to ${contract.bounds.maxStates.toLocaleString("en-US")} states and ${contract.bounds.maxTransitions} transitions per path.`
              : "Effective bounds are available for a valid draft."}</p>
            <label className="check-label"><input type="checkbox" checked={model.requireCompletion}
              onChange={(event) => model.changeCompletion(event.target.checked)} />Require violation-free completion in every world</label>
            <p className="subtle">This affects the gate. Safety and completion are reported separately.</p>
          </div>
        </section>
        {model.latest && <section className="panel play-side-panel" aria-labelledby="previous-title">
          <SectionTitle id="previous-title" title="Last completed analysis" />
          <div className="panel-body">
            <p className="subtle">{model.stale ? "Stale result. The draft or run settings have changed." : "Saved for the last submitted revision."}</p>
            <button className="button" type="button" onClick={openLatest}>View saved result</button>
          </div>
        </section>}
      </div>
    </div>
  </div>;
}
