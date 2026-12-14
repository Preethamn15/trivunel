import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { arch, availableParallelism, cpus, release, totalmem, type } from "node:os";
import { performance } from "node:perf_hooks";
import { analyzeDeclarative } from "../src/declarative.ts";
import { hashJson } from "../src/witness.ts";

const runs = 20;
const warmups = 3;
const mib = (bytes: number) => Number((bytes / 2 ** 20).toFixed(2));
const milliseconds = (value: number) => Number(value.toFixed(3));

function benchmark(path: string) {
  const input = readFileSync(new URL(`../fixtures/${path}`, import.meta.url));
  let reference = "";
  for (let index = 0; index < warmups; index++) {
    const current = JSON.stringify(analyzeDeclarative(input));
    if (reference) assert.equal(current, reference);
    reference = current;
  }
  const before = process.memoryUsage();
  let rssMax = before.rss;
  let heapMax = before.heapUsed;
  const elapsed = [];
  for (let index = 0; index < runs; index++) {
    const start = performance.now();
    const report = analyzeDeclarative(input);
    elapsed.push(performance.now() - start);
    const memory = process.memoryUsage();
    rssMax = Math.max(rssMax, memory.rss);
    heapMax = Math.max(heapMax, memory.heapUsed);
    assert.equal(JSON.stringify(report), reference);
  }
  elapsed.sort((a, b) => a - b);
  const report = JSON.parse(reference);
  return {
    path, runs, warmups, states: report.coverage.statesExplored, verdict: report.safety.status,
    milliseconds: { min: milliseconds(elapsed[0]), p50: milliseconds(elapsed[Math.ceil(runs * 0.5) - 1]),
      p95: milliseconds(elapsed[Math.ceil(runs * 0.95) - 1]), max: milliseconds(elapsed[runs - 1]) },
    sampledProcessMiB: { rssBefore: mib(before.rss), rssMax: mib(rssMax), heapBefore: mib(before.heapUsed), heapMax: mib(heapMax) },
    reportSha256: hashJson(report),
  };
}

const requested = process.argv.slice(2);
const paths = requested.length ? requested : [
  "contracts/voucher-repaired.json", "contracts/warehouse.json", "contracts/artifact-publication-repaired.json", "benchmarks/branching-1023.json",
];
const report = {
  environment: { node: process.version, os: type(), release: release(), arch: arch(), cpu: cpus()[0]?.model,
    logicalCpus: cpus().length, availableParallelism: availableParallelism(), ramMiB: mib(totalmem()) },
  measurement: "Validation, compilation, exploration and report construction in one process. Excludes file reads, CLI startup, and report serialization from the timer. Memory is sampled at trial boundaries and is process-wide.",
  results: paths.map(benchmark),
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
