import type { ContractDiagnostic } from "../../src/contract-diagnostics.ts";

export type RunIdentity = { runId: number; revision: number };
export type AnalysisOptions = { revision: number; maxTransitions?: number; maxStates?: number; requireCompletion?: boolean };
export type AnalysisRequest = RunIdentity & Omit<AnalysisOptions, "revision"> & { bytes: ArrayBuffer };

export type WorkerTimings = {
  startedAt: number;
  validationMs: number;
  explorationMs: number;
  hashingMs: number;
  assemblyMs: number;
};

type Completed = {
  status: "completed";
  reportText: string;
  witnessText?: string;
  timings: WorkerTimings;
};

type Failure = { status: "unsupported" | "worker-error" | "artifact-limit" | "invalid-bounds"; message: string };
type InvalidContract = { status: "invalid-contract"; diagnostics: ContractDiagnostic[] };
export type WorkerReply = RunIdentity & (Completed | Failure | InvalidContract | { status: "exploring" });
export type AnalysisResult = RunIdentity & (
  | (Omit<Completed, "timings"> & { timings: WorkerTimings & { startupMs: number; totalMs: number } })
  | Failure | InvalidContract | { status: "canceled" | "timed-out" }
);

export const unsupportedMessage = "Browser analysis requires a modern browser on HTTPS or trusted loopback.";

export function supportsBrowserAnalysis(): boolean {
  return globalThis.isSecureContext && typeof globalThis.crypto?.subtle?.digest === "function" &&
    typeof String.prototype.isWellFormed === "function";
}
