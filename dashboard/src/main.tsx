import { Component, useEffect, useEffectEvent, useRef, useState } from "react";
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
import { VoucherDemo } from "./VoucherDemo.tsx";
import type { DemoStep } from "./VoucherDemo.tsx";
import "./styles.css";

type Selection = { source: "example"; id: ExampleId; variant: Variant } | { source: "import" | "local"; id: number };
const exampleIds = Object.keys(EXAMPLES) as ExampleId[];
const screens = {
  home: ["Home", "grid", "Home"],
  playground: ["Playground", "activity", "Playground"],
  report: ["Report explorer", "file", "Report"],
  integrations: ["Integrations", "terminal", "Integrations"],
  documentation: ["Documentation", "question", "Documentation"],
} as const;
const screenIds = Object.keys(screens) as (keyof typeof screens)[];
type Screen = keyof typeof screens | "demo";
type Imported = { report: PortableReport; filename: string };
type View = { screen: Screen; selection: Selection; page: ReportPage; demoStep: DemoStep };

function initialView(): View {
  const requested = new URL(location.href).searchParams.get("view");
  const screen = requested === "demo" || (requested && Object.hasOwn(screens, requested)) ? requested as Screen : "home";
  return { screen, selection: { source: "example", id: "voucher", variant: "unsafe" }, page: "Overview", demoStep: "finding" };
}

function selectionKey(selected: Selection) {
  return selected.source === "example" ? `example/${selected.id}/${selected.variant}` : `${selected.source}/${selected.id}`;
}

