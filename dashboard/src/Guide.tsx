import { useRef, useState } from "react";
import { EXAMPLES, cliExample, exampleRun } from "./examples.ts";
import type { ExampleId } from "./examples.ts";
import { Icon, SectionTitle, Verdict } from "./ui.tsx";
import { VoucherPreview } from "./VoucherPreview.tsx";

const exampleIds = Object.keys(EXAMPLES) as ExampleId[];

export function Home({ openDemo, openPlayground, openExample, openWitness, openImport, openIntegrations }: {
  openDemo: () => void; openPlayground: () => void; openExample: (id: ExampleId) => void; openWitness: () => void; openImport: () => void; openIntegrations: () => void;
}) {
  const examples = (["unsafe", "repaired", "unknown"] as const).map((variant) => exampleRun("voucher", variant).report);
  const recorded = examples[0].counterexamples[0].witness.proof.trace;
  return <div className="product-stack home">
    <section className="home-hero" aria-labelledby="home-title">
      <div>
        <h1 id="home-title">Find failures <em>before agents act</em></h1>
        <p>A tool can time out after committing a write. Explore retries and recovery within explicit bounds before they reach real systems.</p>
        <div className="action-row">
          <button className="button primary-button" type="button" onClick={openDemo}>Run voucher demo <Icon name="arrow" size={16} /></button>
          <button className="button" type="button" onClick={openPlayground}>Open playground</button>
        </div>
        <div className="action-row secondary-actions">
          <button className="text-button" type="button" onClick={openImport}>Import a report</button>
          <button className="text-button" type="button" onClick={openIntegrations}>View integration guidance</button>
        </div>
      </div>
      <VoucherPreview openWitness={openWitness} openExample={() => openExample("voucher")} />
    </section>
    <section className="home-showcase" aria-labelledby="method-title">
      <header><h2 id="method-title">From a contract to a reproducible failure</h2>
        <p>The browser explores reachable states deterministically within the supplied bounds. Verdicts apply to the modeled behavior and provider guarantees.</p></header>
      <div className="showcase-grid">
        <article className="showcase-trace">
          <h3>Read the shortest counterexample</h3>
          <ol aria-label="Recorded voucher observations">
            {recorded.steps.map(({ transition, state }) => <li key={transition}>
              <code>{state.controller.observation}</code><span>{state.hasViolation ? "Invariant violated" : `Issued: ${state.world.history.issued}`}</span>
            </li>)}
          </ol>
          <button className="text-button" type="button" onClick={openWitness}>Inspect recorded transitions <Icon name="arrow" size={14} /></button>
        </article>
        <article className="showcase-worlds">
          <h3>Change a guarantee, compare the result</h3>
          <dl>{examples.map((report) => <div key={report.contract.id}>
            <dt>Deduplication <code>{report.declaredGuarantees.issueVoucher.kind === "write" && report.declaredGuarantees.issueVoucher.deduplication}</code></dt>
            <dd><Verdict value={report.verdict} /> <span>{report.assumptionWorlds.length} {report.assumptionWorlds.length === 1 ? "world" : "worlds"}</span></dd>
          </div>)}</dl>
          <p>The repaired policy assumes same-key deduplication. Verify that guarantee with the provider.</p>
        </article>
        <article className="showcase-cli">
          <div><h3>Run the same check from your repository</h3>
            <p>Start in the browser, replay with the CLI, gate changes in CI, or use the read-only local MCP adapter.</p>
            <button className="text-button" type="button" onClick={openIntegrations}>Open integrations <Icon name="arrow" size={14} /></button></div>
          <Commands>{cliExample}</Commands>
        </article>
      </div>
    </section>
    <section className="home-section" aria-labelledby="home-examples">
      <h2 id="home-examples">Example workflows</h2>
      <div className="home-cards">{exampleIds.map((id) => <article key={id} className="home-card">
        <div><h3>{EXAMPLES[id].title}</h3><p>{EXAMPLES[id].summary}</p></div>
        <button className="text-button" type="button" onClick={() => openExample(id)}
          aria-label={`Explore workflow for ${EXAMPLES[id].title.toLowerCase()}`}>Explore workflow <Icon name="arrow" size={14} /></button>
      </article>)}</div>
    </section>
  </div>;
}

function Commands({ children, language = "Shell" }: { children: string; language?: string }) {
  const code = useRef<HTMLElement>(null);
  const [message, setMessage] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(children);
      setMessage("Copied.");
    } catch {
      if (!code.current) return;
      const range = document.createRange();
      range.selectNodeContents(code.current);
      const selection = window.getSelection();
      code.current.focus();
      selection?.removeAllRanges();
      selection?.addRange(range);
      setMessage("Selected for copying.");
    }
  }

  return <div className="command-surface">
    <div className="command-toolbar">
      <span>{language}</span><span role="status">{message}</span>
      <button type="button" className="text-button" aria-label={`Copy ${language}`} onClick={() => void copy()}><Icon name="copy" size={14} />Copy</button>
    </div>
    <pre className="command-block" tabIndex={0} aria-label={language}><code tabIndex={-1} ref={code}>{children}</code></pre>
  </div>;
}

