import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRACT_LIMITS } from "../../src/contract-schema.ts";
import { REPORT_LIMIT } from "../../src/report-schema.ts";

export const CLI_TIMEOUT_MS = 10_000;
const CLI_STDERR_LIMIT = 64 * 1024;
const cli = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
type Command = "validate" | "analyze";

export class ToolFailure extends Error {}

function invoke(command: Command, directory: string, signal: AbortSignal, timeoutMs: number) {
  return new Promise<{ exitCode: number; stdout: Buffer; hasStderr: boolean }>((resolve, reject) => {
    if (signal.aborted) {
      reject(new ToolFailure("CLI request canceled."));
      return;
    }

    const args = [cli, command, join(directory, "contract.json"), "--json"];
    if (command === "analyze") args.push("--gate");
    const child = spawn(process.execPath, args, {
      cwd: directory, env: {}, shell: false, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    const chunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let failure: ToolFailure | undefined;

    function fail(message: string) {
      if (failure) return;
      failure = new ToolFailure(message);
      child.kill("SIGKILL");
    }
    const abort = () => fail("CLI request canceled.");
    const timeout = setTimeout(() => fail("CLI execution timed out."), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      if (failure) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes > REPORT_LIMIT) fail("CLI response exceeded its stdout byte limit.");
      else chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > CLI_STDERR_LIMIT) fail("CLI diagnostics exceeded their byte limit.");
    });
    child.stdout.on("error", () => fail("Could not read the CLI response."));
    child.stderr.on("error", () => fail("Could not read CLI diagnostics."));
    child.on("error", () => fail("Could not run the CLI subprocess."));
    child.once("close", (exitCode) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      if (failure) reject(failure);
      else if (exitCode === null) reject(new ToolFailure("CLI subprocess ended without an exit status."));
      else resolve({ exitCode, stdout: Buffer.concat(chunks, stdoutBytes), hasStderr: stderrBytes > 0 });
    });
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}

export async function runCli(command: Command, contract: string, signal: AbortSignal, timeoutMs = CLI_TIMEOUT_MS) {
  if (!contract.isWellFormed()) throw new ToolFailure("Contract text must contain valid Unicode.");
  if (Buffer.byteLength(contract) > CONTRACT_LIMITS.bytes) {
    throw new ToolFailure(`Contract exceeds the ${CONTRACT_LIMITS.bytes / 1024} KiB UTF-8 input limit.`);
  }
  if (signal.aborted) throw new ToolFailure("CLI request canceled.");
  const directory = await mkdtemp(join(tmpdir(), "agentpreflight-mcp-"));
  try {
    await writeFile(join(directory, "contract.json"), contract, { flag: "wx", mode: 0o600 });
    return await invoke(command, directory, signal, timeoutMs);
  } finally {
    // invoke settles only after the child's close event, including cancellation.
    await rm(directory, { recursive: true, force: true });
  }
}
