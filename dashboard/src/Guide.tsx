import { EXAMPLES, cliExample } from "./examples.ts";
import type { ExampleId } from "./examples.ts";
import { Icon, SectionTitle } from "./ui.tsx";

const exampleIds = Object.keys(EXAMPLES) as ExampleId[];

export function Home({ openPlayground, openExample, openImport, openIntegrations }: {
  openPlayground: () => void; openExample: (id: ExampleId) => void; openImport: () => void; openIntegrations: () => void;
}) {
  return <div className="product-stack home">
    <section className="panel home-hero" aria-labelledby="home-title">
      <div>
        <p className="hero-description">Bounded reliability analysis for AI agent workflows.</p>
        <h1 id="home-title">Know what can go wrong before your AI agent acts.</h1>
        <p>A timeout can hide a committed effect. Retrying a write after a lost acknowledgment can issue a second voucher,
          restock twice, or publish a duplicate artifact.</p>
        <div className="action-row">
          <button className="button primary-button" type="button" onClick={openPlayground}>Open playground <Icon name="arrow" size={16} /></button>
          <button className="button" type="button" onClick={() => openExample("voucher")}>Explore example workflows</button>
        </div>
        <div className="action-row secondary-actions">
          <button className="text-button" type="button" onClick={openImport}>Import a report</button>
          <button className="text-button" type="button" onClick={openIntegrations}>View integration guidance</button>
        </div>
      </div>
      <div className="home-method">
        <h2>Follow the failure path</h2>
        <dl>
          <div><dt>Declare</dt><dd>Describe tool outcomes, what the controller observes, and what must always hold.</dd></div>
          <div><dt>Explore</dt><dd>Run deterministic search over the declared outcomes within explicit state and transition limits.</dd></div>
          <div><dt>Inspect</dt><dd>Trace a counterexample, edit the recovery policy, and compare the next analysis.</dd></div>
        </dl>
        <p>Results depend on the contract and its declared provider guarantees. Verify those guarantees separately.</p>
      </div>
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

function Commands({ children }: { children: string }) {
  return <pre className="command-block"><code>{children}</code></pre>;
}

export function Integrations() {
  return <div className="product-stack wide-copy">
    <div className="page-title"><h1>Integrations</h1><p>Use the local analyzer from a terminal, a GitHub Actions gate, or a local MCP client.</p></div>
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
        <p>The checked-in release workflow uses <code>./.github/actions/contract-gate</code>. The source guide is <code>docs/ci-integration.md</code>.</p>
      </div>
    </section>
    <section className="panel" aria-labelledby="mcp-title">
      <SectionTitle id="mcp-title" title="Local MCP" description="The read-only adapter runs over local stdio. It validates inline contracts and runs bounded analysis through the CLI." />
      <div className="panel-body guide-copy">
        <Commands>{`npm --prefix mcp ci --ignore-scripts --no-audit --no-fund\nnode mcp/src/server.ts`}</Commands>
        <p>Configure your local client to launch the command from the checkout, or provide the absolute path to <code>mcp/src/server.ts</code>.
          The adapter exposes <code>validate_contract</code> and <code>analyze_contract</code>. Setup details are in <code>docs/mcp.md</code>.</p>
      </div>
    </section>
  </div>;
}

export function Documentation() {
  return <div className="product-stack wide-copy">
    <div className="page-title"><h1>Documentation</h1><p>Author a contract, interpret a result, and carry the evidence between the browser and CLI.</p></div>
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
