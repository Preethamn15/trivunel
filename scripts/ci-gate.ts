import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { EXIT } from "../src/cli-arguments.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const options = {
  contract: { type: "string" },
  output: { type: "string" },
  "require-completion": { type: "boolean" },
  "max-states": { type: "string" },
  "max-transitions": { type: "string" },
} as const;

const usage = "Usage: node scripts/ci-gate.ts --contract FILE --output NEW_DIRECTORY [--require-completion] [--max-states N] [--max-transitions N]";

function runGate(args: string[]): number {
  let config: ReturnType<typeof parseArgs<{ options: typeof options; tokens: true }>>;
  try {
    config = parseArgs({ args, options, tokens: true });
  } catch {
    process.stderr.write(`${usage}\n`);
    return EXIT.invalid;
  }
  const flags = config.tokens.flatMap((token) => token.kind === "option" ? [token.name] : []);
  const { values } = config;
  if (flags.length !== new Set(flags).size || !values.contract || !values.output) {
    process.stderr.write(`${usage}\n`);
    return EXIT.invalid;
  }

  // Preserve filesystem traversal, including symlink/.. and missing components.
  const contract = values.contract;
  let output: string;
  try {
    // A fresh directory prevents mixing this attempt with reports from earlier runs.
    mkdirSync(values.output, { mode: 0o700 });
    output = realpathSync.native(values.output);
  } catch (error) {
    if (error instanceof Error && "code" in error && ["EEXIST", "ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(String(error.code))) {
      process.stderr.write("Gate output must be a new, writable directory with an existing parent.\n");
      return EXIT.invalid;
    }
    throw error;
  }

  const reportPath = join(output, "analysis.json");
  const cliArgs = [cli, "analyze", "--gate", "--export-report", reportPath];
  if (values["require-completion"]) cliArgs.push("--require-completion");
  for (const limit of ["max-states", "max-transitions"] as const) {
    if (values[limit] !== undefined) cliArgs.push(`--${limit}`, values[limit]);
  }
  cliArgs.push("--", contract);

  const result = spawnSync(process.execPath, cliArgs, {
    encoding: "utf8",
    stdio: ["ignore", "inherit", "pipe"],
    timeout: 30_000,
    killSignal: "SIGKILL",
    maxBuffer: 256 * 1024,
  });
  const exitCode = result.status;
  let diagnostic = result.stderr ?? "";
  const failedProcess = result.error || exitCode === null || exitCode < EXIT.success || exitCode > EXIT.completion;
  const reportPresent = lstatSync(reportPath, { throwIfNoEntry: false })?.isFile() ?? false;
  const missingReport = exitCode === EXIT.success && !reportPresent;
  const gateExit = failedProcess || missingReport ? EXIT.internal : exitCode;
  if (failedProcess) diagnostic += "The CLI did not finish with a recognized exit code.\n";
  if (missingReport) diagnostic += "The CLI reported success without producing a report.\n";
  diagnostic = diagnostic.replaceAll(JSON.stringify(contract), '"<contract>"')
    .replaceAll(output, "<output>").replaceAll(`${process.cwd()}${sep}`, "");
  writeFileSync(join(output, "diagnostics.txt"), diagnostic, { flag: "wx", mode: 0o600 });
  writeFileSync(join(output, "exit.json"), `${JSON.stringify({ exitCode: gateExit, cliExitCode: exitCode, reportPresent })}\n`, {
    flag: "wx", mode: 0o600,
  });
  if (diagnostic) process.stderr.write(diagnostic);
  return gateExit;
}

try {
  process.exitCode = runGate(process.argv.slice(2));
} catch {
  process.stderr.write("The gate could not finish or preserve its artifacts.\n");
  process.exitCode = EXIT.internal;
}
