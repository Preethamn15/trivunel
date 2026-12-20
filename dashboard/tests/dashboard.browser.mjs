import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import axe from "axe-core";
import { chromium } from "playwright";
import { preview } from "vite";

const dashboard = fileURLToPath(new URL("../", import.meta.url));
const repo = fileURLToPath(new URL("../../", import.meta.url));
const screenshotDir = process.env.DASHBOARD_SCREENSHOT_DIR ??
  fileURLToPath(new URL("../../docs/evidence/dashboard/", import.meta.url));
const importLimit = 4 * 1024 * 1024;
let browser, server, url;

before(async () => {
  browser = await chromium.launch();
  server = await preview({ root: dashboard, base: "/review/", preview: { host: "127.0.0.1", port: 0, strictPort: true } });
  url = server.resolvedUrls.local[0];
});

after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
});

async function open(t, options = {}, startWithExample = true) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(6_000);
  const errors = [];
  const external = [];
  const origin = new URL(url).origin;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("request", (request) => {
    const target = new URL(request.url());
    if (["http:", "https:"].includes(target.protocol) && target.origin !== origin) external.push(target.origin);
  });
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], "No browser or console errors");
    assert.deepEqual(external, [], "No outbound requests");
  });
  const response = await page.goto(url);
  assert.equal(response.status(), 200);
  if (startWithExample) await workflow(page, "Voucher issuance").click();
  return { context, page };
}

const workflow = (page, name) => page.getByRole("navigation", { name: "Example workflows" }).getByRole("button", { name, exact: true });
const view = (page, name) => page.getByRole("navigation", { name: "Analysis views" }).getByRole("button", { name, exact: true });
const variant = (page, name) => page.getByRole("group", { name: "Policy variant" }).getByRole("button", { name, exact: true });
const metrics = (page) => page.getByLabel("Analysis summary");
const trace = (page) => page.getByRole("region", { name: "Counterexample", exact: true });

async function visible(locator) { await locator.waitFor({ state: "visible" }); }

async function audit(page) {
  await page.evaluate(axe.source);
  const result = await page.evaluate(async () => window.axe.run({
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
  }));
  assert.deepEqual(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), []);
}

function file(stem) {
  return readFileSync(new URL(`../../docs/examples/reports/${stem}.json`, import.meta.url));
}

async function importFile(page, filename, buffer) {
  await page.getByRole("button", { name: "Import report", exact: true }).click();
  await page.getByLabel("Portable report file", { exact: true }).setInputFiles({
    name: filename, mimeType: "application/json", buffer,
  });
}

async function closeDialog(page) {
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
}

test("production opens the unsafe voucher example and verifies all nine CLI report variants", async (t) => {
  const { page } = await open(t);
  const notices = await page.request.get(new URL("THIRD-PARTY-NOTICES.txt", url).href);
  assert.equal(notices.status(), 200);
  const noticesText = await notices.text();
  assert.ok(noticesText.includes(readFileSync(join(dashboard, "node_modules/react/LICENSE"), "utf8").trim()));
  assert.match(noticesText, /Vite module preload helper/);
  const known = [
    ["Voucher issuance", ["voucher", "voucher-repaired", "voucher-unknown"]],
    ["Warehouse compensation", ["warehouse", "warehouse-repaired", "warehouse-unknown"]],
    ["Artifact publication", ["artifact-publication-unsafe", "artifact-publication-repaired", "artifact-publication-unknown"]],
  ];
  const labels = { violation: "Violation", "conditional-risk": "Conditional risk", "pass-within-bounds": "Bounded pass" };
  for (const [name, stems] of known) {
    await workflow(page, name).click();
    for (const [index, label] of ["Unsafe", "Repaired", "Unknown"].entries()) {
      await variant(page, label).click();
      const raw = JSON.parse(file(stems[index]));
      await visible(metrics(page).getByText(labels[raw.verdict], { exact: true }));
      assert.equal(await metrics(page).locator(".metric").nth(1).locator("strong").textContent(), String(raw.coverage.statesExplored));
      assert.equal(await metrics(page).locator(".metric").nth(3).locator("strong").textContent(), String(raw.assumptionWorlds.length));
      await visible(page.getByText(raw.contract.id, { exact: true }));
    }
  }
});