function App() {
  const model = usePlayground();
  const demo = usePlayground();
  const [historySession] = useState(() => `${Date.now()}-${Math.random()}`);
  const [view, setView] = useState(initialView);
  const { screen, selection, page, demoStep } = view;
  const [imported, setImported] = useState<number>();
  const [modal, setModal] = useState(false);
  const [frame, setFrame] = useState(0);
  const [focusTarget, requestFocus] = useState<{ anchor?: string }>();
  const main = useRef<HTMLElement>(null);
  const saved = useRef({ sequence: 0, local: new Map<number, LocalRun>(), imported: new Map<number, Imported>() });
  const lastReport = useRef<Pick<View, "selection" | "page">>({ selection, page });

  const example = selection.source === "example" && screen === "report" ? exampleRun(selection.id, selection.variant) : undefined;
  const local = selection.source === "local" ? saved.current.local.get(selection.id) : undefined;
  const entry = selection.source === "import" ? saved.current.imported.get(selection.id) : undefined;
  const recentImport = imported === undefined ? undefined : saved.current.imported.get(imported);
  const report = example?.report ?? local?.report ?? entry?.report;
  const title = example ? EXAMPLES[example.id].title : report?.contract.id;
  useEffect(() => {
    document.title = `${screen === "demo" ? "Voucher demo" : screen === "report" && title ? title : screens[screen][0]} | ${BRAND}`;
  }, [title, screen]);
  useEffect(() => {
    if (!focusTarget) return;
    main.current?.focus({ preventScroll: true });
    const anchor = focusTarget.anchor && document.getElementById(focusTarget.anchor);
    if (anchor) anchor.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [focusTarget]);

  function activate(next: View, anchor?: string) {
    if (next.screen !== "playground") model.cancel("Analysis canceled when you left the playground.");
    if (next.screen !== "demo" || next.demoStep !== demoStep) demo.cancel("Analysis canceled when you left this demo step.");
    if (next.screen === "report") {
      lastReport.current = { selection: next.selection, page: next.page };
      const selected = next.selection;
      if (screen !== "report" || selectionKey(selected) !== selectionKey(selection)) {
        if (selected.source === "example") {
          const run = exampleRun(selected.id, selected.variant);
          setFrame(initialFrame(run.report, run.contract));
        } else if (selected.source === "local") {
          const run = saved.current.local.get(selected.id);
          if (run) setFrame(initialFrame(run.report, run.contract));
        } else {
          const importedReport = saved.current.imported.get(selected.id)?.report;
          if (importedReport) setFrame(initialFrame(importedReport));
        }
      }
    }
    setModal(false);
    setView(next);
    requestFocus({ anchor });
  }

  const onHistory = useEffectEvent((event: PopStateEvent) => {
    const restored = initialView();
    const stored = event.state?.session === historySession ? event.state.trivunel as View : undefined;
    const next = stored ?? (restored.screen === screen ? view : restored);
    activate(next, location.hash.slice(1));
  });
  const registerInitialView = useEffectEvent(() => {
    history.replaceState({ session: historySession, trivunel: view }, "", location.href);
    if (location.hash) requestFocus({ anchor: location.hash.slice(1) });
    if (screen === "report") {
      const run = exampleRun("voucher", "unsafe");
      setFrame(initialFrame(run.report, run.contract));
    }
  });
  useEffect(() => {
    registerInitialView();
    const restore = (event: PopStateEvent) => onHistory(event);
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  function push(next: View) {
    const url = new URL(location.href);
    url.hash = "";
    if (next.screen === "home") url.searchParams.delete("view");
    else url.searchParams.set("view", next.screen);
    if (url.href !== location.href || next.screen !== screen || next.page !== page || next.demoStep !== demoStep ||
      selectionKey(next.selection) !== selectionKey(selection)) {
      history.pushState({ session: historySession, trivunel: next }, "", url);
    }
    activate(next);
  }

  function navigate(next: Screen) {
    push({ ...view, ...(next === "report" ? lastReport.current : {}), screen: next });
  }

  function chooseExample(id: ExampleId, variant: Variant = "unsafe", target: ReportPage = "Overview") {
    push({ ...view, screen: "report", selection: { source: "example", id, variant }, page: target });
  }

  function openImport() {
    model.cancel("Analysis canceled when you opened report import.");
    demo.cancel("Analysis canceled when you opened report import.");
    setModal(true);
  }

  function chooseImport(next: Imported) {
    const id = ++saved.current.sequence;
    saved.current.imported.set(id, next);
    setImported(id);
    push({ ...view, screen: "report", selection: { source: "import", id }, page: "Overview" });
  }

  function chooseLocal(run: LocalRun) {
    const id = [...saved.current.local].find(([, entry]) => entry === run)?.[0] ?? ++saved.current.sequence;
    saved.current.local.set(id, run);
    push({ ...view, screen: "report", selection: { source: "local", id }, page: "Overview" });
  }

  function openDemo() {
    const latest = demo.latest;
    const step = latest && demo.baseline && latest !== demo.baseline ? "comparison" : "finding";
    push({ ...view, screen: "demo", demoStep: step });
    if (!latest) void demo.run(() => {});
  }

  function selectReportPage(next: ReportPage) {
    push({ ...view, page: next });
  }

  return <>
    <a className="skip-link" href="#analysis">Skip to analysis</a>
    <header className="topbar">
      <div className="brand"><img className="brand-mark" src={`${import.meta.env.BASE_URL}trivunel.svg`} alt="" width={34} height={34} /><span>{BRAND}</span></div>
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
            const [label, icon, compact] = screens[id];
            return <button type="button" key={id} aria-label={label} className={screen === id ? "selected" : ""} onClick={() => navigate(id)}
              aria-current={screen === id ? "page" : undefined}><Icon name={icon} size={17} /><span className="desktop-label">{label}</span><span className="compact-label">{compact}</span></button>;
          })}</div>
        </nav>
        <nav aria-label="Example workflows">
          <h2>Example workflows</h2>
          <div className="workflow-list">{exampleIds.map((id) =>
            <button type="button" key={id} aria-label={EXAMPLES[id].title} aria-current={example?.id === id ? "true" : undefined}
              className={example?.id === id ? "selected" : ""} onClick={() => chooseExample(id)}>
              <span className="desktop-label">{EXAMPLES[id].title}</span><span className="compact-label">{EXAMPLES[id].title.split(" ")[0]}</span>
            </button>)}</div>
        </nav>
        {recentImport && imported !== undefined && <div className="imported-nav">
          <h2>Unverified import</h2>
          <button type="button" className={screen === "report" && entry ? "selected" : ""}
            aria-current={screen === "report" && entry ? "true" : undefined} onClick={() => push({ ...view, screen: "report", selection: { source: "import", id: imported }, page: "Overview" })}>
            <Icon name="file" size={17} /><span>{recentImport.report.contract.id}</span>
          </button>
        </div>}
      </aside>
      <main id="analysis" className="main-content" tabIndex={-1} ref={main}>
        {screen === "home" && <Home openDemo={openDemo} openPlayground={() => navigate("playground")} openExample={chooseExample}
          openWitness={() => chooseExample("voucher", "unsafe", "Counterexample")} openImport={openImport} openIntegrations={() => navigate("integrations")} />}
        {screen === "demo" && <VoucherDemo model={demo} step={demoStep}
          go={(step) => push({ ...view, demoStep: step })} openPlayground={() => navigate("playground")} />}
        {screen === "playground" && <Playground model={model} onComplete={chooseLocal}
          openLatest={() => { if (model.latest) chooseLocal(model.latest); }} />}
        {screen === "report" && report && <ReportExplorer report={report} example={example} local={local} baseline={model.baseline}
          importedName={entry?.filename} stale={!!local && (local.contractText !== model.draft || local.report.gate.requireCompletion !== model.requireCompletion)} frame={frame} setFrame={setFrame} page={page} setPage={selectReportPage}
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
