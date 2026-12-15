import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { arch, cpus, tmpdir, type } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { preview } from "vite";

const dashboard = fileURLToPath(new URL("../", import.meta.url));
const repo = fileURLToPath(new URL("../../", import.meta.url));
const diagnosticsLimit = 256 * 1024;
const fixtures = new URL("../../fixtures/contracts/", import.meta.url);
const fixture = (name) => readFileSync(new URL(`${name}.json`, fixtures), "utf8");
const branching = readFileSync(new URL("../../fixtures/benchmarks/branching-1023.json", import.meta.url), "utf8");
const parity = [];
let browser, server, base, scratch, cancellation;

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), "agentpreflight-browser-"));
  browser = await chromium.launch();
  server = await preview({ root: dashboard, base: "/review/", preview: { host: "127.0.0.1", port: 0, strictPort: true } });
  base = server.resolvedUrls.local[0];
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

async function open(t, setup) {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  if (setup) await setup(page);
  const response = await page.goto(new URL("analysis-spike.html", base).href);
  assert.equal(response.status(), 200);
  await page.waitForFunction(() => window.analysisSpike !== undefined);
  return page;
}

function run(page, raw, options = {}) {
  return page.evaluate(({ raw, options }) => {
    const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : new Uint8Array(raw);
    return window.analysisSpike.run(bytes, { revision: 1, ...options });
  }, { raw, options });
}

function cli(exit, ...args) {
  const result = spawnSync(process.execPath, ["src/cli.ts", ...args], { cwd: repo, timeout: 12_000, maxBuffer: 5 * 1024 * 1024 });
  assert.ifError(result.error);
  assert.equal(result.status, exit, result.stderr.toString());
  assert.equal(result.stderr.toString(), "");
  return result.stdout;
}

function extendBranching(levels, maxStates = 10_000) {
  const model = JSON.parse(branching);
  model.id = `branching-${levels}`;
  model.steps.step9.on.NEXT = "step10";
  for (let level = 10; level <= levels; level++) {
    model.facts[`branch${level}`] = { type: "bool", initial: false };
    model.tools[`write${level}`] = { ...model.tools.write9, effects: [["set", `branch${level}`, true]] };
    model.steps[`step${level}`] = {
      tool: `write${level}`, operation: `branch:${level}`, on: { NEXT: level === levels ? "done" : `step${level + 1}` },
    };
  }
  model.bounds = { ...model.bounds, maxTransitions: levels, maxStates };
  return JSON.stringify(model);
}

function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value && typeof value === "object") return Object.fromEntries(
    Object.entries(value).reverse().map(([key, item]) => [key, reverseKeys(item)]));
  return value;
}

async function parityCase(page, name, raw, exit, options = {}) {
  const model = join(scratch, `${name}.json`);
  const cliWitness = join(scratch, `${name}-cli-witness.json`);
  writeFileSync(model, raw);
  const output = await run(page, raw, options);
  assert.equal(output.status, "completed", JSON.stringify(output));
  const report = JSON.parse(output.reportText);
  const flags = [];
  if (options.requireCompletion) flags.push("--require-completion");
  if (options.maxStates !== undefined) flags.push("--max-states", String(options.maxStates));
  if (options.maxTransitions !== undefined) flags.push("--max-transitions", String(options.maxTransitions));
  if (report.counterexamples.length) flags.push("--export-witness", cliWitness);
  const fresh = cli(exit, "analyze", model, "--json", ...flags);
  assert.deepEqual(Buffer.from(output.reportText), fresh, name);
  assert.ok(output.reportText.endsWith("\n"), name);

  if (output.witnessText !== undefined) {
    const savedReport = join(scratch, `${name}-browser-report.json`);
    const savedWitness = join(scratch, `${name}-browser-witness.json`);
    assert.deepEqual(Buffer.from(output.witnessText), readFileSync(cliWitness));
    writeFileSync(savedReport, output.reportText);
    writeFileSync(savedWitness, output.witnessText);
    for (const artifact of [savedReport, savedWitness]) {
      const replayed = JSON.parse(cli(0, "replay", model, artifact, "--json").toString());
      assert.equal(replayed.status, "reproduced");
      assert.deepEqual(replayed.witness, JSON.parse(output.witnessText));
    }
  } else {
    assert.equal(report.counterexamples.length, 0, name);
  }

  parity.push({ name, verdict: report.verdict, gate: report.gate.reason, effective: report.bounds.effective,
    completionRequired: report.gate.requireCompletion, states: report.coverage.statesExplored,
    sha256: createHash("sha256").update(fresh).digest("hex"), bytes: fresh.byteLength,
    witness: output.witnessText !== undefined });
  return output.reportText;
}

