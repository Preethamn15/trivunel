import voucher from "../../fixtures/contracts/voucher.json?raw";
import { CONTRACT_LIMITS } from "../../src/contract-schema.ts";
import { createBrowserAnalysis } from "./browser-analysis.ts";

const analysis = createBrowserAnalysis();
// The standalone parity harness uses the same controller as its file input.
Object.assign(window, { analysisSpike: analysis });

const input = document.querySelector<HTMLInputElement>("#contract")!;
const run = document.querySelector<HTMLButtonElement>("#run")!;
const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;
const result = document.querySelector<HTMLParagraphElement>("#result")!;
const report = document.querySelector<HTMLAnchorElement>("#report")!;
let revision = 0;

function reset() {
  revision++;
  analysis.cancel();
  if (report.hasAttribute("href")) URL.revokeObjectURL(report.href);
  report.removeAttribute("href");
  report.hidden = true;
  cancel.disabled = true;
}

input.addEventListener("change", () => {
  reset();
  result.textContent = "";
});
cancel.addEventListener("click", () => {
  reset();
  result.textContent = "Analysis canceled.";
});
run.addEventListener("click", async () => {
  reset();
  const submitted = revision;
  const file = input.files?.[0];
  if (file && file.size > CONTRACT_LIMITS.bytes) {
    result.textContent = "Contract exceeds 256 KiB.";
    return;
  }
  result.textContent = "Analyzing…";
  cancel.disabled = false;
  try {
    const bytes = file ? new Uint8Array(await file.arrayBuffer()) : new TextEncoder().encode(voucher);
    if (revision !== submitted) return;
    const output = await analysis.run(bytes, { revision: submitted });
    if (revision !== submitted) return;
    cancel.disabled = true;
    if (output.status === "completed") {
      result.textContent = JSON.parse(output.reportText).verdict;
      report.href = URL.createObjectURL(new Blob([output.reportText], { type: "application/json" }));
      report.hidden = false;
    } else if (output.status === "invalid-contract") {
      result.textContent = output.diagnostics.map(({ path, message }) => `${path || "/"} ${message}`).join(" · ");
    } else {
      result.textContent = "message" in output ? output.message : output.status;
    }
  } catch {
    if (revision !== submitted) return;
    cancel.disabled = true;
    result.textContent = "The contract could not be read.";
  }
});