test("voucher timeline separates a lost acknowledgment from the committed effect", async (t) => {
  const { page } = await open(t);
  const witness = trace(page);
  await visible(witness.getByText("Step 2 of 3", { exact: true }));
  const controller = witness.getByRole("region", { name: "Controller observation" });
  const external = witness.getByRole("region", { name: "External world" });
  await visible(controller.getByText("TIMEOUT", { exact: true }));
  await visible(external.getByText("issued", { exact: true }));
  await visible(external.getByText("1", { exact: true }));
  await witness.getByRole("button", { name: "Next transition" }).focus();
  await page.keyboard.press("Enter");
  await visible(witness.getByText("Violation reached", { exact: true }));
  await visible(external.getByText("2", { exact: true }));
  assert.equal(await witness.getByRole("button", { name: "Next transition" }).isDisabled(), true);
  await witness.getByRole("button", { name: "Previous transition" }).click();
  await witness.getByText("Inspect full state", { exact: true }).click();
  await visible(witness.getByRole("heading", { name: "Remaining fault budgets", exact: true }));
  await visible(witness.getByText("voucher:O-17", { exact: true }).first());
  await visible(witness.getByText("Historical facts", { exact: true }));
  await page.getByText("Suggested recovery strategies", { exact: true }).click();
  await visible(page.getByText("Required assumptions", { exact: true }));
});

test("warehouse conditional risk and artifact reconciliation link topology to the witness", async (t) => {
  const { page } = await open(t);
  await workflow(page, "Warehouse compensation").click();
  await variant(page, "Unknown").click();
  await visible(metrics(page).getByText("Conditional risk", { exact: true }));
  await view(page, "Counterexample").click();
  await visible(page.getByText("Counterexample assumptions", { exact: true }));
  await visible(page.getByText("Absent", { exact: true }));
  await workflow(page, "Artifact publication").click();
  await view(page, "Workflow").click();
  const graph = page.getByRole("region", { name: "Contract graph", exact: true });
  const node = graph.getByRole("button", { name: /reconcile.*reconcile.*lookup/i });
  await node.click();
  assert.equal(await node.getAttribute("aria-pressed"), "true");
  await visible(page.getByRole("heading", { name: "Observation routes" }));
  await visible(page.locator(".graph-detail").getByText("APPLIED", { exact: true }).first());
  await page.getByRole("button", { name: "Inspect recorded transition" }).click();
  await visible(trace(page).getByText("This transition is a read-only probe.", { exact: true }));
  await visible(trace(page).getByText("APPLIED", { exact: true }).first());
});

test("comparisons show three analyzed variants and distinguish review from completion", async (t) => {
  const { page } = await open(t);
  for (const name of ["Voucher issuance", "Warehouse compensation", "Artifact publication"]) {
    await workflow(page, name).click();
    await view(page, "Compare").click();
    await visible(page.getByRole("heading", { name: "Compare recovery policies", exact: true }));
    assert.equal(await page.locator(".comparison-column").count(), 3);
    await visible(page.getByText("Repaired policy verified within these bounds.", { exact: true }));
    await visible(page.getByRole("heading", { name: "Unknown guarantee", exact: true }));
    await visible(page.getByText(/review states/).first());
    await page.getByRole("button", { name: "Open repaired run", exact: true }).click();
    await visible(metrics(page).getByText("Bounded pass", { exact: true }));
  }
});

test("import handles malformed, unsupported, oversized and internally inconsistent reports", async (t) => {
  const { page } = await open(t);
  const contradictoryPass = JSON.parse(file("voucher-repaired"));
  contradictoryPass.declaredGuarantees.issueVoucher.deduplication = "unknown";
  const cases = [
    ["broken.json", Buffer.from('{"reportVersion":'), /Invalid report JSON/],
    ["future.json", Buffer.from('{"reportVersion":99}'), /Unsupported report version/],
    ["oversized.json", Buffer.alloc(importLimit + 1, 32), /exceeds the 4 MiB/],
    ["inconsistent.json", Buffer.from(file("voucher").toString().replace('"verdict":"violation"', '"verdict":"pass-within-bounds"')), /summary disagrees/],
    ["missing-world.json", Buffer.from(JSON.stringify(contradictoryPass)), /assumption worlds disagree/],
  ];
  for (const [name, data, expected] of cases) {
    await importFile(page, name, data);
    await visible(page.getByRole("alert").getByText(expected));
    await closeDialog(page);
    await visible(metrics(page).getByText("Violation", { exact: true }));
  }
});