test("all ten authored fixtures produce identical CLI and browser report and witness bytes", async (t) => {
  const page = await open(t);
  const exits = {
    "artifact-publication-repaired": 0, "artifact-publication-unknown": 0, "artifact-publication-unsafe": 1,
    voucher: 1, "voucher-repaired": 0, "voucher-unknown": 3,
    warehouse: 1, "warehouse-abort": 1, "warehouse-repaired": 0, "warehouse-unknown": 3,
  };
  assert.deepEqual(readdirSync(fixtures).sort(), Object.keys(exits).map((name) => `${name}.json`).sort());
  for (const [name, exit] of Object.entries(exits)) {
    await parityCase(page, name, fixture(name), exit, { requireCompletion: name.endsWith("-repaired") });
  }
});

test("CLI parity holds at cutoffs, for zero-transition witnesses, and under canonical normalization", async (t) => {
  const page = await open(t);
  const safe = fixture("voucher-repaired");
  const unsafe = fixture("voucher");
  const zero = JSON.parse(safe);
  zero.bounds.maxTransitions = 0;
  const initial = structuredClone(zero);
  initial.invariants.push({ id: "INITIAL_ISSUE_REQUIRED", require: [["gte", "issued", 1]] });
  const review = JSON.parse(safe);
  review.steps.issue.on.ACK = "review";
  review.terminals = { review: "review" };
  review.invariants = review.invariants.filter(({ at }) => !at);

  await parityCase(page, "state-cutoff", safe, 4, { maxStates: 2 });
  await parityCase(page, "transition-cutoff", safe, 4, { maxTransitions: 1 });
  await parityCase(page, "authored-zero-transition", JSON.stringify(zero), 4);
  await parityCase(page, "effective-zero-transition", safe, 4, { maxTransitions: 0 });
  const zeroReport = await parityCase(page, "initial-violation", JSON.stringify(initial), 1);
  assert.deepEqual(JSON.parse(zeroReport).counterexamples[0].witness.proof.trace.steps, []);
  await parityCase(page, "review-only-default", JSON.stringify(review), 0);
  await parityCase(page, "review-only-completion-required", JSON.stringify(review), 7, { requireCompletion: true });

  const canonical = await parityCase(page, "unsafe-repeat", unsafe, 1);
  const reordered = await parityCase(page, "reordered-keys", JSON.stringify(reverseKeys(JSON.parse(unsafe))), 1);
  const signedZero = await parityCase(page, "signed-zero", unsafe.replace('"initial": 0', '"initial": -0'), 1);
  assert.match(unsafe, /"initial": 0/);
  assert.equal(canonical, reordered);
  assert.equal(canonical, signedZero);
  assert.equal(canonical, (await run(page, unsafe)).reportText);
  await parityCase(page, "branching-1023", branching, 0);
  await parityCase(page, "state-ceiling-10000", extendBranching(13), 4);

  const alternatives = JSON.parse(branching);
  for (let index = 1; index <= 4; index++) alternatives.tools[`write${index}`].deduplication = "unknown";
  const worlds = await parityCase(page, "sixteen-assumption-worlds", JSON.stringify(alternatives), 4, { maxTransitions: 0 });
  assert.equal(JSON.parse(worlds).assumptionWorlds.length, 16);
});

function noArtifacts(result, status) {
  assert.equal(result.status, status, JSON.stringify(result));
  for (const field of ["verdict", "gate", "witnessText", "reportText"]) assert.ok(!(field in result), field);
}

test("untrusted JSON, byte limits, schema, references and effective bounds fail closed", async (t) => {
  const page = await open(t);
  const invalid = JSON.parse(fixture("voucher"));
  invalid.start = "missing";
  const excessWorlds = JSON.parse(branching);
  for (let index = 1; index <= 5; index++) excessWorlds.tools[`write${index}`].deduplication = "unknown";
  for (const [raw, expected] of [
    ["{", "malformed-json"],
    ['{"id":"first","\\u0069d":"second"}', "duplicate-key"],
    [" ".repeat(diagnosticsLimit + 1), "input-limit"],
    ["é".repeat(diagnosticsLimit / 2 + 1), "input-limit"],
    [[0xc0, 0xaf], "invalid-utf8"],
    ['"\\uD800"', "invalid-unicode"],
    [`\ufeff${fixture("voucher")}`, "malformed-json"],
    ['{"schemaVersion":9}', "unsupported-version"],
    [JSON.stringify(invalid), "invalid-reference"],
    [JSON.stringify(excessWorlds), "assumption-limit"],
  ]) {
    const output = await run(page, raw);
    noArtifacts(output, "invalid-contract");
    assert.ok(output.diagnostics.some(({ code }) => code === expected), JSON.stringify(output.diagnostics));
  }
  const invalidShape = await run(page, '{"schemaVersion":1}');
  noArtifacts(invalidShape, "invalid-contract");
  assert.ok(invalidShape.diagnostics.length > 0);
  for (const options of [{ maxStates: 0 }, { maxStates: 10_001 }, { maxTransitions: -1 }]) {
    noArtifacts(await run(page, fixture("voucher"), options), "invalid-bounds");
  }
});

