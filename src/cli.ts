import { closeSync, openSync, readSync, writeFileSync } from "node:fs";
import { isRecord } from "./model-input.ts";
import { analyzeVoucher, replayVoucher } from "./voucher.ts";
import { analyzeWarehouse, replayWarehouse } from "./warehouse.ts";

const MAX_INPUT_BYTES = 1_048_576;

function readJson(path: string): unknown {
  const descriptor = openSync(path, "r");
  try {
    const bytes = Buffer.alloc(MAX_INPUT_BYTES + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = readSync(descriptor, bytes, size, bytes.length - size, null);
      if (count === 0) break;
      size += count;
    }
    if (size > MAX_INPUT_BYTES) throw new Error("JSON input exceeds 1 MiB");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
  } finally {
    closeSync(descriptor);
  }
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function modelAdapter(model: unknown) {
  if (isRecord(model) && model.workflow === "warehouse-compensation") {
    return { analyze: analyzeWarehouse, replay: replayWarehouse };
  }
  return { analyze: analyzeVoucher, replay: replayVoucher };
}

function main(args: string[]): void {
  const [command, modelPath, option, outputPath] = args;
  if (command === "analyze" && modelPath &&
      (args.length === 2 || (args.length === 4 && option === "--export" && outputPath))) {
    const model = readJson(modelPath);
    const analysis = modelAdapter(model).analyze(model);
    if (outputPath) {
      const witness = analysis.safety.counterexample;
      if (!witness) throw new Error("Analysis found no counterexample to export");
      writeFileSync(outputPath, `${JSON.stringify(witness, null, 2)}\n`, { flag: "wx" });
    }
    printJson(analysis);
    process.exitCode = {
      "pass-within-bounds": 0,
      violation: 1,
      "conditional-risk": 2,
      incomplete: 2,
    }[analysis.safety.status];
    return;
  }
  if (command === "replay" && args.length === 3 && modelPath && option) {
    const model = readJson(modelPath);
    printJson(modelAdapter(model).replay(model, readJson(option)));
    return;
  }
  throw new Error("Usage: node src/cli.ts analyze MODEL [--export NEW_WITNESS] or node src/cli.ts replay MODEL WITNESS");
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}
