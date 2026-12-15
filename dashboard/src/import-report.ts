import { REPORT_LIMIT } from "../../src/report-schema.ts";
import type { PortableReport } from "../../src/report.ts";
import ReportWorker from "./report.worker.ts?worker&inline";

type Validation = { ok: true; report: PortableReport } | { ok: false; error: string };

export async function importReport(file: File, signal: AbortSignal): Promise<PortableReport> {
  if (file.size > REPORT_LIMIT) throw new Error("Report exceeds the 4 MiB import limit.");
  signal.throwIfAborted();
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new ReportWorker();
    let finished = false;
    function finish(result: Validation) {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      worker.terminate();
      if (result.ok) resolve(result.report);
      else reject(new Error(result.error));
    }
    const abort = () => finish({ ok: false, error: "Import canceled." });
    const timer = window.setTimeout(() => finish({ ok: false, error: "Validation timed out. Inspect this file with the CLI." }), 8_000);
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<Validation>) => finish(data);
    worker.onerror = () => finish({ ok: false, error: "The local report validator could not run. Check the dashboard server and try again." });
    try {
      worker.postMessage(bytes, [bytes]);
    } catch {
      finish({ ok: false, error: "The report could not be transferred to the local validator." });
    }
  });
}
