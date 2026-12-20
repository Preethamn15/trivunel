import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { arch, cpus, tmpdir, type } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import axe from "axe-core";
import { chromium } from "playwright";
import { preview } from "vite";

const dashboard = fileURLToPath(new URL("../", import.meta.url));
const repo = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = new URL("../../fixtures/contracts/", import.meta.url);
const fixture = (name) => readFileSync(new URL(`${name}.json`, fixtures), "utf8");
const branching = readFileSync(new URL("../../fixtures/benchmarks/branching-1023.json", import.meta.url), "utf8");
const screenshots = process.env.PLAYGROUND_SCREENSHOTS;
const parity = [];
let browser, server, base, scratch;

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), "agentpreflight-product-"));
  browser = await chromium.launch();
  server = await preview({ root: dashboard, base: "/review/", preview: { host: "127.0.0.1", port: 0, strictPort: true } });
  base = server.resolvedUrls.local[0];
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

const button = (page, name) => page.getByRole("button", { name, exact: true });
const heading = (page, name) => page.getByRole("heading", { name, exact: true });
const nav = (page, name) => button(page.getByRole("navigation", { name: "Workspace" }), name);
const view = (page, name) => button(page.getByRole("navigation", { name: "Analysis views" }), name);
const editor = (page) => page.getByLabel("Contract JSON", { exact: true });
const metrics = (page) => page.getByLabel("Analysis summary");
const witness = (page) => page.getByRole("region", { name: "Counterexample", exact: true });
const guarantee = (page) => page.getByLabel("Declared provider deduplication", { exact: true });
const ready = (locator) => locator.waitFor({ state: "visible" });

async function open(t, { setup, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, ...options });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(6_000);
  const errors = [];
  const external = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (entry) => { if (entry.type() === "error") errors.push(entry.text()); });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== new URL(base).origin) external.push(url.origin);
  });
  t.after(() => { assert.deepEqual(errors, []); assert.deepEqual(external, []); });
  if (setup) await setup(page);
  assert.equal((await page.goto(base)).status(), 200);
  await ready(heading(page, "Find failures before agents act"));
  return { page, context };
}

async function screenshot(page, name) {
  if (!screenshots) return;
  mkdirSync(screenshots, { recursive: true });
  await page.evaluate(() => document.activeElement?.blur());
  await page.screenshot({ path: join(screenshots, `${name}.png`), animations: "disabled", fullPage: true });
}

async function analyze(page, verdict) {
  await button(page, "Analyze").click();
  await ready(metrics(page).getByText(verdict, { exact: true }).first());
  await ready(page.getByText("Browser analysis", { exact: true }));
}

async function download(page, name) {
  const pending = page.waitForEvent("download");
  await button(page, name).click();
  const result = await pending;
  return readFileSync(await result.path());
}

function cli(exit, ...args) {
  const result = spawnSync(process.execPath, ["src/cli.ts", ...args], { cwd: repo, timeout: 12_000, maxBuffer: 5 * 1024 * 1024 });
  assert.ifError(result.error);
  assert.equal(result.status, exit, result.stderr.toString());
  assert.equal(result.stderr.toString(), "");
  return result.stdout;
}

async function checkExports(page, name, draft, exit, requireCompletion = false) {
  const [contractPath, reportPath, witnessPath] = ["contract", "report", "witness"].map((kind) => join(scratch, `${name}-${kind}.json`));
  const contractBytes = await download(page, "Export analyzed contract");
  assert.deepEqual(contractBytes, Buffer.from(draft));
  writeFileSync(contractPath, contractBytes);
  const reportBytes = await download(page, "Export report");
  const report = JSON.parse(reportBytes);
  const extra = report.counterexamples.length ? ["--export-witness", witnessPath] : [];
  const expected = cli(exit, "analyze", contractPath, "--json", ...(requireCompletion ? ["--require-completion"] : []), ...extra);
  assert.deepEqual(reportBytes, expected);
  assert.ok(reportBytes.toString().endsWith("\n"));
  if (extra.length) {
    writeFileSync(reportPath, reportBytes);
    const witnessBytes = await download(page, "Export counterexample");
    assert.deepEqual(witnessBytes, readFileSync(witnessPath));
    const exported = join(scratch, `${name}-browser-witness.json`);
    writeFileSync(exported, witnessBytes);
    for (const artifact of [reportPath, exported]) {
      const result = JSON.parse(cli(0, "replay", contractPath, artifact, "--json"));
      assert.equal(result.status, "reproduced");
      assert.deepEqual(result.witness, JSON.parse(witnessBytes));
    }
  } else {
    assert.equal(await button(page, "Export counterexample").count(), 0);
  }
  parity.push({ name, exit, verdict: report.verdict, states: report.coverage.statesExplored, bounds: report.bounds.effective,
    sha256: createHash("sha256").update(reportBytes).digest("hex"), witnessed: extra.length > 0, requireCompletion });
  return report;
}

