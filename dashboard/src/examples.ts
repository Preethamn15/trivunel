import { validateContract } from "../../src/contract.ts";
import type { ContractV1 } from "../../src/contract-schema.ts";
import type { PortableReport } from "../../src/report.ts";
import { readReport } from "../../src/report-validation.ts";

export const BRAND = "AgentPreflight";
export const VARIANTS = ["unsafe", "repaired", "unknown"] as const;
export type Variant = typeof VARIANTS[number];
export type ExampleId = "voucher" | "warehouse" | "publication";

export const EXAMPLES = {
  voucher: {
    title: "Voucher issuance",
    summary: "Recover from a lost acknowledgment without issuing a second voucher.",
    files: { unsafe: "voucher", repaired: "voucher-repaired", unknown: "voucher-unknown" },
  },
  warehouse: {
    title: "Warehouse compensation",
    summary: "Release a reservation after a failed booking without restocking twice.",
    files: { unsafe: "warehouse", repaired: "warehouse-repaired", unknown: "warehouse-unknown" },
  },
  publication: {
    title: "Artifact publication",
    summary: "Reconcile ambiguous publication before deciding whether to retry.",
    files: { unsafe: "artifact-publication-unsafe", repaired: "artifact-publication-repaired", unknown: "artifact-publication-unknown" },
  },
} satisfies Record<ExampleId, { title: string; summary: string; files: Record<Variant, string> }>;

const reportFiles = import.meta.glob<string>("../../docs/examples/reports/*.json", {
  eager: true, query: "?raw", import: "default",
});
const contractFiles = import.meta.glob<string>("../../fixtures/contracts/*.json", {
  eager: true, query: "?raw", import: "default",
});
const utf8 = new TextEncoder();

export type ExampleRun = {
  id: ExampleId;
  variant: Variant;
  report: PortableReport;
  contract: ContractV1;
};

const cache = new Map<string, ExampleRun>();

export function exampleContract(id: ExampleId, variant: Variant = "unsafe"): string {
  return contractFiles[`../../fixtures/contracts/${EXAMPLES[id].files[variant]}.json`];
}

export function exampleRun(id: ExampleId, variant: Variant): ExampleRun {
  const stem = EXAMPLES[id].files[variant];
  const cached = cache.get(stem);
  if (cached) return cached;
  const report = readReport(utf8.encode(reportFiles[`../../docs/examples/reports/${stem}.json`]));
  const validation = validateContract(utf8.encode(exampleContract(id, variant)));
  if (!validation.ok || validation.contract.id !== report.contract.id) {
    throw new Error(`The bundled contract for ${stem} could not be matched to its report.`);
  }
  const run = { id, variant, report, contract: validation.contract };
  cache.set(stem, run);
  return run;
}

export const cliExample = [
  "node src/cli.ts analyze fixtures/contracts/voucher.json --export-report voucher.report.json",
  "node src/cli.ts validate --report voucher.report.json",
].join("\n");
