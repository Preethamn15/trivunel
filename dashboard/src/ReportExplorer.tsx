import type { PortableReport } from "../../src/report.ts";
import { EXAMPLES, VARIANTS } from "./examples.ts";
import type { ExampleRun, Variant } from "./examples.ts";
import { AnalysisContext, FindingLead, Findings, Metrics, Reachability, reportHeadline } from "./Overview.tsx";
import { Inspector } from "./Inspector.tsx";
import { Workflow } from "./Workflow.tsx";
import { Comparison } from "./Comparison.tsx";
import { RunComparison } from "./RunComparison.tsx";
import { downloadJson } from "./playground.ts";
import type { LocalRun } from "./playground.ts";
import { Icon, humanize } from "./ui.tsx";

const tabs = { Overview: "grid", Workflow: "graph", Counterexample: "terminal", Compare: "compare" } as const;
export type ReportPage = keyof typeof tabs;

export function ReportExplorer({ report, example, local, baseline, importedName, stale, frame, setFrame, page, setPage, chooseVariant,
  returnToEditor, editExample, pin }: {
  report: PortableReport; example?: ExampleRun; local?: LocalRun; baseline?: LocalRun; importedName?: string; stale: boolean;
  frame: number; setFrame: (frame: number) => void; page: ReportPage; setPage: (page: ReportPage) => void;
  chooseVariant: (variant: Variant, page: ReportPage) => void; returnToEditor: () => void; editExample: () => void; pin: () => void;
}) {
  const metadata = example && EXAMPLES[example.id];
  const contract = example?.contract ?? local?.contract;
  const title = metadata?.title ?? report.contract.id;
  const hash = report.contract.canonicalHash;
  const overview = page === "Overview";
  const boundedPass = report.verdict === "pass-within-bounds";
  const unverified = importedName !== undefined;

  function openTrace(index: number) {
    setFrame(index);
    setPage("Counterexample");
  }

  return <>
    <div className="page-intro">
      <div className="page-title">
        <div className="run-source"><Icon name={example?.id ?? "file"} size={16} />
          {example ? "Example analysis" : local ? "Browser analysis" : "Imported report · Unverified"}</div>
        <h1>{overview ? (unverified ? `Reported result · ${reportHeadline(report)}` : reportHeadline(report)) : title}</h1>
        {overview && <h2 className="report-context">{title}</h2>}
        <p>{metadata?.summary ?? (local ? "Generated locally from the exact submitted contract and settings." :
          "Viewing the findings and witness recorded in the selected file.")}</p>
      </div>
      {example && <div className="variant-control" role="group" aria-label="Policy variant">
        {VARIANTS.map((variant) => <button type="button" key={variant} aria-pressed={example.variant === variant}
          onClick={() => chooseVariant(variant, page)}>{humanize(variant)}</button>)}
      </div>}
    </div>
    {unverified && <p className="import-notice" role="status">
      <strong>Unverified report.</strong> This verdict comes from the imported report. Structural and internal consistency checks passed.
      Semantic verification requires the original contract. Reproduce the full analysis with matching versions, effective bounds and completion settings.
      Witness replay verifies only the recorded path.</p>}
    {overview && !boundedPass && <FindingLead report={report} headlineShown unverified={unverified} openTrace={() => openTrace(report.counterexamples[0].calls.length)} />}
    <details className="contract-meta">
      <summary><span><code>{report.contract.id}</code><span className="meta-sep">/</span><span>Report v{report.reportVersion}</span></span>
        <code title={hash}>{hash.slice(0, 10)}</code></summary>
      <div><span>Contract hash</span> <code>{hash}</code>
        <span>Versions</span><code>Analyzer {report.versions.analyzer} · Interpreter {report.versions.interpreter}</code>
        {unverified && <><span>Local file</span><code>{importedName}</code></>}
      </div>
    </details>
    {example && <div className="result-tools"><div className="action-row">
      <button type="button" className="button" onClick={editExample}>Edit this contract <Icon name="arrow" size={14} /></button>
    </div></div>}
    {local && <div className="result-tools">
      {stale && <p className="stale-note" role="status">Stale result. The current editor draft or run settings differ from this analyzed revision.</p>}
      <div className="action-row">
        <button type="button" className="button" onClick={returnToEditor}><Icon name="left" size={14} />Return to editor</button>
        <button type="button" className="button" onClick={pin} disabled={baseline === local}>
          {baseline === local ? "Baseline pinned" : baseline ? "Replace baseline" : "Pin as baseline"}</button>
        <button type="button" className="button report-secondary" onClick={() => downloadJson("analysis.json", local.reportText)}>Export report</button>
        <button type="button" className="button report-secondary" onClick={() => downloadJson("contract.json", local.contractText)}>Export analyzed contract</button>
        {local.witnessText && <button type="button" className="button report-secondary"
          onClick={() => downloadJson("counterexample.json", local.witnessText!)}>Export counterexample</button>}
      </div>
    </div>}
    <nav className="page-tabs" aria-label="Analysis views">
      {(Object.keys(tabs) as ReportPage[]).filter((tab) => tab !== "Compare" || example || local).map((tab) =>
        <button key={tab} type="button" aria-current={page === tab ? "page" : undefined} onClick={() => setPage(tab)}>
          <Icon name={tabs[tab]} size={16} />{tab}
        </button>)}
    </nav>
    <div className={`page-panels${page === "Overview" ? " overview" : ""}`}>
      {page === "Overview" && <>
        <Metrics key={`metrics-${hash}`} report={report} unverified={unverified} />
        {boundedPass ? <AnalysisContext report={report} unverified={unverified} /> : <Inspector key={hash} report={report} frame={frame} setFrame={setFrame} />}
        <div className="overview-grid"><Findings report={report} unverified={unverified} /><Reachability report={report} unverified={unverified} /></div>
        {!boundedPass && <AnalysisContext report={report} unverified={unverified} />}
      </>}
      {page === "Workflow" && <Workflow key={hash} contract={contract} report={report} frame={frame} setFrame={setFrame} openTrace={openTrace} />}
      {page === "Counterexample" && <Inspector key={hash} report={report} frame={frame} setFrame={setFrame} expanded />}
      {page === "Compare" && (example ? <Comparison example={example.id} open={(variant) => chooseVariant(variant, "Overview")} />
        : local && <RunComparison baseline={baseline} latest={local} />)}
    </div>
  </>;
}