test("home through guided voucher analysis, exact path, comparison, export, replay and report import", { timeout: 30_000 }, async (t) => {
  const { page } = await open(t);
  await page.waitForFunction(() => document.title === "Home | Trivunel");
  const mark = page.locator(".brand-mark");
  assert.equal(await mark.evaluate((image) => image.complete && image.naturalWidth > 0), true);
  assert.match(await page.locator('link[rel="icon"]').getAttribute("href"), /trivunel\.svg$/);
  await screenshot(page, "home");
  await button(page, "Open playground").click();
  await button(page, "Load example").click();
  await ready(heading(page, "Contract editor"));
  await screenshot(page, "playground");
  const unsafe = await editor(page).inputValue();
  await analyze(page, "Violation");
  await screenshot(page, "result-unsafe");
  await checkExports(page, "same-key-absent", unsafe, 1);
  await button(page, "Pin as baseline").click();
  await view(page, "Counterexample").click();
  await ready(witness(page).getByText("No violation reached in this prefix", { exact: false }));
  await ready(witness(page).getByRole("region", { name: "Controller observation" }).getByText("TIMEOUT", { exact: true }));
  await ready(witness(page).getByRole("region", { name: "External world" }).getByText("TIMEOUT_APPLIED", { exact: true }));
  await button(page, "Next transition").click();
  await ready(witness(page).getByText("Duplicate external effect", { exact: true }));
  await ready(witness(page).getByText("First violation", { exact: true }));
  await screenshot(page, "counterexample");
  await view(page, "Workflow").click();
  const graph = page.getByRole("region", { name: "Contract graph" });
  await ready(graph.getByText("TIMEOUT · retry", { exact: true }));
  await ready(graph.getByText("TIMEOUT · exhausted", { exact: true }));
  assert.equal(await graph.locator(".edge-selected > title").textContent(), "issue to complete · ACK (forward)");
  await ready(page.getByText("issue/outcome/TIMEOUT_APPLIED", { exact: true }));
  await screenshot(page, "workflow");

  await button(page, "Return to editor").click();
  await guarantee(page).selectOption("guaranteed");
  await ready(page.getByText("Stale result. The draft or run settings have changed.", { exact: true }));
  const repaired = await editor(page).inputValue();
  assert.equal(JSON.parse(repaired).tools.issueVoucher.deduplication, "guaranteed");
  await button(page, "View saved result").click();
  await ready(page.getByText(/Stale result. The current editor draft/));
  assert.deepEqual(await download(page, "Export analyzed contract"), Buffer.from(unsafe));
  await button(page, "Return to editor").click();
  assert.equal(await editor(page).inputValue(), repaired);
  await analyze(page, "Bounded pass");
  await screenshot(page, "result-repaired");
  await checkExports(page, "same-key-guaranteed", repaired, 0);
  await view(page, "Compare").click();
  await ready(heading(page, "Before and after"));
  const diff = page.getByLabel("Before and after");
  await ready(diff.getByText("Declared provider guarantees", { exact: false }));
  await ready(diff.getByText(/Both contracts declare same-key retries/));
  await ready(diff.getByText("Guaranteed", { exact: true }));
  await ready(diff.getByText("Absent", { exact: true }));
  assert.match(await diff.getByRole("heading", { name: /Request keys/ }).textContent(), /Unchanged/);
  await screenshot(page, "comparison");

  await button(page, "Return to editor").click();
  await guarantee(page).selectOption("unknown");
  const unknown = await editor(page).inputValue();
  await analyze(page, "Conditional risk");
  await screenshot(page, "result-conditional");
  await checkExports(page, "same-key-unknown", unknown, 3);

  await button(page, "Import report").click();
  const reportPath = join(scratch, "same-key-unknown-report.json");
  await page.getByLabel("Portable report file").setInputFiles(reportPath);
  await ready(page.getByText(/This verdict comes from the imported report/));
  await ready(metrics(page).getByText("Reported conditional risk", { exact: true }));
  await ready(metrics(page).getByText("Reported gate blocked · unverified", { exact: true }));
  await nav(page, "Integrations").click();
  await ready(heading(page, "Local MCP"));
  await screenshot(page, "integrations");
});