test("local import works while offline and renders report text without interpreting markup", async (t) => {
  const { context, page } = await open(t);
  await context.setOffline(true);
  const input = JSON.parse(file("voucher"));
  const marker = "<img src=https://outside.invalid/x onerror=alert(1)>";
  input.findings[0].explanation = marker;
  await importFile(page, "local-report.json", Buffer.from(JSON.stringify(input)));
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await visible(page.getByRole("heading", { name: "voucher-o17", exact: true }));
  await visible(page.getByText(marker, { exact: true }));
  assert.equal(await page.locator('img[src*="outside.invalid"]').count(), 0);
  await view(page, "Workflow").click();
  await visible(page.getByRole("heading", { name: "Recorded execution path" }));
  await visible(page.getByRole("heading", { name: "Reported terminal outcomes" }));
  assert.equal(await page.getByRole("region", { name: "Contract graph" }).count(), 0);
  await page.getByRole("button", { name: /2\. Issue/ }).click();
  await visible(trace(page).getByText("Step 2 of 3", { exact: true }));
  await workflow(page, "Warehouse compensation").click();
  await variant(page, "Repaired").click();
  await visible(metrics(page).getByText("Bounded pass", { exact: true }));
});

test("incomplete CLI output imports with a live frontier and no passing verdict", async (t) => {
  const result = spawnSync(process.execPath, ["src/cli.ts", "analyze", "fixtures/contracts/warehouse-repaired.json",
    "--max-transitions", "2", "--json", "--gate"], { cwd: repo });
  assert.equal(result.status, 4, result.stderr.toString());
  const { page } = await open(t);
  await importFile(page, "incomplete.json", result.stdout);
  await visible(metrics(page).getByText("Reported incomplete", { exact: true }));
  await visible(metrics(page).getByText("Incomplete", { exact: true }).first());
  await visible(metrics(page).getByText("1 live frontier state", { exact: true }));
  await visible(page.getByText("No counterexample in this report", { exact: true }));
  assert.equal(await metrics(page).getByText("Bounded pass", { exact: true }).count(), 0);
});

test("closing an import discards a completed worker result waiting for delivery", async (t) => {
  const { page } = await open(t);
  await page.evaluate(() => {
    const NativeWorker = window.Worker;
    window.pendingReport = { release: null, terminated: false };
    window.Worker = class extends NativeWorker {
      set onmessage(handler) {
        super.onmessage = (event) => { window.pendingReport.release = () => handler.call(this, event); };
      }
      terminate() {
        window.pendingReport.terminated = true;
        super.terminate();
      }
    };
  });
  await importFile(page, "repaired.json", file("voucher-repaired"));
  await page.waitForFunction(() => window.pendingReport.release);
  await page.evaluate(() => {
    document.querySelector('[aria-label="Close import dialog"]').click();
    window.pendingReport.release();
  });
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(await metrics(page).getByText("Bounded pass", { exact: true }).count(), 0);
  assert.equal(await metrics(page).getByText("Violation", { exact: true }).count(), 1);
  assert.equal(await page.evaluate(() => window.pendingReport.terminated), true);
});

