import {
  closeSync, constants, fstatSync, linkSync, lstatSync, mkdtempSync,
  openSync, readSync, realpathSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { CliError, EXIT } from "./cli-arguments.ts";

function ioError(error: unknown, operation: string, path: string, exitCode?: number): never {
  if (error instanceof CliError) throw error;
  if (!(error instanceof Error) || !("code" in error)) throw error;
  throw new CliError(`Cannot ${operation} ${JSON.stringify(path)} (${error.code})`, exitCode);
}

export function readInput(path: string, maxBytes: number, exitCode: number = EXIT.invalid): Buffer {
  try {
    const descriptor = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!fstatSync(descriptor).isFile()) throw new CliError(`Expected a regular input file at ${JSON.stringify(path)}`, exitCode);
      const bytes = Buffer.alloc(maxBytes + 1);
      let size = 0;
      while (size < bytes.length) {
        const count = readSync(descriptor, bytes, size, bytes.length - size, null);
        if (count === 0) break;
        size += count;
      }
      return bytes.subarray(0, size);
    } finally {
      closeSync(descriptor);
    }
  } catch (error) {
    ioError(error, "read", path, exitCode);
  }
}

type Output = { path: string; text: string };

function planOutput({ path, text }: Output): Output {
  const name = basename(path);
  if (!name || name === "." || name === ".." || /[\\/]$/.test(path) || /[\u0000-\u001f\u007f-\u009f]/.test(path)) {
    throw new CliError(`Invalid output file path ${JSON.stringify(path)}`);
  }
  try {
    const directory = realpathSync(dirname(path));
    if (!statSync(directory).isDirectory()) throw new CliError(`Output parent must be a directory for ${JSON.stringify(path)}`);
    const resolved = join(directory, name);
    if (lstatSync(resolved, { throwIfNoEntry: false })) {
      throw new CliError(`Output already exists at ${JSON.stringify(path)}`);
    }
    return { path: resolved, text };
  } catch (error) {
    ioError(error, "prepare output at", path);
  }
}

export function writeOutputs(outputs: readonly Output[]): void {
  const planned = outputs.map(planOutput);
  if (new Set(planned.map(({ path }) => path)).size !== planned.length) {
    throw new CliError("Report and witness must use distinct output paths");
  }
  // Stage each file beside its destination and publish with an exclusive hard link.
  // A failed write cannot truncate an existing file or expose a partial new file.
  for (const { path, text } of planned) {
    try {
      const folder = mkdtempSync(join(dirname(path), ".agentpreflight-"));
      try {
        const temporary = join(folder, "output");
        writeFileSync(temporary, text, { flag: "wx", mode: 0o600 });
        linkSync(temporary, path);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    } catch (error) {
      ioError(error, "write", path);
    }
  }
}
