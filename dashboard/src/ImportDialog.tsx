import { useEffect, useRef, useState } from "react";
import type { PortableReport } from "../../src/report.ts";
import { cliExample } from "./examples.ts";
import { importReport } from "./import-report.ts";
import { Icon } from "./ui.tsx";

export function ImportDialog({ onClose, onImport }: {
  onClose: () => void;
  onImport: (report: PortableReport, filename: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const commands = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState("");
  const [copyText, setCopyText] = useState("");

  useEffect(() => {
    dialog.current?.showModal();
    return () => request.current?.abort();
  }, []);

  async function load(files: FileList | null) {
    if (!files?.length || request.current) return;
    if (files.length !== 1) {
      setError("Choose one portable JSON report at a time.");
      return;
    }
    const file = files[0];
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const report = await importReport(file, controller.signal);
      if (!controller.signal.aborted && dialog.current?.open) onImport(report, file.name);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not read this report.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(cliExample);
      setCopyText("Commands copied.");
    } catch {
      commands.current?.focus();
      commands.current?.select();
      setCopyText("Commands selected for copying.");
    }
  }

  function cancelImport() {
    request.current?.abort();
  }

  return <dialog className="import-dialog" ref={dialog} onCancel={cancelImport} onClose={() => {
    cancelImport();
    onClose();
  }} aria-labelledby="import-heading">
    <div className="dialog-head">
      <div><h2 id="import-heading">Import a portable report</h2><p>Inspect a local report. Imported verdicts are unverified claims until reproduced.</p></div>
      <button type="button" className="icon-button" onClick={() => {
        cancelImport();
        dialog.current?.close();
      }} aria-label="Close import dialog"><Icon name="close" /></button>
    </div>
    <label className={`drop-zone ${over ? "dragging" : ""}`}
      onDragOver={(event) => { event.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); void load(event.dataTransfer.files); }}>
      <input type="file" aria-label="Portable report file" accept=".json,application/json" disabled={busy}
        onChange={(event) => { void load(event.currentTarget.files); event.currentTarget.value = ""; }} />
      <Icon name="upload" size={24} />
      <strong>{busy ? "Validating report…" : "Choose a JSON report or drop it here"}</strong>
      <span>Report v1 · up to 4 MiB</span>
    </label>
    {busy && <p className="status-note" role="status">Checking report format and consistency.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <section className="cli-help" aria-labelledby="cli-help-title">
      <div className="split"><h3 id="cli-help-title">Generate a report with the CLI</h3>
        <button type="button" className="text-button" onClick={() => void copy()}>Copy commands</button></div>
      <textarea readOnly rows={3} ref={commands} value={cliExample} aria-label="CLI commands" spellCheck={false} />
      {copyText && <p className="status-note" role="status">{copyText}</p>}
    </section>
  </dialog>;
}