test("guided and manual edits preserve unrelated values and expose fresh-key duplicate effects and policy diffs", async (t) => {
  const { page } = await open(t);
  await nav(page, "Playground").click();
  const manual = JSON.parse(fixture("voucher"));
  manual.id = "edited-voucher";
  manual.bounds.maxStates = 77;
  await editor(page).fill(JSON.stringify(manual));
  await guarantee(page).selectOption("guaranteed");
  const attempts = page.getByLabel("Maximum attempts", { exact: true });
  await attempts.selectOption("3");
  assert.equal(JSON.parse(await editor(page).inputValue()).steps.issue.retry.maxAttempts, 3);
  await ready(page.getByRole("status").getByText("Contract is valid.", { exact: true }));
  await attempts.selectOption("2");
  await page.getByLabel("Request key", { exact: true }).selectOption("fresh");
  const text = await editor(page).inputValue();
  const model = JSON.parse(text);
  assert.equal(model.id, "edited-voucher");
  assert.equal(model.bounds.maxStates, 77);
  assert.equal(model.steps.issue.retry.key, "fresh");
  await analyze(page, "Violation");
  await checkExports(page, "fresh-key-guaranteed", text, 1);
  await button(page, "Pin as baseline").click();

  await button(page, "Return to editor").click();
  model.facts.issued.max = 3;
  model.steps.issue.retry.maxAttempts = 3;
  model.steps.issue.retry.exhausted = "complete";
  model.steps.issue.on.ACK = "review";
  model.bounds.maxStates = 66;
  await editor(page).fill(JSON.stringify(model));
  await analyze(page, "Violation");
  await view(page, "Compare").click();
  await ready(heading(page, "Before and after"));
  assert.match(await page.getByRole("heading", { name: /Model declarations/ }).textContent(), /1 changed/);
  assert.match(await page.getByRole("heading", { name: /Recovery routing/ }).textContent(), /2 changed/);
  assert.match(await page.getByRole("heading", { name: /Maximum attempts/ }).textContent(), /1 changed/);
  assert.match(await page.getByRole("heading", { name: /Analysis settings/ }).textContent(), /1 changed/);
  await button(page, "Return to editor").click();

  const inapplicable = structuredClone(model);
  delete inapplicable.steps.issue.retry;
  inapplicable.steps.issue.on.TIMEOUT = "complete";
  await editor(page).fill(JSON.stringify(inapplicable));
  await ready(page.getByText(/These controls need a valid voucher draft/));
  assert.equal(await guarantee(page).isDisabled(), true);
  page.once("dialog", (dialog) => dialog.dismiss());
  await button(page, "Reset to example").click();
  assert.deepEqual(JSON.parse(await editor(page).inputValue()), inapplicable);
  page.once("dialog", (dialog) => dialog.accept());
  await button(page, "Reset to example").click();
  assert.equal(await editor(page).inputValue(), fixture("voucher"));
});

