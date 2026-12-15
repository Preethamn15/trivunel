import { AnalysisBoundsError, assembleAnalysis, canonicalJson, modelBinding, searchContract, witnessBasis } from "../../src/analysis.ts";
import { validateContract } from "../../src/contract.ts";
import { assembleReport, serializeAnalysis } from "../../src/report-assembly.ts";
import { ReportError } from "../../src/report-validation.ts";
import { sealWitness, witnessBody } from "../../src/witness-format.ts";
import { supportsBrowserAnalysis, unsupportedMessage } from "./analysis-protocol.ts";
import type { AnalysisRequest, WorkerReply } from "./analysis-protocol.ts";

async function hashJson(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

self.addEventListener("message", ({ data }: MessageEvent<AnalysisRequest>) => {
  void analyze(data).then((reply) => self.postMessage(reply));
}, { once: true });

async function analyze({ runId, revision, bytes, maxTransitions, maxStates, requireCompletion = false }: AnalysisRequest): Promise<WorkerReply> {
  const identity = { runId, revision };
  const start = performance.now();
  if (!supportsBrowserAnalysis()) {
    return { ...identity, status: "unsupported", message: unsupportedMessage };
  }
  try {
    const result = validateContract(new Uint8Array(bytes));
    if (!result.ok) return { ...identity, status: "invalid-contract", diagnostics: result.diagnostics };
    const { contract } = result;
    const validated = performance.now();
    const limits = {
      maxTransitions: maxTransitions ?? contract.bounds.maxTransitions,
      maxStates: maxStates ?? contract.bounds.maxStates,
    };
    self.postMessage({ ...identity, status: "exploring" } satisfies WorkerReply);
    let search: ReturnType<typeof searchContract>;
    try {
      search = searchContract(contract, limits);
    } catch (error) {
      if (error instanceof AnalysisBoundsError) return { ...identity, status: "invalid-bounds", message: error.message };
      throw error;
    }
    const explored = performance.now();
    const binding = modelBinding(contract, await hashJson(canonicalJson(contract)));
    const first = search.first;
    const body = first && witnessBody(await hashJson(binding), witnessBasis(contract), first.invariant, first.trace);
    const proof = body ? sealWitness(body, await hashJson(body)) : null;
    const hashed = performance.now();
    const analysis = assembleAnalysis(contract, binding, search, proof);
    const artifacts = serializeAnalysis(assembleReport(contract, analysis, requireCompletion));
    return { ...identity, status: "completed", ...artifacts, timings: {
      startedAt: performance.timeOrigin + start,
      validationMs: validated - start,
      explorationMs: explored - validated,
      hashingMs: hashed - explored,
      assemblyMs: performance.now() - hashed,
    } };
  } catch (error) {
    return error instanceof ReportError
      ? { ...identity, status: "artifact-limit", message: error.message }
      : { ...identity, status: "worker-error", message: "Local analysis failed. No report was produced." };
  }
}
