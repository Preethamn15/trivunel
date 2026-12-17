import { Component, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { PortableReport } from "../../src/report.ts";
import { BRAND, EXAMPLES, exampleRun } from "./examples.ts";
import type { ExampleId, Variant } from "./examples.ts";
import { Icon } from "./ui.tsx";
import { initialFrame } from "./Inspector.tsx";
import { ImportDialog } from "./ImportDialog.tsx";
import { Home, Integrations, Documentation } from "./Guide.tsx";
import { Playground } from "./Playground.tsx";
import { usePlayground } from "./playground.ts";
import type { LocalRun } from "./playground.ts";
import { ReportExplorer } from "./ReportExplorer.tsx";
import type { ReportPage } from "./ReportExplorer.tsx";
import "./styles.css";

type Selection = { source: "example"; id: ExampleId; variant: Variant } | { source: "import" | "local" };
const exampleIds = Object.keys(EXAMPLES) as ExampleId[];
const screens = {
  home: ["Home", "grid"],
  playground: ["Playground", "activity"],
  report: ["Report explorer", "file"],
  integrations: ["Integrations", "terminal"],
  documentation: ["Documentation", "question"],
} as const;
const screenIds = Object.keys(screens) as Screen[];
type Screen = keyof typeof screens;
type Imported = { report: PortableReport; filename: string };

function App() {
  const model = usePlayground();
  const [screen, setScreen] = useState<Screen>("home");
  const [selection, setSelection] = useState<Selection>({ source: "example", id: "voucher", variant: "unsafe" });
  const [imported, setImported] = useState<Imported>();
  const [page, setPage] = useState<ReportPage>("Overview");
  const [modal, setModal] = useState(false);
  const [frame, setFrame] = useState(0);
  const [focusTarget, requestFocus] = useState(0);
  const main = useRef<HTMLElement>(null);

  const example = selection.source === "example" && screen === "report" ? exampleRun(selection.id, selection.variant) : undefined;
  const local = selection.source === "local" ? model.latest : undefined;
  const entry = selection.source === "import" ? imported : undefined;
  const report = example?.report ?? local?.report ?? entry?.report;
  const title = example ? EXAMPLES[example.id].title : report?.contract.id;
  useEffect(() => { document.title = `${screen === "report" && title ? title : screens[screen][0]} | ${BRAND}`; }, [title, screen]);
  useEffect(() => {
    if (focusTarget === 0) return;
    main.current?.focus();
    window.scrollTo(0, 0);
  }, [focusTarget]);

  function focusContent() {
    requestFocus((value) => value + 1);
  }

  function navigate(next: Screen) {
    if (next !== "playground") model.cancel("Analysis canceled when you left the playground.");
    if (next === "report" && screen !== "report" && selection.source === "example") {
      const run = exampleRun(selection.id, selection.variant);
      setFrame(initialFrame(run.report, run.contract));
    }
    setScreen(next);
    focusContent();
  }

  function chooseExample(id: ExampleId, variant: Variant = "unsafe", target: ReportPage = "Overview") {
    const picked = exampleRun(id, variant);
    navigate("report");
    setSelection({ source: "example", id, variant });
    setFrame(initialFrame(picked.report, picked.contract));
    setPage(target);
  }

  function openImport() {
    model.cancel("Analysis canceled when you opened report import.");
    setModal(true);
  }

  function chooseImport(next: Imported) {
    navigate("report");
    setImported(next);
    setSelection({ source: "import" });
    setFrame(initialFrame(next.report));
    setPage("Overview");
    setModal(false);
  }

  function chooseLocal(run: LocalRun) {
    navigate("report");
    setSelection({ source: "local" });
    setPage("Overview");
    setFrame(initialFrame(run.report, run.contract));
  }

  function selectReportPage(next: ReportPage) {
    setPage(next);
    focusContent();
  }

  return <>
    <a className="skip-link" href="#analysis">Skip to analysis</a>
    <header className="topbar">
      <div className="brand"><img className="brand-mark" src={`${import.meta.env.BASE_URL}trivunel.svg`} alt="" width={34} height={34} /><span>{BRAND}</span></div>
      <span className="topbar-divider" aria-hidden="true" /><span className="topbar-caption">Reliability console</span>
      <div className="topbar-actions">
        <span className="local-pill"><i />Local workspace</span>
        <button type="button" className="button" onClick={openImport}><Icon name="upload" size={16} />Import report</button>
      </div>
    </header>
    <div className="workspace">
      <aside className="sidebar">
        <nav aria-label="Workspace">
          <h2>Workspace</h2>
          <div className="workspace-list">{screenIds.map((id) => {
            const [label, icon] = screens[id];
            return <button type="button" key={id} className={screen === id ? "selected" : ""} onClick={() => navigate(id)}
              aria-current={screen === id ? "page" : undefined}><Icon name={icon} size={17} /><span>{label}</span></button>;
          })}</div>
        </nav>
        <nav aria-label="Example workflows">
          <h2>Example workflows</h2>
          <div className="workflow-list">{exampleIds.map((id) =>
            <button type="button" key={id} aria-current={example?.id === id ? "true" : undefined}
              className={example?.id === id ? "selected" : ""} onClick={() => chooseExample(id)}>
              <Icon name={id} size={17} /><span>{EXAMPLES[id].title}</span>
            </button>)}</div>
        </nav>
        {imported && <div className="imported-nav">
          <h2>Imported report</h2>
          <button type="button" className={screen === "report" && entry ? "selected" : ""}
            aria-current={screen === "report" && entry ? "true" : undefined} onClick={() => chooseImport(imported)}>
            <Icon name="file" size={17} /><span>{imported.report.contract.id}</span>
          </button>
        </div>}
        <div className="sidebar-footer"><span className="sidebar-status"><i />Local analysis</span>
          <p>Bounded simulation over declared workflows.</p></div>
      </aside>
      <main id="analysis" className="main-content" tabIndex={-1} ref={main}>
        {screen === "home" && <Home openPlayground={() => navigate("playground")} openExample={chooseExample}
          openWitness={() => chooseExample("voucher", "unsafe", "Counterexample")} openImport={openImport} openIntegrations={() => navigate("integrations")} />}
        {screen === "playground" && <Playground model={model} onComplete={chooseLocal}
          openLatest={() => { if (model.latest) chooseLocal(model.latest); }} />}
        {screen === "report" && report && <ReportExplorer report={report} example={example} local={local} baseline={model.baseline}
          importedName={entry?.filename} stale={model.stale} frame={frame} setFrame={setFrame} page={page} setPage={selectReportPage}
          chooseVariant={(variant, target) => { if (example) chooseExample(example.id, variant, target); }}
          returnToEditor={() => navigate("playground")}
          editExample={() => { if (example && model.load(example.id, example.variant)) navigate("playground"); }} pin={() => { if (local) model.setBaseline(local); }} />}
        {screen === "integrations" && <Integrations />}
        {screen === "documentation" && <Documentation />}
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