test("warehouse, publication, cutoff and initial violations use the same playground and exported bytes", async (t) => {
  const { page } = await open(t);
  await nav(page, "Playground").click();
  for (const [value, stem] of [["warehouse", "warehouse"], ["publication", "artifact-publication-unsafe"]]) {
    await page.getByLabel("Example contract", { exact: true }).selectOption(value);
    await button(page, "Load example").click();
    const text = await editor(page).inputValue();
    assert.equal(text, fixture(stem));
    await analyze(page, "Violation");
    await checkExports(page, stem, text, 1);
    await view(page, "Workflow").click();
    await ready(page.getByRole("region", { name: "Contract graph" }).getByText(value === "warehouse" ? "Compensate" : "Reconcile", { exact: true }).first());
    await button(page, "Return to editor").click();
  }
  const zero = JSON.parse(fixture("voucher-repaired"));
  zero.bounds.maxTransitions = 0;
  await editor(page).fill(JSON.stringify(zero));
  await analyze(page, "Incomplete");
  await checkExports(page, "zero-horizon", JSON.stringify(zero), 4);
  await button(page, "Return to editor").click();

  zero.invariants.push({ id: "INITIAL_ISSUE_REQUIRED", require: [["gte", "issued", 1]] });
  await editor(page).fill(JSON.stringify(zero));
  await page.getByLabel("Require violation-free completion in every world").check();
  await analyze(page, "Violation");
  const report = await checkExports(page, "initial-violation", JSON.stringify(zero), 1, true);
  assert.equal(report.counterexamples[0].calls.length, 0);
  await view(page, "Counterexample").click();
  await ready(witness(page).getByText("Step 0 of 0", { exact: true }));
  await ready(witness(page).getByText("First violation", { exact: true }));
  await ready(witness(page).getByText(/first violation at step 0/));
});

test("malformed, duplicate-key, oversized and untrusted text cannot present a passing result", async (t) => {
  const { page } = await open(t);
  await nav(page, "Playground").click();
  const diagnostics = page.getByLabel("Contract diagnostics");
  for (const [input, code] of [
    ["{", "malformed-json"], ['{"id":"one","\\u0069d":"two"}', "duplicate-key"],
    ["é".repeat(131_073), "input-limit"], ['{"schemaVersion":9}', "unsupported-version"],
  ]) {
    await editor(page).fill(input);
    await button(page, "Validate").click();
    await ready(diagnostics.getByText(new RegExp(code)));
    await button(page, "Analyze").click();
    assert.equal(await page.getByText("Browser analysis", { exact: true }).count(), 0);
    assert.equal(await button(page, "Export report").count(), 0);
  }
  const marker = "<img src=https://outside.invalid/unsafe>";
  const payload = JSON.parse(fixture("voucher"));
  payload[marker] = true;
  await editor(page).fill(JSON.stringify(payload));
  await button(page, "Validate").click();
  await ready(diagnostics.getByText(marker.replaceAll("/", "~1"), { exact: false }));
  assert.equal(await page.locator('img[src*="outside.invalid"]').count(), 0);
});

test("the production playground refuses to analyze a valid contract on an insecure origin", async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(6_000);
  // Serve the built assets from a virtual HTTP origin without network access.
  await page.route("http://insecure.test/**", async (route) => {
    const relative = new URL(route.request().url()).pathname.slice(1) || "index.html";
    const contentType = relative.endsWith(".js") ? "text/javascript" : relative.endsWith(".css") ? "text/css" : relative.endsWith(".woff2") ? "font/woff2" : "text/html";
    await route.fulfill({ path: join(dashboard, "dist", relative), contentType });
  });
  await page.goto("http://insecure.test/");
  assert.equal(await page.evaluate(() => isSecureContext), false);
  await nav(page, "Playground").click();
  await button(page, "Analyze").click();
  await ready(page.getByRole("status").getByText(/requires a modern browser on HTTPS or trusted loopback/));
  assert.equal(await button(page, "Export report").count(), 0);
});

function holdWorkerReplies(page) {
  return page.addInitScript(() => {
    window.delivery = { hold: true, release: null, terminated: 0 };
    window.Worker = class extends Worker {
      set onmessage(callback) {
        super.onmessage = callback && ((event) => {
          if (window.delivery.hold && event.data.status === "completed") {
            window.delivery.release = () => callback(event);
          } else callback(event);
        });
      }
      terminate() {
        window.delivery.terminated++;
        super.terminate();
      }
    };
  });
}