test("worker construction and startup errors yield no report", async (t) => {
  const failedConstructor = await open(t, (page) => page.addInitScript(() => {
    window.Worker = class { constructor() { throw new Error("test worker constructor failure"); } };
  }));
  noArtifacts(await run(failedConstructor, fixture("voucher-repaired")), "worker-error");

  const failedStartup = await open(t, (page) => page.addInitScript(() => {
    window.Worker = class extends Worker {
      constructor() {
        const blob = new Blob(['throw new Error("test worker startup failure")'], { type: "text/javascript" });
        const url = URL.createObjectURL(blob);
        try {
          super(url);
        } finally {
          URL.revokeObjectURL(url);
        }
      }
    };
  }));
  noArtifacts(await run(failedStartup, fixture("voucher-repaired")), "worker-error");
});

test("an admitted run snapshots the bytes, revision and options before returning", async (t) => {
  const page = await open(t);
  const result = await page.evaluate(async (raw) => {
    const bytes = new TextEncoder().encode(raw);
    const options = { revision: 17, requireCompletion: true };
    const pending = window.analysisSpike.run(bytes, options);
    bytes.fill(0);
    options.revision++;
    options.requireCompletion = false;
    return pending;
  }, fixture("voucher-repaired"));
  assert.equal(result.status, "completed");
  assert.equal(result.revision, 17);
  assert.equal(JSON.parse(result.reportText).gate.requireCompletion, true);
});

test("a real insecure origin denies analysis before starting a worker", async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  await page.route("http://insecure.test/**", async (route) => {
    const relative = new URL(route.request().url()).pathname.slice(1);
    const pathname = join(dashboard, "dist", relative);
    await route.fulfill({ path: pathname, contentType: relative.endsWith(".js") ? "text/javascript" : "text/html" });
  });
  await page.goto("http://insecure.test/analysis-spike.html");
  await page.waitForFunction(() => window.analysisSpike !== undefined);
  assert.equal(await page.evaluate(() => window.isSecureContext), false);
  noArtifacts(await run(page, fixture("voucher-repaired")), "unsupported");
});

test("the CSP-protected browser harness analyzes and downloads offline without storing contracts", async (t) => {
  const page = await open(t);
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  assert.match(policy, /connect-src 'none'/);
  assert.match(policy, /worker-src 'self' blob:/);
  const requests = [];
  page.context().on("request", (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Run analysis" }).click();
  await page.getByRole("status").getByText("violation").waitFor();
  const pending = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download report" }).click();
  const download = await pending;
  const path = await download.path();
  const expected = cli(1, "analyze", fileURLToPath(new URL("voucher.json", fixtures)), "--json");
  assert.deepEqual(readFileSync(path), expected);
  assert.deepEqual(requests, []);
  assert.deepEqual(await page.evaluate(async () => ({
    local: localStorage.length, session: sessionStorage.length, databases: await indexedDB.databases(), cookies: document.cookie,
  })), { local: 0, session: 0, databases: [], cookies: "" });
});

function observeWorkers(page) {
  return page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.workerProbe = { terminated: 0, constructed: 0, onReply: null };
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        window.workerProbe.constructed++;
      }
      set onmessage(callback) {
        super.onmessage = callback && ((event) => {
          const deliver = () => callback(event);
          if (window.workerProbe.onReply?.(event.data, deliver) !== true) deliver();
        });
      }
      terminate() {
        window.workerProbe.terminated++;
        super.terminate();
      }
    };
  });
}

test("canceling on active exploration terminates the real worker and leaves no artifacts", async (t) => {
  const page = await open(t, observeWorkers);
  cancellation = await page.evaluate(async (raw) => {
    const samples = [];
    for (let index = 0; index < 10; index++) {
      let requestedAt;
      window.workerProbe.onReply = ({ status }) => {
        if (status !== "exploring") return false;
        requestedAt = performance.now();
        window.analysisSpike.cancel();
        return true;
      };
      const result = await window.analysisSpike.run(new TextEncoder().encode(raw), { revision: index });
      samples.push({ status: result.status, ms: performance.now() - requestedAt, keys: Object.keys(result).sort() });
    }
    return { samples, terminated: window.workerProbe.terminated, constructed: window.workerProbe.constructed };
  }, extendBranching(13));
  assert.equal(cancellation.terminated, 10);
  assert.equal(cancellation.constructed, 10);
  for (const { status, ms, keys } of cancellation.samples) {
    assert.equal(status, "canceled");
    assert.ok(Number.isFinite(ms));
    assert.deepEqual(keys, ["revision", "runId", "status"]);
  }
});

