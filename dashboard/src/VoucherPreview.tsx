import { useId, useState } from "react";
import { exampleRun } from "./examples.ts";
import { Icon, Verdict } from "./ui.tsx";

const branches = {
  ack: { label: "Acknowledged write", path: "M 208 154 H 269 C 311 154 302 77 352 77 H 391" },
  timeout: { label: "Lost acknowledgment", path: "M 208 154 H 269 C 311 154 302 231 352 231 H 391" },
} as const;

export function VoucherPreview({ openWitness, openExample }: { openWitness: () => void; openExample: () => void }) {
  const [branch, setBranch] = useState<keyof typeof branches>("timeout");
  const label = useId();
  const grid = useId();
  const { contract, report } = exampleRun("voucher", "unsafe");
  const { trace } = report.counterexamples[0].witness.proof;
  const timeout = trace.steps.find(({ state }, index) => state.controller.observation === "TIMEOUT" &&
    state.world.history.issued !== (trace.steps[index - 1]?.state ?? trace.initial).world.history.issued)!;
  const final = trace.steps.at(-1)!.state;
  const issue = contract.steps.issue;
  const acknowledged = issue.on.ACK;
  const completion = report.completion.byWorld.flatMap(({ terminals }) => terminals)
    .some(({ terminal, validCompletion }) => terminal === acknowledged && validCompletion);
  const issuedAfterTimeout = timeout.state.world.history.issued;
  const finalIssued = final.world.history.issued;

  return <section className="home-preview" aria-labelledby="preview-title">
    <header><h2 id="preview-title">Voucher issuance</h2><span className="preview-verdict">Example verdict <Verdict value={report.verdict} /></span></header>
    <div className="preview-stage">
      <svg viewBox="0 0 620 300" className="preview-diagram" role="img" aria-labelledby={label}>
        <title id={label}>The voucher write can reach completion on ACK. In the recorded timeout path, retrying issued a second voucher.</title>
        <defs><pattern id={grid} width="20" height="20" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="1" className="preview-dot" />
        </pattern></defs>
        <rect width="620" height="300" fill={`url(#${grid})`} />
        {Object.entries(branches).map(([id, { path }]) => <g key={id} className={`branch-${id}${branch === id ? " active" : ""}`}>
          <path className="branch-line" d={path} />
          {branch === id && <path className="branch-signal" pathLength="100" d={path} />}
        </g>)}
        <circle cx="269" cy="154" r="5" className="branch-joint" />
        <g className="branch-source">
          <rect x="28" y="110" width="180" height="88" rx="10" />
          <text x="48" y="137" className="preview-caption">TOOL CALL</text>
          <text x="48" y="170" className="preview-node-title">{issue.tool}</text>
        </g>
        <g className={`branch-ack${branch === "ack" ? " active" : ""}`}>
          <rect x="391" y="33" width="200" height="88" rx="10" />
          <text x="406" y="61" className="preview-caption">ACK</text>
          <text x="406" y="94" className="preview-node-title">{completion ? "Can complete" : acknowledged}</text>
        </g>
        <g className={`branch-timeout${branch === "timeout" ? " active" : ""}`}>
          <rect x="391" y="187" width="200" height="88" rx="10" />
          <text x="406" y="215" className="preview-caption">{timeout.state.controller.observation} → RETRY</text>
          <text x="406" y="248" className="preview-node-title">Issued {issuedAfterTimeout} → {finalIssued}</text>
        </g>
      </svg>
    </div>
    <div className="preview-controls" role="group" aria-label="Voucher preview branch">
      {Object.entries(branches).map(([id, { label: title }]) => <button type="button" key={id}
        className="button" aria-pressed={branch === id} onClick={() => setBranch(id as keyof typeof branches)}>{title}</button>)}
    </div>
    <div className="preview-description" aria-live="polite">
      <p>{branch === "timeout"
        ? <>The controller saw <code>{timeout.state.controller.observation}</code> after the first write committed. The retry raised the issued count from {issuedAfterTimeout} to {finalIssued}.</>
        : <>This branch can complete without a violation on <code>ACK</code>. The overall verdict includes other modeled outcomes, including the retry that issued twice.</>}</p>
      {branch === "timeout"
        ? <button className="text-button" type="button" onClick={openWitness}>Inspect voucher counterexample <Icon name="arrow" size={15} /></button>
        : <button className="text-button" type="button" onClick={openExample}>Open voucher report <Icon name="arrow" size={15} /></button>}
    </div>
    <footer>Example contract and recorded analysis</footer>
  </section>;
}