test("cancel, navigation, edit, newer run and watchdog discard stale Worker replies", { timeout: 25_000 }, async (t) => {
  const { page } = await open(t, { setup: holdWorkerReplies });
  await nav(page, "Playground").click();
  await editor(page).fill(fixture("voucher-repaired"));
  async function hold() {
    await page.evaluate(() => { window.delivery.release = null; window.delivery.hold = true; });
    await button(page, "Analyze").click();
    await page.waitForFunction(() => window.delivery.release);
  }
  async function release() {
    await page.evaluate(() => window.delivery.release());
    assert.equal(await page.getByText("Browser analysis", { exact: true }).count(), 0);
  }
  await hold();
  await button(page, "Cancel analysis").click();
  await ready(page.getByRole("status").getByText("Analysis canceled.", { exact: true }));
  await release();
  await hold();
  await nav(page, "Home").click();
  await release();
  await nav(page, "Playground").click();
  await ready(page.getByText("Analysis canceled when you left the playground.", { exact: true }));
  await hold();
  await editor(page).fill(fixture("voucher"));
  await release();
  await page.evaluate(() => {
    window.delivery.hold = false;
    document.getElementById("analysis").addEventListener("click", () => window.delivery.release(), { once: true });
  });
  await analyze(page, "Violation");
  assert.equal(await metrics(page).getByText("Bounded pass", { exact: true }).count(), 0);
  await button(page, "Return to editor").click();
  await hold();
  await page.getByRole("status").getByText(/Analysis timed out/).waitFor({ timeout: 12_000 });
  await release();
  assert.equal(await page.evaluate(() => window.delivery.terminated), 5);
});

async function audit(page, label) {
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async () => (await window.axe.run({
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
  })).violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })));
  assert.deepEqual(violations, [], label);
}

test("keyboard navigation, desktop and mobile axe scans, graph containment and offline analysis", { timeout: 30_000 }, async (t) => {
  const { page, context } = await open(t);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Skip to analysis");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "analysis");
  await audit(page, "home");
  const connected = [];
  context.on("request", (request) => { if (/^https?:/.test(request.url())) connected.push(request.url()); });
  await context.setOffline(true);
  await button(page, "Open playground").focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "analysis");
  await audit(page, "editor");
  await editor(page).focus();
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Validate");
  await analyze(page, "Violation");
  await audit(page, "result");
  assert.deepEqual(connected, []);
  assert.deepEqual(await page.evaluate(async () => ({
    local: localStorage.length, session: sessionStorage.length, databases: await indexedDB.databases(), cookies: document.cookie,
  })), { local: 0, session: 0, databases: [], cookies: "" });
  await nav(page, "Integrations").click();
  await audit(page, "integrations");
  await nav(page, "Documentation").click();
  await ready(heading(page, "Assumptions, limits, and privacy"));

  const { page: mobile } = await open(t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  async function fit() {
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await fit();
  await nav(mobile, "Playground").click();
  await fit();
  await audit(mobile, "mobile editor");
  await screenshot(mobile, "mobile");
  await analyze(mobile, "Violation");
  await fit();
  await view(mobile, "Workflow").click();
  await ready(mobile.getByRole("region", { name: "Contract graph" }));
  await fit();
  await audit(mobile, "mobile workflow");
  assert.equal(await mobile.getByRole("region", { name: "Contract graph" }).evaluate((el) => el.scrollWidth > el.clientWidth), true);
});

test("the local visual system loads both fonts, links the real witness, and copies integration commands", async (t) => {
  const { page, context } = await open(t, { viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const localFonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family);
  });
  assert.deepEqual(localFonts.sort(), ["Geist", "Geist Mono"]);
  const colors = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const playground = document.querySelector(".home-hero .primary-button");
    playground.focus();
    return {
      canvas: root.backgroundColor,
      surface: getComputedStyle(document.querySelector(".home-preview")).backgroundColor,
      accent: getComputedStyle(playground).outlineColor,
      text: root.color,
      muted: getComputedStyle(document.querySelector(".home-hero p")).color,
      border: getComputedStyle(document.querySelector(".topbar")).borderBottomColor,
    };
  });
  assert.deepEqual(colors, {
    canvas: "rgb(11, 12, 16)",
    surface: "rgb(21, 22, 29)",
    accent: "rgb(167, 139, 250)",
    text: "rgb(244, 244, 245)",
    muted: "rgb(156, 163, 175)",
    border: "rgb(41, 42, 50)",
  });
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  assert.match(csp, /font-src 'self'/);
  assert.match(csp, /connect-src 'none'/);
  assert.equal(await button(page, "Open playground").evaluate((item) => getComputedStyle(item).transitionProperty), "none");

  await button(page, "Inspect voucher counterexample").click();
  await ready(witness(page).getByText("TIMEOUT", { exact: true }).first());
  await nav(page, "Integrations").click();
  await page.getByRole("link", { name: "Local MCP", exact: true }).click();
  const mcp = page.getByRole("region", { name: "Local MCP" });
  const config = mcp.getByLabel("MCP client configuration · JSON", { exact: true });
  await button(mcp, "Copy MCP client configuration · JSON").click();
  await ready(mcp.getByText("Copied.", { exact: true }));
  const text = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(text, await config.textContent());
  assert.equal(JSON.parse(text).mcpServers["trivunel-mcp"].command, "node");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await audit(page, "mobile integrations");
});