test("desktop and mobile layouts, keyboard navigation and accessibility audit", async (t) => {
  const { page } = await open(t, {}, false);
  await visible(page.getByRole("heading", { name: "Find failures before agents act", exact: true }));
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Skip to analysis");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "analysis");
  await workflow(page, "Voucher issuance").click();
  await audit(page);
  await page.getByRole("button", { name: "Import report", exact: true }).click();
  await visible(page.getByRole("dialog", { name: "Import a portable report" }));
  await audit(page);
  await closeDialog(page);
  if (process.env.DASHBOARD_SCREENSHOTS === "1") {
    mkdirSync(screenshotDir, { recursive: true });
    await page.evaluate(() => document.activeElement?.blur());
    await page.screenshot({ path: join(screenshotDir, "desktop-overview.png"), animations: "disabled" });
  }

  const { page: mobile } = await open(t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await visible(mobile.getByRole("heading", { name: "Voucher issuance", exact: true }));
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await audit(mobile);
  await view(mobile, "Counterexample").click();
  await visible(trace(mobile).getByText("Step 2 of 3", { exact: true }));
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  if (process.env.DASHBOARD_SCREENSHOTS === "1") {
    await mobile.screenshot({ path: join(screenshotDir, "mobile-counterexample.png"), fullPage: true, animations: "disabled" });
  }
  await view(mobile, "Workflow").click();
  await visible(mobile.getByRole("region", { name: "Contract graph" }));
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
});

test("audit: report import rejects impossible coverage, reversed assumptions and conflicting annotations offline", async (t) => {
  const { context, page } = await open(t);
  await context.setOffline(true);
  const zero = JSON.parse(file("voucher-repaired"));
  zero.bounds.effective.maxTransitions = 0;
  const swapped = JSON.parse(file("voucher-unknown"));
  [swapped.assumptionWorlds[0].guarantees, swapped.assumptionWorlds[1].guarantees] =
    [swapped.assumptionWorlds[1].guarantees, swapped.assumptionWorlds[0].guarantees];
  const outcome = JSON.parse(file("voucher"));
  outcome.counterexamples[0].calls[1].outcome = "TIMEOUT_NO_EFFECT";
  for (const [name, report] of [["zero", zero], ["swapped", swapped], ["outcome", outcome]]) {
    await importFile(page, name + ".json", Buffer.from(JSON.stringify(report)));
    await visible(page.getByRole("alert"));
    await closeDialog(page);
    await visible(metrics(page).getByText("Violation", { exact: true }));
  }
});

test("RV1 and RV2: offline import rejects impossible positive-horizon reports and coordinated witness edits", async (t) => {
  const { context, page } = await open(t);
  await context.setOffline(true);
  const impossible = JSON.parse(file("voucher-repaired"));
  impossible.bounds.effective.maxTransitions = 1;
  impossible.coverage.statesExplored = 10;
  impossible.coverage.deduplicatedTransitions = 0;
  impossible.completion.byWorld[0].terminals[0].safeStates = 9;
  const probe = JSON.parse(file("artifact-publication-unsafe"));
  const e = probe.counterexamples[0];
  e.calls[1].outcome = "FAULT";
  e.calls[1].transition = e.witness.proof.trace.steps[1].transition = "reconcile/probe/FAULT";
  for (const [name, report] of [["impossible", impossible], ["probe", probe]]) {
    await importFile(page, name + ".json", Buffer.from(JSON.stringify(report)));
    await visible(page.getByRole("alert"));
    await closeDialog(page);
    await visible(metrics(page).getByText("Violation", { exact: true }));
  }
});

test("import provenance distinguishes structural checks from semantic reproduction", async (t) => {
  const { context, page } = await open(t);
  await context.setOffline(true);
  await importFile(page, "valid.json", file("voucher-repaired"));
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  const notice = page.locator(".import-notice");
  await visible(notice);
  assert.match(await notice.textContent(), /structural.*semantic verification/i);
  assert.match(await notice.textContent(), /original contract/i);
  await visible(metrics(page).getByText("Reported bounded pass", { exact: true }));
});

test("unverified imported verdicts and gates stay qualified across navigation", async (t) => {
  const { context, page } = await open(t);
  await context.setOffline(true);
  // A well-formed report can still claim an arbitrary model identity.
  const report = JSON.parse(file("voucher-repaired"));
  report.contract.canonicalHash = "a".repeat(64);
  await importFile(page, "unverified.json", Buffer.from(JSON.stringify(report)));
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  const notice = page.locator(".import-notice");
  for (const tab of ["Overview", "Workflow", "Counterexample", "Overview"]) {
    await view(page, tab).click();
    assert.match(await page.locator(".run-source").innerText(), /unverified/i);
    assert.match(await notice.innerText(), /unverified/i);
    assert.equal(await page.getByRole("button", { name: "Compare", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Export report", exact: true }).count(), 0);
  }
  await visible(metrics(page).getByText("Reported bounded pass", { exact: true }));
  await visible(metrics(page).getByText("Reported gate passed · unverified", { exact: true }));
  assert.equal(await metrics(page).getByText("Bounded pass", { exact: true }).count(), 0);
  assert.equal(await metrics(page).locator(".success").count(), 0);
  assert.equal(await metrics(page).getByText("Gate passed", { exact: true }).count(), 0);
  await workflow(page, "Voucher issuance").click();
  await variant(page, "Repaired").click();
  await visible(metrics(page).getByText("Bounded pass", { exact: true }));
  assert.equal(await notice.count(), 0);
});
