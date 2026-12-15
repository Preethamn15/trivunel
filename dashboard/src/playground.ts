import { useEffect, useRef, useState } from "react";
import { validateContract } from "../../src/contract.ts";
import { CONTRACT_LIMITS } from "../../src/contract-schema.ts";
import type { ContractV1 } from "../../src/contract-schema.ts";
import type { ContractDiagnostic } from "../../src/contract-diagnostics.ts";
import type { PortableReport } from "../../src/report.ts";
import { createBrowserAnalysis } from "./browser-analysis.ts";
import type { AnalysisResult } from "./analysis-protocol.ts";
import { exampleContract } from "./examples.ts";
import type { ExampleId, Variant } from "./examples.ts";

const utf8 = new TextEncoder();
type Validation = { ok: true; contract: ContractV1; bytes: Uint8Array } | { ok: false; diagnostics: ContractDiagnostic[] };
type Completed = Extract<AnalysisResult, { status: "completed" }>;

export type LocalRun = {
  revision: number;
  report: PortableReport;
  contract: ContractV1;
  contractText: string;
  reportText: string;
  witnessText?: string;
};

export function validateDraft(text: string): Validation {
  if (text.length > CONTRACT_LIMITS.bytes) {
    return { ok: false, diagnostics: [{ path: "", code: "input-limit", message: "Contract exceeds 256 KiB" }] };
  }
  if (typeof text.isWellFormed !== "function" || !text.isWellFormed()) {
    return { ok: false, diagnostics: [{ path: "", code: "invalid-unicode", message: "Use valid Unicode in a modern browser" }] };
  }
  const bytes = utf8.encode(text);
  const validation = validateContract(bytes);
  return validation.ok ? { ...validation, bytes } : validation;
}

function assembleRun(text: string, contract: ContractV1, result: Completed): LocalRun {
  // The trusted Worker returns canonical bytes only after exploration and both output budgets succeed.
  const { revision, reportText, witnessText } = result;
  return { revision, reportText, witnessText, contract, contractText: text, report: JSON.parse(reportText) as PortableReport };
}

export function usePlayground() {
  const [example, setExample] = useState<ExampleId>("voucher");
  const [original, setOriginal] = useState(() => exampleContract("voucher"));
  const [draft, setDraft] = useState(original);
  const [requireCompletion, setCompletion] = useState(false);
  const [diagnostics, setDiagnostics] = useState<ContractDiagnostic[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [latest, setLatest] = useState<LocalRun>();
  const [baseline, setBaseline] = useState<LocalRun>();
  const [analysis] = useState(createBrowserAnalysis);
  const pending = useRef<symbol | undefined>(undefined);
  const currentRevision = useRef(0);

  useEffect(() => {
    function stop() {
      pending.current = undefined;
      analysis.cancel();
    }
    function onPageHide() {
      if (!pending.current) return;
      stop();
      setBusy(false);
      setMessage("Analysis canceled when this page was hidden.");
    }
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      stop();
    };
  }, [analysis]);

  function cancel(reason = "Analysis canceled.") {
    if (!pending.current) return;
    pending.current = undefined;
    analysis.cancel();
    setBusy(false);
    setMessage(reason);
  }

  function changed() {
    cancel();
    currentRevision.current++;
    setDiagnostics([]);
    setMessage("");
  }

  function edit(text: string) {
    if (text === draft) return;
    changed();
    setDraft(text);
  }

  function load(id: ExampleId, variant: Variant = "unsafe") {
    if (draft !== original && !window.confirm("Replace the edited contract? Your current edits will be lost.")) return false;
    const text = exampleContract(id, variant);
    changed();
    setExample(id);
    setOriginal(text);
    setDraft(text);
    return true;
  }

  function reset() {
    if (draft === original) return true;
    if (!window.confirm("Reset to the loaded example? Your current edits will be lost.")) return false;
    edit(original);
    return true;
  }

  function changeCompletion(value: boolean) {
    if (requireCompletion === value) return;
    changed();
    setCompletion(value);
  }

  function validationMessage(checked: Validation) {
    setDiagnostics(checked.ok ? [] : checked.diagnostics);
    setMessage(checked.ok ? "Contract is valid." : "Fix the contract diagnostics before running analysis.");
  }

  function validate() {
    validationMessage(validateDraft(draft));
  }

  function editValidated(text: string) {
    edit(text);
    validationMessage(validateDraft(text));
  }

  async function run(onComplete: (run: LocalRun) => void) {
    if (pending.current) return;
    const checked = validateDraft(draft);
    if (!checked.ok) {
      validationMessage(checked);
      return;
    }
    const token = Symbol();
    const submitted = currentRevision.current;
    const text = draft;
    pending.current = token;
    setBusy(true);
    setDiagnostics([]);
    setMessage("Analyzing the submitted contract…");
    const result = await analysis.run(checked.bytes, { revision: submitted, requireCompletion });
    if (pending.current !== token || currentRevision.current !== result.revision) return;
    pending.current = undefined;
    setBusy(false);
    if (result.status === "completed") {
      const entry = assembleRun(text, checked.contract, result);
      setLatest(entry);
      setMessage("Analysis completed.");
      onComplete(entry);
    } else if (result.status === "invalid-contract") {
      setDiagnostics(result.diagnostics);
      setMessage("The Worker rejected this contract.");
    } else {
      setMessage("message" in result ? result.message : result.status === "timed-out"
        ? "Analysis timed out. Reduce the bounds and try again." : "Analysis canceled.");
    }
  }

  return {
    draft, example, requireCompletion, diagnostics, message, busy, latest, baseline,
    stale: latest !== undefined && (latest.contractText !== draft || latest.report.gate.requireCompletion !== requireCompletion),
    edit, load, reset, validate, editValidated, changeCompletion, run, cancel, setBaseline,
  };
}

export type PlaygroundState = ReturnType<typeof usePlayground>;

export function downloadJson(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
