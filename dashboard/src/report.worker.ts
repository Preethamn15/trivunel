import { readReport } from "../../src/report-validation.ts";

self.addEventListener("message", ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    self.postMessage({ ok: true, report: readReport(new Uint8Array(data)) });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : "Report validation failed." });
  }
});
