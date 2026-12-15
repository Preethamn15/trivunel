import { CONTRACT_LIMITS } from "../../src/contract-schema.ts";
import { validateContract } from "../../src/contract.ts";
import { supportsBrowserAnalysis, unsupportedMessage } from "./analysis-protocol.ts";
import type { AnalysisOptions, AnalysisResult, WorkerReply } from "./analysis-protocol.ts";
import AnalysisWorker from "./analysis.worker.ts?worker&inline";

const timeoutMs = 8_000;
let nextRunId = 0;

export function createBrowserAnalysis() {
  let active: { cancel: () => void } | undefined;

  function cancel() {
    active?.cancel();
  }

  function run(bytes: Uint8Array, { revision, maxStates, maxTransitions, requireCompletion }: AnalysisOptions): Promise<AnalysisResult> {
    cancel();
    const identity = { runId: ++nextRunId, revision };
    if (!supportsBrowserAnalysis()) {
      return Promise.resolve({ ...identity, status: "unsupported",
        message: unsupportedMessage });
    }
    if (bytes.byteLength > CONTRACT_LIMITS.bytes) {
      const validation = validateContract(bytes); // Reject by length before decoding or copying.
      if (!validation.ok) return Promise.resolve({ ...identity, status: "invalid-contract", diagnostics: validation.diagnostics });
    }
    const started = performance.now();
    let worker: Worker;
    try {
      worker = new AnalysisWorker();
    } catch {
      return Promise.resolve({ ...identity, status: "worker-error", message: "The analysis worker could not start." });
    }

    return new Promise((resolve) => {
      const run = { cancel: () => finish({ ...identity, status: "canceled" }) };
      active = run;
      function finish(result: AnalysisResult) {
        if (active !== run) return;
        active = undefined;
        window.clearTimeout(timer);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
        resolve(result);
      }
      const timeout = () => finish({ ...identity, status: "timed-out" });
      const timer = window.setTimeout(timeout, Math.max(0, timeoutMs - (performance.now() - started)));
      worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
        if (active !== run || !data || data.runId !== identity.runId || data.revision !== revision) return;
        const elapsed = performance.now() - started;
        if (elapsed >= timeoutMs) return timeout();
        if (data.status === "exploring") return;
        if (data.status !== "completed") return finish(data);
        const startupMs = Math.max(0, data.timings.startedAt - performance.timeOrigin - started);
        finish({ ...data, timings: { ...data.timings, startupMs, totalMs: elapsed } });
      };
      worker.onerror = (event) => {
        event.preventDefault();
        finish({ ...identity, status: "worker-error", message: "The analysis worker could not run." });
      };
      worker.onmessageerror = () => finish({ ...identity, status: "worker-error", message: "The worker result could not be read." });
      try {
        const input = new Uint8Array(bytes);
        worker.postMessage({ ...identity, maxStates, maxTransitions, requireCompletion, bytes: input.buffer }, [input.buffer]);
      } catch {
        finish({ ...identity, status: "worker-error", message: "The contract could not be transferred to the analysis worker." });
      }
    });
  }

  return { run, cancel };
}
