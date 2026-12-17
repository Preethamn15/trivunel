import { useRef, useState } from "react";
import { EXAMPLES, cliExample, exampleRun } from "./examples.ts";
import type { ExampleId } from "./examples.ts";
import { Icon, SectionTitle, Verdict, humanize } from "./ui.tsx";

const exampleIds = Object.keys(EXAMPLES) as ExampleId[];

export function Home({ openPlayground, openExample, openWitness, openImport, openIntegrations }: {
  openPlayground: () => void; openExample: (id: ExampleId) => void; openWitness: () => void; openImport: () => void; openIntegrations: () => void;
}) {
  const { report } = exampleRun("voucher", "unsafe");
  const witness = report.counterexamples[0].witness.proof.trace;
  const effect = witness.steps.find((step, index) => step.state.controller.observation === "TIMEOUT" &&
    Object.keys(step.state.world.history).some((fact) => step.state.world.history[fact] !==
      (witness.steps[index - 1]?.state ?? witness.initial).world.history[fact]));
  const final = witness.steps.at(-1)?.state;
  const issuance = effect && Object.entries(effect.state.world.history).find(([fact, value]) => value !== witness.initial.world.history[fact]);
  return <div className="product-stack home">
    <section className="panel home-hero" aria-labelledby="home-title">
      <div>
        <p className="hero-description">Bounded reliability analysis for AI agent workflows.</p>
        <h1 id="home-title">Know what can go wrong before your AI agent acts.</h1>
        <p>For engineers building AI agents that call external tools. A timeout can hide a committed write.
          Explore declared outcomes within explicit bounds and see whether a retry repeats the effect.</p>
        <div className="action-row">
          <button className="button primary-button" type="button" onClick={openPlayground}>Open playground <Icon name="arrow" size={16} /></button>
          <button className="button" type="button" onClick={() => openExample("voucher")}>Explore example workflows</button>
        </div>
        <div className="action-row secondary-actions">
          <button className="text-button" type="button" onClick={openImport}>Import a report</button>
          <button className="text-button" type="button" onClick={openIntegrations}>View integration guidance</button>
        </div>
      </div>
      <section className="home-preview" aria-labelledby="preview-title">
        <header><span><Icon name="voucher" size={16} /> Example analysis</span><Verdict value={report.verdict} /></header>
        <div className="home-preview-body">
          <h2 id="preview-title">One timeout. Two issuances.</h2>
          {effect && issuance && final && <dl className="preview-trace">
            <div><dt>Controller observes</dt><dd><code>{effect.state.controller.observation}</code></dd></div>
            <div><dt>External world after timeout</dt><dd><span>{humanize(issuance[0])}</span> <code>{witness.initial.world.history[issuance[0]]} → {issuance[1]}</code></dd></div>
            <div className="preview-violation"><dt>External world after retry</dt><dd><span>{humanize(issuance[0])}</span> <code>{issuance[1]} → {final.world.history[issuance[0]]}</code></dd></div>
          </dl>}
          <button className="text-button" type="button" onClick={openWitness}>
            Inspect voucher counterexample <Icon name="arrow" size={15} />
          </button>
        </div>
      </section>
    </section>
    <section className="home-process" aria-labelledby="method-title">
      <div><h2 id="method-title">How bounded analysis works</h2>
        <p>Results apply to the contract and its declared provider guarantees.</p></div>
      <ol>
        <li><strong>Declare outcomes</strong><span>Model the effects, observations and invariants.</span></li>
        <li><strong>Explore within bounds</strong><span>Check reachable states under each modeled assumption.</span></li>
        <li><strong>Inspect the witness</strong><span>Follow the recorded transitions and compare recovery policies.</span></li>
      </ol>
    </section>
    <section className="home-section" aria-labelledby="home-examples">
      <h2 id="home-examples">Example workflows</h2>
      <div className="home-cards">{exampleIds.map((id) => <article key={id} className="panel home-card">
        <Icon name={id} size={22} /><h3>{EXAMPLES[id].title}</h3><p>{EXAMPLES[id].summary}</p>
        <button className="text-button" type="button" onClick={() => openExample(id)}
          aria-label={`Explore workflow for ${EXAMPLES[id].title.toLowerCase()}`}>Explore workflow <Icon name="arrow" size={14} /></button>
      </article>)}</div>
    </section>
    <section className="panel home-integrations" aria-labelledby="home-integrations">
      <div><h2 id="home-integrations">Use the same analysis in development</h2>
        <p>Generate and replay reports with the CLI. Gate contract changes in CI. Connect a local MCP client for read-only analysis.</p></div>
      <button className="button" type="button" onClick={openIntegrations}>Open integrations <Icon name="arrow" size={14} /></button>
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
  return <div className="product-stack wide-copy">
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
  return <div className="product-stack wide-copy">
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
        <p>Report import checks format and consistency. Independently reproduce analysis or replay the witness with the original contract.</p>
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