test("voucher preview switches branches and trace playback follows the recorded steps under reduced motion", async (t) => {
  const { page } = await open(t, { viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const preview = page.getByRole("region", { name: "Voucher issuance" });
  const ack = button(preview, "Acknowledged write");
  const timeout = button(preview, "Lost acknowledgment");
  assert.equal(await timeout.getAttribute("aria-pressed"), "true");
  await ack.click();
  assert.equal(await ack.getAttribute("aria-pressed"), "true");
  await ready(preview.getByText("The overall verdict includes other modeled outcomes, including the retry that issued twice.", { exact: false }));
  assert.equal(await preview.locator(".branch-signal").evaluate((edge) => getComputedStyle(edge).animationName), "none");
  await timeout.click();
  await button(preview, "Inspect voucher counterexample").click();

  await page.clock.install();
  const execution = witness(page).getByRole("list", { name: "Execution timeline" });
  const selected = () => execution.locator('[aria-current="step"] strong').textContent();
  await button(witness(page), "Play trace").click();
  for (const [index, expected] of ["Initial state", "Prepare order", "Issue voucher", "Issue voucher"].entries()) {
    if (index > 0) await page.clock.runFor(850);
    await ready(witness(page).getByText(`Step ${index} of 3`, { exact: true }));
    assert.equal(await selected(), expected);
  }
  await ready(witness(page).getByText("Violation reached", { exact: true }));
  await ready(button(witness(page), "Play trace"));

  await view(page, "Workflow").click();
  await button(page, "Play trace").click();
  for (const step of [1, 2]) {
    await page.clock.runFor(850);
    await ready(page.getByText(`Step ${step} of 3`, { exact: true }));
  }
  const retryEdge = page.locator(".edge-selected");
  assert.match(await retryEdge.locator("title").textContent(), /TIMEOUT \(retry\)/);
  assert.equal(await retryEdge.locator(".edge-signal").evaluate((edge) => getComputedStyle(edge).animationName), "none");
  assert.ok(await page.getByRole("region", { name: "Contract graph" }).evaluate((graph) => graph.scrollLeft > 0));
  await button(page, "Pause trace").click();
  await page.clock.runFor(1_700);
  await ready(page.getByText("Step 2 of 3", { exact: true }));
  await button(page, "Play trace").click();
  await view(page, "Counterexample").click();
  await page.clock.runFor(1_700);
  await ready(witness(page).getByText("Step 0 of 3", { exact: true }));
});

test("a judge can run, play, pin and compare the live voucher demo without replacing the Playground draft", async (t) => {
  const { page } = await open(t);
  await button(page, "Open playground").click();
  const draft = (await editor(page).inputValue()).replace("voucher-o17", "owner-draft");
  await editor(page).fill(draft);
  await nav(page, "Home").click();
  await button(page, "Run voucher demo").click();
  await ready(heading(page, "Retry can issue a second voucher"));
  await ready(metrics(page).getByText("Violation", { exact: true }));
  await button(page, "Open counterexample").click();
  await button(witness(page), "Play trace").click();
  await ready(witness(page).getByText("Duplicate external effect", { exact: true }));
  await ready(witness(page).getByText("Step 3 of 3", { exact: true }));
  await button(page, "Pin unsafe baseline and continue").click();
  assert.equal(await guarantee(page).inputValue(), "absent");
  assert.equal(await button(page, "Analyze revised model").isDisabled(), true);
  await guarantee(page).selectOption("guaranteed");
  await button(page, "Analyze revised model").click();
  await ready(heading(page, "Declared deduplication: Absent → Guaranteed"));
  await ready(metrics(page).getByText("Bounded pass", { exact: true }));
  await page.goBack();
  await ready(heading(page, "Change the provider assumption"));
  assert.equal(await guarantee(page).inputValue(), "guaranteed");
  await page.goForward();
  await ready(heading(page, "Declared deduplication: Absent → Guaranteed"));
  await button(page, "Open full Playground").click();
  assert.equal(await editor(page).inputValue(), draft);
});

test("browser history restores major views, documentation anchors and exact in-memory reports", async (t) => {
  const { page } = await open(t);
  await nav(page, "Playground").click();
  await analyze(page, "Violation");
  await button(page, "Return to editor").click();
  await guarantee(page).selectOption("guaranteed");
  const repaired = await editor(page).inputValue();
  await analyze(page, "Bounded pass");
  await nav(page, "Documentation").click();
  await page.getByRole("link", { name: "Assumptions and privacy", exact: true }).click();
  assert.equal(new URL(page.url()).hash, "#limits-guide-title");
  await nav(page, "Playground").click();
  assert.equal(new URL(page.url()).hash, "");
  assert.equal(await editor(page).inputValue(), repaired);
  await page.goBack();
  await ready(heading(page, "Documentation"));
  assert.equal(new URL(page.url()).hash, "#limits-guide-title");
  await page.goBack();
  assert.equal(new URL(page.url()).hash, "");
  await page.goBack();
  await ready(metrics(page).getByText("Bounded pass", { exact: true }));
  await page.goBack();
  assert.equal(await editor(page).inputValue(), repaired);
  await page.goBack();
  await ready(metrics(page).getByText("Violation", { exact: true }));
  await ready(page.getByText(/Stale result/));
  await page.goForward();
  assert.equal(await editor(page).inputValue(), repaired);
  await page.goForward();
  await ready(metrics(page).getByText("Bounded pass", { exact: true }));
});

test("mobile graph fits both axes, retains node selection and returns to native panning", async (t) => {
  const { page } = await open(t, { viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
  await button(page, "Acknowledged write").click();
  assert.ok(await page.locator(".branch-ack .preview-node-title").evaluate((text) =>
    text.getBoundingClientRect().right < text.parentElement.querySelector("rect").getBoundingClientRect().right));
  await button(page, "Open playground").click();
  const layout = await page.evaluate(() => ({
    controls: document.querySelector(".voucher-guide").getBoundingClientRect().top,
    editor: document.querySelector(".editor-panel").getBoundingClientRect().top,
  }));
  assert.ok(layout.controls < layout.editor);
  await analyze(page, "Violation");
  await view(page, "Workflow").click();
  const graph = page.getByRole("region", { name: "Contract graph" });
  await ready(graph);
  assert.ok(await graph.evaluate((element) => element.scrollWidth > element.clientWidth));
  const fit = button(page, "Fit graph");
  await fit.focus();
  await page.keyboard.press("Enter");
  assert.equal(await fit.getAttribute("aria-pressed"), "true");
  assert.ok(await graph.evaluate((element) => element.scrollWidth <= element.clientWidth + 1 &&
    element.scrollHeight <= element.clientHeight + 1));
  const node = graph.getByRole("button", { name: /Review/ });
  await node.click();
  assert.equal(await node.getAttribute("aria-pressed"), "true");
  await fit.click();
  assert.equal(await fit.getAttribute("aria-pressed"), "false");
  assert.equal(await node.getAttribute("aria-pressed"), "true");
  assert.ok(await graph.evaluate((element) => element.scrollWidth > element.clientWidth && element.scrollLeft > 0));
  await audit(page, "mobile graph fit and panning");
});

function percentile(values, fraction) {
  return Number(values.slice().sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1].toFixed(2));
}

test("measure actual playground submit-to-result responsiveness", { timeout: 30_000 }, async (t) => {
  const { page } = await open(t);
  await nav(page, "Playground").click();
  await page.evaluate(() => {
    document.addEventListener("click", ({ target }) => {
      if (target.closest("button")?.textContent !== "Analyze") return;
      const start = performance.now();
      const watcher = new MutationObserver(() => {
        if (document.querySelector(".run-source")?.textContent !== "Browser analysis") return;
        window.playgroundElapsed = performance.now() - start;
        watcher.disconnect();
      });
      watcher.observe(document.querySelector("main"), { childList: true, subtree: true });
    }, true);
  });
  const measurements = [];
  for (const [name, code, verdict] of [
    ["voucher-unsafe", fixture("voucher"), "Violation"],
    ["warehouse-unsafe", fixture("warehouse"), "Violation"],
    ["artifact-publication-repaired", fixture("artifact-publication-repaired"), "Bounded pass"],
    ["branching-1023", branching, "Bounded pass"],
  ]) {
    await editor(page).fill(code);
    const samples = [];
    for (let index = 0; index < 13; index++) {
      await analyze(page, verdict);
      const elapsed = await page.evaluate(() => window.playgroundElapsed);
      assert.ok(Number.isFinite(elapsed) && elapsed > 0);
      if (index >= 3) samples.push(elapsed);
      await button(page, "Return to editor").click();
    }
    measurements.push({ name, trials: samples.length,
      p50Ms: percentile(samples, 0.5), p95Ms: percentile(samples, 0.95) });
  }
  const summary = {
    environment: { chromium: browser.version(), platform: `${type()} ${arch()}`, cpu: cpus()[0]?.model },
    method: "Elapsed time from the actual Analyze button click through commit of the Browser analysis result in the DOM. Three warmups and ten measurements per case.",
    measurements, parity,
  };
  if (process.env.PLAYGROUND_EVIDENCE) writeFileSync(process.env.PLAYGROUND_EVIDENCE, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(measurements));
});

test("M3: ordinary observation routes with retry-like names and terminal counts remain visible in comparison", async (t) => {
  const { page } = await open(t);
  await nav(page, "Playground").click();
  // Independent audit model: two applied ACK alternatives and one retryable lost response.
  const model = {
    schemaVersion: 1, id: "route", facts: { x: { type: "counter", initial: 0, max: 2, historical: true } },
    tools: { record: { kind: "write", requires: [], effects: [["add", "x", 1]], deduplication: "guaranteed", outcomes: [
      { id: "accept", observe: "Retry", apply: true }, { id: "silent", observe: "LOST", apply: false, fault: "io" },
      { id: "declined", observe: "REFUSED", apply: false }, { id: "alt", observe: "OK", apply: true },
    ] } },
    start: "record", steps: { record: { tool: "record", operation: "credit", on: { Retry: "done", REFUSED: "manual", OK: "done" },
      retry: { on: ["LOST"], key: "same", maxAttempts: 2, exhausted: "manual" } } },
    terminals: { done: "success", manual: "review" }, invariants: [
      { id: "max", require: [["lte", "x", 1]] }, { id: "delivered", require: [["gte", "x", 1]], at: "done" },
    ], bounds: { maxStates: 10000, maxTransitions: 32, faults: { io: 1 } },
  };
  await editor(page).fill(JSON.stringify(model));
  await analyze(page, "Bounded pass");
  const before = JSON.parse(await download(page, "Export report"));
  await button(page, "Pin as baseline").click();
  await button(page, "Return to editor").click();
  model.steps.record.on.Retry = "manual";
  await editor(page).fill(JSON.stringify(model));
  await analyze(page, "Bounded pass");
  const after = JSON.parse(await download(page, "Export report"));
  assert.deepEqual([before, after].map((r) => r.completion.byWorld[0].terminals.map((row) => row.safeStates)), [[4, 2], [2, 4]]);
  await view(page, "Compare").click();
  await ready(heading(page, "Before and after"));
  assert.match(await page.getByRole("heading", { name: /Recovery routing/ }).textContent(), /1 changed/);
  const route = page.getByRole("row").filter({ hasText: "record · Observation · Retry" });
  assert.deepEqual(await route.getByRole("cell").allTextContents(), ["done", "manual"]);
  const review = page.getByRole("row").filter({ hasText: "world-1 · manual" });
  assert.match(await review.getByRole("cell").nth(0).textContent(), /2 violation-free/);
  assert.match(await review.getByRole("cell").nth(1).textContent(), /4 violation-free/);
});