test("late real results cannot undo cancellation, timeout or a newer run", { timeout: 20_000 }, async (t) => {
  const page = await open(t, observeWorkers);
  const observed = await page.evaluate(async ({ safe, unsafe }) => {
    const bytes = (raw) => new TextEncoder().encode(raw);
    async function hold(revision) {
      let ready;
      const held = new Promise((resolve) => { ready = resolve; });
      window.workerProbe.onReply = (result, deliver) => {
        if (result.status !== "completed" || result.revision !== revision) return false;
        ready(deliver);
        return true;
      };
      const output = window.analysisSpike.run(bytes(safe), { revision });
      return { output, deliver: await held };
    }
    const canceled = await hold(1);
    window.analysisSpike.cancel();
    canceled.deliver();

    const old = await hold(2);
    const replacement = window.analysisSpike.run(bytes(unsafe), { revision: 3 });
    old.deliver();
    const current = await replacement;

    const timed = await hold(4);
    const timeout = await timed.output;
    timed.deliver();
    return { canceled: await canceled.output, old: await old.output, replacement: current, timeout,
      terminated: window.workerProbe.terminated };
  }, { safe: fixture("voucher-repaired"), unsafe: fixture("voucher") });
  noArtifacts(observed.canceled, "canceled");
  noArtifacts(observed.old, "canceled");
  noArtifacts(observed.timeout, "timed-out");
  assert.equal(observed.replacement.status, "completed");
  assert.equal(JSON.parse(observed.replacement.reportText).verdict, "violation");
  assert.equal(observed.replacement.revision, 3);
  assert.equal(new Set([observed.canceled, observed.old, observed.replacement, observed.timeout].map(({ runId }) => runId)).size, 4);
  assert.equal(observed.terminated, 4);
});

function percentiles(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const rounded = (value) => Number(value.toFixed(3));
  return { p50: rounded(sorted[Math.ceil(sorted.length * 0.5) - 1]),
    p95: rounded(sorted[Math.ceil(sorted.length * 0.95) - 1]), max: rounded(sorted.at(-1)) };
}

test("measure fresh-worker startup, exploration, hashing and canonical assembly with actual browser analysis", async (t) => {
  const page = await open(t);
  const measurements = [];
  for (const [name, raw] of [
    ["voucher-unsafe", fixture("voucher")], ["warehouse", fixture("warehouse")],
    ["artifact-publication-repaired", fixture("artifact-publication-repaired")],
    ["branching-1023", branching], ["state-ceiling-10000", extendBranching(13)],
  ]) {
    const trials = [];
    let anchor;
    for (let index = 0; index < 23; index++) {
      const output = await run(page, raw);
      assert.equal(output.status, "completed", JSON.stringify(output));
      anchor ??= output.reportText;
      assert.equal(output.reportText, anchor);
      if (index >= 3) trials.push(output.timings);
    }
    const report = JSON.parse(anchor);
    const groups = ["startupMs", "validationMs", "explorationMs", "hashingMs", "assemblyMs", "totalMs"];
    measurements.push({ name, states: report.coverage.statesExplored, verdict: report.verdict, samples: trials.length,
      milliseconds: Object.fromEntries(groups.map((key) => [key, percentiles(trials.map((timings) => timings[key]))])) });
  }
  const memory = await page.evaluate(() => ({
    crossOriginIsolated, preciseApiAvailable: typeof performance.measureUserAgentSpecificMemory === "function",
  }));
  const summary = {
    environment: { chromium: browser.version(), platform: `${type()} ${arch()}`, cpu: cpus()[0]?.model },
    method: "Three warmups and twenty timed runs with a new Chromium worker per run. Startup spans worker construction, transfer, and script startup. Hashing includes Web Crypto awaits. Assembly includes canonical serialization and both artifact budgets. Timings exclude Playwright transport and are absent from reports.",
    measurements, memory, parity,
    ...(cancellation ? { cancellation: { trials: cancellation.samples.length, workersTerminated: cancellation.terminated,
      method: "Elapsed from the worker exploration notice to resolution of cancel on the page.",
      milliseconds: percentiles(cancellation.samples.map(({ ms }) => ms)) } } : {}),
  };
  if (process.env.BROWSER_ANALYSIS_EVIDENCE) writeFileSync(process.env.BROWSER_ANALYSIS_EVIDENCE, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary.measurements));
});
