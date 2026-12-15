import { Component, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { PortableReport } from "../../src/report.ts";
import { BRAND, EXAMPLES, VARIANTS, exampleRun } from "./examples.ts";
import type { ExampleId, Variant } from "./examples.ts";
import { Icon, humanize } from "./ui.tsx";
import { AnalysisContext, Findings, Metrics, Reachability } from "./Overview.tsx";
import { Inspector, initialFrame } from "./Inspector.tsx";
import { Workflow } from "./Workflow.tsx";
import { Comparison } from "./Comparison.tsx";
import { ImportDialog } from "./ImportDialog.tsx";
import "./styles.css";

type Selection = { source: "example"; id: ExampleId; variant: Variant } | { source: "import" };
const exampleIds = Object.keys(EXAMPLES) as ExampleId[];
const pages = ["Overview", "Workflow", "Counterexample", "Compare"] as const;
const pageIcons = { Overview: "grid", Workflow: "graph", Counterexample: "terminal", Compare: "compare" } as const;
type Page = typeof pages[number];

function App() {
  const [selection, setSelection] = useState<Selection>({ source: "example", id: "voucher", variant: "unsafe" });
  const [imported, setImported] = useState<{ report: PortableReport; filename: string }>();
  const [page, setPage] = useState<Page>("Overview");
  const [modal, setModal] = useState(false);
  const [frame, setFrame] = useState(() => {
    const run = exampleRun("voucher", "unsafe");
    return initialFrame(run.report, run.contract);
  });

  const run = selection.source === "example" ? exampleRun(selection.id, selection.variant) : undefined;
  const report = run?.report ?? imported!.report;
  const example = run ? EXAMPLES[run.id] : undefined;
  const title = example?.title ?? report.contract.id;
  const hash = report.contract.canonicalHash;
  useEffect(() => { document.title = `${title} | ${BRAND}`; }, [title]);

  function chooseExample(id: ExampleId, variant: Variant, target: Page = "Overview") {
    const picked = exampleRun(id, variant);
    setSelection({ source: "example", id, variant });
    setFrame(initialFrame(picked.report, picked.contract));
    setPage(target);
    window.scrollTo(0, 0);
  }

  function chooseImport(entry: { report: PortableReport; filename: string }) {
    setImported(entry);
    setSelection({ source: "import" });
    setFrame(initialFrame(entry.report));
    setPage("Overview");
    setModal(false);
    window.scrollTo(0, 0);
  }

  function openTrace(index: number) {
    setFrame(index);
    setPage("Counterexample");
  }

  return <>
    <a className="skip-link" href="#analysis">Skip to analysis</a>
    <header className="topbar">
      <div className="brand"><span className="brand-mark"><Icon name="activity" size={20} /></span><span>{BRAND}</span></div>
      <span className="topbar-divider" aria-hidden="true" /><span className="topbar-caption">Reliability console</span>
      <div className="topbar-actions">
        <span className="local-pill"><i />Local workspace</span>
        <button type="button" className="button primary-button" onClick={() => setModal(true)}><Icon name="upload" size={16} />Import report</button>
      </div>
    </header>
    <div className="workspace">
      <aside className="sidebar">
        <nav aria-label="Example workflows">
          <h2>Example workflows</h2>
          <div className="workflow-list">{exampleIds.map((id) =>
            <button type="button" key={id} aria-current={run?.id === id ? "true" : undefined}
              className={run?.id === id ? "selected" : ""} onClick={() => chooseExample(id, "unsafe")}>
              <Icon name={id} size={17} /><span>{EXAMPLES[id].title}</span>
            </button>)}</div>
        </nav>
        {imported && <div className="imported-nav">
          <h2>Imported report</h2>
          <button type="button" className={selection.source === "import" ? "selected" : ""}
            aria-current={selection.source === "import" ? "true" : undefined} onClick={() => chooseImport(imported)}>
            <Icon name="file" size={17} /><span>{imported.report.contract.id}</span>
          </button>
        </div>}
        <div className="sidebar-footer">
          <span className="sidebar-status"><i />Offline viewer</span>
          <p>Analyzed in the CLI. Inspected here.</p>
        </div>
      </aside>
      <main id="analysis" className="main-content" tabIndex={-1}>
        <div className="page-intro">
          <div className="page-title">
            <div className="run-source"><Icon name={run?.id ?? "file"} size={16} />{run ? "Example analysis" : "Local report"}</div>
            <h1>{title}</h1>
            <p>{example?.summary ?? "Viewing the findings and witness recorded in the selected file."}</p>
          </div>
          {run && <div className="variant-control" role="group" aria-label="Policy variant">
            {VARIANTS.map((variant) => <button type="button" key={variant} aria-pressed={run.variant === variant}
              onClick={() => chooseExample(run.id, variant, page)}>{humanize(variant)}</button>)}
          </div>}
        </div>
        <details className="contract-meta">
          <summary><span><code>{report.contract.id}</code><span className="meta-sep">/</span><span>Report v{report.reportVersion}</span></span>
            <code title={hash}>{hash.slice(0, 10)}</code></summary>
          <div><span>Contract hash</span> <code>{hash}</code>
            <span>Versions</span><code>Analyzer {report.versions.analyzer} · Interpreter {report.versions.interpreter}</code>
            {selection.source === "import" && <><span>Local file</span><code>{imported?.filename}</code></>}
          </div>
        </details>
        {selection.source === "import" && <p className="import-notice" role="status">
          This verdict comes from the imported report. The viewer checked format and consistency. Use the CLI to reproduce the analysis.</p>}
        <nav className="page-tabs" aria-label="Analysis views">
          {pages.filter((tab) => tab !== "Compare" || run).map((tab) => <button key={tab} type="button"
            aria-current={page === tab ? "page" : undefined} onClick={() => setPage(tab)}>
            <Icon name={pageIcons[tab]} size={16} />{tab}
          </button>)}
        </nav>
        <div className="page-panels">
          {page === "Overview" && <>
            <Metrics report={report} />
            <Inspector key={hash} report={report} frame={frame} setFrame={setFrame} />
            <div className="overview-grid"><Findings report={report} /><Reachability report={report} /></div>
            <AnalysisContext report={report} />
          </>}
          {page === "Workflow" && <Workflow key={hash} contract={run?.contract} report={report} frame={frame} openTrace={openTrace} />}
          {page === "Counterexample" && <Inspector key={hash} report={report} frame={frame} setFrame={setFrame} expanded />}
          {page === "Compare" && run && <Comparison example={run.id} open={(variant) => chooseExample(run.id, variant)} />}
        </div>
      </main>
    </div>
    {modal && <ImportDialog onClose={() => setModal(false)} onImport={(result, filename) => chooseImport({ report: result, filename })} />}
  </>;
}

class DashboardError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="startup-error">
      <h1>The dashboard could not open this view</h1>
      <p>Reload the dashboard or verify the report with <code>node src/cli.ts validate --report FILE</code>.</p>
      <button type="button" className="button primary-button" onClick={() => location.reload()}>Reload dashboard</button>
    </main>;
  }
}

createRoot(document.getElementById("root")!).render(<DashboardError><App /></DashboardError>);
