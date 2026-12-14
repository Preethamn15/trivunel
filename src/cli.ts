import { closeSync, openSync, readSync, writeFileSync } from "node:fs";
import { CONTRACT_LIMITS, CONTRACT_SCHEMA_V1 } from "./contract-schema.ts";
import { validateContract } from "./contract.ts";
import { analyzeDeclarative, DECLARATIVE_WITNESS_LIMIT, replayDeclarative } from "./declarative.ts";
import { isRecord } from "./model-input.ts";
import { analyzeVoucher, replayVoucher } from "./voucher.ts";
import { analyzeWarehouse, replayWarehouse } from "./warehouse.ts";

const MAX_INPUT_BYTES = 1_048_576;

function readInput(path: string, maxBytes: number): Buffer {
  const descriptor = openSync(path, "r");
  try {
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
}

function readJson(path: string): unknown {
  const bytes = readInput(path, MAX_INPUT_BYTES);
  if (bytes.byteLength > MAX_INPUT_BYTES) throw new Error("JSON input exceeds 1 MiB");
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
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
  if (command === "schema" && args.length === 1) {
    printJson(CONTRACT_SCHEMA_V1);
    return;
  }
  if (command === "validate" && modelPath && args.length === 2) {
    const result = validateContract(readInput(modelPath, CONTRACT_LIMITS.bytes));
    if (result.ok) printJson({ ok: true, schemaVersion: result.contract.schemaVersion, id: result.contract.id });
    else {
      printJson(result);
      process.exitCode = 2;
    }
    return;
  }
  if ((command === "analyze" || command === "analyze-contract") && modelPath &&
      (args.length === 2 || (args.length === 4 && option === "--export" && outputPath))) {
    const model = command === "analyze" ? readJson(modelPath) : null;
    const analysis = command === "analyze-contract" ? analyzeDeclarative(readInput(modelPath, CONTRACT_LIMITS.bytes))
      : modelAdapter(model).analyze(model);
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
  if (command === "replay-contract" && args.length === 3 && modelPath && option) {
    printJson(replayDeclarative(readInput(modelPath, CONTRACT_LIMITS.bytes), readInput(option, DECLARATIVE_WITNESS_LIMIT)));
    return;
  }
  throw new Error("Usage: node src/cli.ts schema | validate CONTRACT | analyze MODEL [--export WITNESS] | replay MODEL WITNESS | analyze-contract CONTRACT [--export WITNESS] | replay-contract CONTRACT WITNESS");
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}