function SectionNav({ links }: { links: readonly (readonly [string, string])[] }) {
  return <nav className="section-nav" aria-label="On this page">
    {links.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
  </nav>;
}

export function Integrations() {
  return <div className="product-stack wide-copy reference">
    <div className="page-title"><h1>Integrations</h1><p>Use the local analyzer from a terminal, a GitHub Actions gate, or a local MCP client.</p></div>
    <SectionNav links={[["cli-title", "CLI"], ["ci-title", "GitHub Actions"], ["mcp-title", "Local MCP"]]} />
    <section className="panel" aria-labelledby="cli-title">
      <SectionTitle id="cli-title" title="CLI" description="Use Node.js 24 or newer. From an authorized checkout or extracted source archive, run the CLI directly." />
      <div className="panel-body guide-copy">
        <Commands>{`node src/cli.ts validate fixtures/contracts/voucher.json\n${cliExample}`}</Commands>
        <p>Import the resulting report in the browser. Keep its original contract for semantic witness replay.</p>
        <Commands>{"node src/cli.ts replay fixtures/contracts/voucher.json voucher.report.json"}</Commands>
      </div>
    </section>
    <section className="panel" aria-labelledby="ci-title">
      <SectionTitle id="ci-title" title="GitHub Actions reliability gate" description="The included composite action invokes the production CLI and uses its exit status." />
      <div className="panel-body guide-copy">
        <Commands>{`node scripts/ci-gate.ts --contract=fixtures/contracts/voucher-repaired.json \\\n  --output=ap-gate --require-completion`}</Commands>
        <p>Use a new output directory for each run. The gate blocks violations, conditional risk, and incomplete exploration.
          Require completion if a violation-free success or compensated outcome must also be reachable in every assumption world.</p>
        <p>Use this step after checkout and Node setup in the Trivunel repository. The source guide is <code>docs/ci-integration.md</code>.</p>
        <Commands language="GitHub Actions · YAML">{[
          "- uses: ./.github/actions/contract-gate",
          "  with:",
          "    contract: fixtures/contracts/voucher-repaired.json",
          "    output-directory: ${{ runner.temp }}/trivunel-gate",
          "    require-completion: 'true'",
        ].join("\n")}</Commands>
      </div>
    </section>
    <section className="panel" aria-labelledby="mcp-title">
      <SectionTitle id="mcp-title" title="Local MCP" description="The read-only adapter runs over local stdio. It validates inline contracts and runs bounded analysis through the CLI." />
      <div className="panel-body guide-copy">
        <Commands>{`npm --prefix mcp ci --ignore-scripts --no-audit --no-fund\nnode mcp/src/server.ts`}</Commands>
        <p>Configure your local client to launch the command from the checkout, or provide the absolute path to <code>mcp/src/server.ts</code>.
          The adapter exposes <code>validate_contract</code> and <code>analyze_contract</code>. Setup details are in <code>docs/mcp.md</code>.</p>
        <Commands language="MCP client configuration · JSON">{JSON.stringify({ mcpServers: { "trivunel-mcp": {
          command: "node", args: ["/absolute/path/to/trivunel/mcp/src/server.ts"],
        } } }, null, 2)}</Commands>
      </div>
    </section>
  </div>;
}

export function Documentation() {
  return <div className="product-stack wide-copy reference">
    <div className="page-title"><h1>Documentation</h1><p>Author a contract, interpret a result, and carry the evidence between the browser and CLI.</p></div>
    <SectionNav links={[["author-title", "Authoring"], ["artifacts-title", "Artifacts and replay"], ["limits-guide-title", "Assumptions and privacy"]]} />
    <section className="panel" aria-labelledby="author-title">
      <SectionTitle id="author-title" title="Author a v1 contract" />
      <div className="panel-body guide-copy">
        <ol>
          <li>Declare typed <code>facts</code> for current state and historical effects.</li>
          <li>Define <code>tools</code> and their write or probe outcomes. A write can apply and still return <code>TIMEOUT</code>.</li>
          <li>Use <code>steps</code> to route on observations. State the operation identity, retries, request-key policy, and provider guarantee explicitly.</li>
          <li>Declare <code>terminals</code>, safety <code>invariants</code>, and <code>bounds</code>. Use an unknown guarantee when evidence is unavailable.</li>
        </ol>
        <p>Validate raw JSON before analyzing it. Diagnostics give a JSON Pointer and, for some input errors, a decoded text offset.</p>
        <Commands>{"node src/cli.ts schema"}</Commands>
        <p>The source reference is <code>docs/contract-v1.md</code>.</p>
      </div>
    </section>
    <section className="panel" aria-labelledby="artifacts-title">
      <SectionTitle id="artifacts-title" title="Analyze, export, and replay" />
      <div className="panel-body guide-copy">
        <p>Run the playground from HTTPS or trusted loopback. Export the canonical report and exact analyzed contract together.
          The counterexample export is available when analysis found a witness.</p>
        <Commands>{`node src/cli.ts replay contract.json analysis.json\nnode src/cli.ts replay contract.json counterexample.json`}</Commands>
        <p>Imported reports remain unverified in the viewer. Their verdict and gate are reported claims. Reproduce the full analysis with the original contract, matching versions and effective settings, then compare the complete reports. Replay verifies a witness path and its model context. Full coverage requires reproducing the analysis.</p>
        <p>Compare fresh browser analyses or the bundled example results. Keep locally exported contracts and reports together for reproduction. A report loaded through import is unverified, including a previously exported result.</p>
      </div>
    </section>
    <section className="panel" aria-labelledby="limits-guide-title">
      <SectionTitle id="limits-guide-title" title="Assumptions, limits, and privacy" />
      <div className="panel-body guide-copy">
        <p>Analysis simulates the submitted data and never dispatches modeled tools. Drafts, imports and results stay in page memory by default.
          The production policy blocks network connections. Only explicit downloads write artifacts for later use.</p>
        <p>Contracts are limited to 256 KiB, 10,000 states, 32 transitions per path, and 16 assumption worlds.
          Output limits are 4 MiB for reports and 1 MiB for witnesses. Canceling or timing out discards the active run.</p>
        <p>A bounded pass applies to the modeled outcomes and guarantees. Completion is a separate reachability result.
          Concurrency, late commits, key expiry, and actual provider conformance are outside the model.</p>
      </div>
    </section>
  </div>;
}
