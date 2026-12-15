import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { analysisResult } from "../src/tools.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = fileURLToPath(new URL("../src/server.ts", import.meta.url));
const observer = new URL("./observe-child.mjs", import.meta.url).href;
const modern = "2026-07-28";
const legacy = "2025-11-25";
const maxBytes = 256 * 1024;

const fixture = (name) => readFileSync(join(root, "fixtures/contracts", `${name}.json`), "utf8");

function scratch(t) {
  const directory = mkdtempSync(join(tmpdir(), "agentpreflight-mcp-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function serverArgs(timeout) {
  return timeout === undefined ? [server] : [
    "--input-type=module", "--eval", `import { serve } from ${JSON.stringify(pathToFileURL(server).href)}; serve(${timeout});`,
  ];
}

async function connect(t, { version = modern, timeout, pause = false } = {}) {
  const root = scratch(t);
  const directory = join(root, "requests");
  mkdirSync(directory);
  const pids = join(root, "observed-pids");
  const client = new Client({ name: "agentpreflight-test", version: "0.7.0" }, version === modern
    ? { versionNegotiation: { mode: { pin: modern } } } : {});
  const transport = new StdioClientTransport({
    command: process.execPath, args: ["--import", observer, ...serverArgs(timeout)],
    env: { TMPDIR: directory, TMP: directory, TEMP: directory, TEST_CLI_PIDS: pids, PAUSE_TEST_CLI: pause ? "1" : "0" },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr.on("data", (buffer) => { stderr += buffer.toString(); });
  t.after(async () => {
    await client.close();
    assert.equal(stderr, "");
  });
  await client.connect(transport);
  assert.equal(client.getNegotiatedProtocolVersion(), version);
  return { client, transport, directory, pids };
}

function cli(command, ...args) {
  const result = spawnSync(process.execPath, [join(root, "src/cli.ts"), command, ...args], {
    cwd: root, encoding: "utf8", timeout: 10_000, maxBuffer: 4 * 1024 * 1024,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

function call(client, name, contract, options) {
  return client.callTool({ name, arguments: { contract } }, options);
}

function data(result) {
  assert.equal(result.isError === true, false, JSON.stringify(result.content));
  assert.ok(result.structuredContent);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result.structuredContent;
}

function toolError(result, match) {
  assert.equal(result.isError, true, JSON.stringify(result));
  assert.equal(result.structuredContent, undefined);
  assert.match(result.content[0].text, match);
}

async function until(check, message) {
  const deadline = Date.now() + 3_000;
  do {
    const found = check();
    if (found) return found;
    await delay(5);
  } while (Date.now() < deadline);
  assert.fail(message);
}

function invocation(record) {
  try { return JSON.parse(readFileSync(record, "utf8").trim().split("\n").at(-1)); }
  catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

const childPid = (record) => invocation(record)?.pid;

function running(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

function heavyContract() {
  const input = JSON.parse(readFileSync(join(root, "fixtures/benchmarks/branching-1023.json"), "utf8"));
  for (const tool of ["write1", "write2", "write3", "write4"]) input.tools[tool].deduplication = "unknown";
  input.bounds.maxStates = 10_000;
  return JSON.stringify(input);
}

test("legacy initialization discovers exactly the two read-only inline tools", async (t) => {
  const { client } = await connect(t, { version: legacy });
  assert.deepEqual(client.getServerVersion(), { name: "agentpreflight", version: "0.7.0" });
  assert.equal(client.getProtocolEra(), "legacy");
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), ["validate_contract", "analyze_contract"]);
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.openWorldHint, false);
    assert.deepEqual(tool.inputSchema.required, ["contract"]);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.inputSchema.properties.contract.type, "string");
    assert.equal(tool.inputSchema.properties.contract.maxLength, maxBytes);
  }
  const issued = data(await call(client, "analyze_contract", fixture("voucher")));
  assert.equal(issued.cliExitCode, 1);
  assert.equal(issued.report.verdict, "violation");
});

test("modern discovery returns canonical CLI results for all nine variants and a replayable voucher witness", async (t) => {
  const { client, directory } = await connect(t);
  assert.equal(client.getProtocolEra(), "modern");
  assert.equal(client.getServerVersion().name, "agentpreflight");
  assert.equal((await client.listTools()).tools.length, 2);
  const cases = {
    voucher: 1, "voucher-repaired": 0, "voucher-unknown": 3,
    warehouse: 1, "warehouse-repaired": 0, "warehouse-unknown": 3,
    "artifact-publication-unsafe": 1, "artifact-publication-repaired": 0, "artifact-publication-unknown": 0,
  };
  const reports = {};
  for (const [name, exitCode] of Object.entries(cases)) {
    const result = data(await call(client, "analyze_contract", fixture(name)));
    const expected = cli("analyze", `fixtures/contracts/${name}.json`, "--gate", "--json");
    assert.equal(expected.status, exitCode, expected.stderr);
    assert.equal(result.cliExitCode, exitCode, name);
    assert.equal(JSON.stringify(result.report) + "\n", expected.stdout, name);
    reports[name] = result.report;
  }
  assert.equal(reports.voucher.verdict, "violation");
  assert.equal(reports["voucher-repaired"].verdict, "pass-within-bounds");
  assert.equal(reports["voucher-repaired"].completion.reachableInEveryWorld, true);
  assert.equal(reports["warehouse-unknown"].verdict, "conditional-risk");
  assert.equal(reports["warehouse-unknown"].assumptionWorlds.length, 2);
  assert.ok(reports["artifact-publication-unsafe"].counterexamples[0].calls.some(({ dispatch }) => dispatch === "probe"));
  assert.ok(reports["artifact-publication-unknown"].reviewOutcomes.some(({ safeStates }) => safeStates > 0));
  const report = join(directory, "voucher.report.json");
  writeFileSync(report, JSON.stringify(reports.voucher) + "\n");
  const replay = cli("replay", "fixtures/contracts/voucher.json", report, "--json");
  assert.equal(replay.status, 0, replay.stderr);
  assert.equal(JSON.parse(replay.stdout).status, "reproduced");
  const repeat = data(await call(client, "analyze_contract", fixture("voucher")));
  assert.deepEqual(repeat.report, reports.voucher);
});

test("validation returns actual CLI identity, limits, and original diagnostics", async (t) => {
  const { client, directory } = await connect(t);
  const valid = data(await call(client, "validate_contract", fixture("voucher")));
  assert.deepEqual(valid.contract, { id: "voucher-o17", schemaVersion: 1 });
  assert.equal(valid.valid, true);
  assert.equal(valid.limits.bytes, maxBytes);
  assert.equal(valid.limits.states, 10_000);

  const input = join(directory, "input.json");
  for (const text of ['{"schemaVersion":9}', '{"schemaVersion":1,"schemaVersion":1}', '{']) {
    writeFileSync(input, text);
    const expected = cli("validate", input, "--json");
    assert.equal(expected.status, 2);
    const result = data(await call(client, "validate_contract", text));
    assert.equal(result.valid, false);
    assert.equal(result.contract, null);
    assert.deepEqual(result.diagnostics, JSON.parse(expected.stdout).diagnostics);
  }
  toolError(await call(client, "analyze_contract", '{"schemaVersion":9}'), /rejected the contract/);
  toolError(await call(client, "analyze_contract", readFileSync(join(root, "fixtures/voucher.json"), "utf8")), /rejected the contract/);
});

test("an authored cutoff reports incomplete coverage and the identical CLI report", async (t) => {
  const { client, directory } = await connect(t);
  const contract = JSON.parse(fixture("warehouse-repaired"));
  const path = join(directory, "cutoff.json");
  for (const horizon of [0, 2]) {
    contract.bounds.maxTransitions = horizon;
    const text = JSON.stringify(contract);
    writeFileSync(path, text);
    const expected = cli("analyze", path, "--gate", "--json");
    const result = data(await call(client, "analyze_contract", text));
    assert.equal(expected.status, 4);
    assert.equal(result.cliExitCode, 4);
    assert.equal(result.report.verdict, "incomplete");
    assert.equal(result.report.coverage.complete, false);
    assert.equal(result.report.coverage.horizonFrontier, 1);
    assert.equal(JSON.stringify(result.report) + "\n", expected.stdout);
  }
});

test("malformed tool inputs and unknown tools cannot supply paths or arguments", async (t) => {
  const { client, directory } = await connect(t);
  const invalid = [
    { name: "validate_contract", arguments: {} },
    { name: "validate_contract", arguments: { contract: {} } },
    { name: "analyze_contract", arguments: { contract: fixture("voucher"), path: "../voucher.json" } },
  ];
  for (const request of invalid) toolError(await client.callTool(request), /only a contract field/);
  toolError(await client.callTool({ name: "replay", arguments: {} }), /Unknown tool/);
  assert.deepEqual(readdirSync(directory), []);
});

test("UTF-8 byte bounds are applied before a child runs", async (t) => {
  const { client, directory } = await connect(t);
  assert.equal(data(await call(client, "validate_contract", fixture("voucher").padEnd(maxBytes, " "))).valid, true);
  toolError(await call(client, "validate_contract", "é".repeat(maxBytes / 2 + 1)), /256 KiB UTF-8 input limit/);
  toolError(await call(client, "analyze_contract", " ".repeat(maxBytes + 1)), /256 KiB UTF-8 input limit/);
  toolError(await call(client, "validate_contract", "\uD800"), /valid Unicode/);
  assert.deepEqual(readdirSync(directory), []);
});

test("a real CLI timeout produces a tool error and removes its scratch directory", async (t) => {
  const { client, directory, pids } = await connect(t, { timeout: 1 });
  const result = await call(client, "analyze_contract", fixture("voucher-repaired"));
  toolError(result, /CLI execution timed out/);
  const pid = childPid(pids);
  assert.ok(pid);
  assert.equal(running(pid), false);
  assert.deepEqual(readdirSync(directory), []);
});

test("a modern cancellation reaps the active child and frees the only execution slot", async (t) => {
  const { client, directory, pids } = await connect(t, { pause: true });
  const cancellation = new AbortController();
  const operation = call(client, "analyze_contract", heavyContract(), { signal: cancellation.signal });
  const canceled = assert.rejects(operation, /cancel|abort/i);
  void canceled.catch(() => {});
  const pid = await until(() => childPid(pids), "CLI child did not start");
  t.after(() => { if (running(pid)) process.kill(pid, "SIGKILL"); });
  const observed = invocation(pids);
  assert.equal(observed.executable, process.execPath);
  assert.deepEqual(observed.argv, [join(root, "src/cli.ts"), "analyze", join(observed.cwd, "contract.json"), "--json", "--gate"]);
  assert.equal(observed.shell, false);
  assert.deepEqual(observed.environmentKeys, []);
  assert.equal(statSync(observed.cwd).mode & 0o777, 0o700);
  assert.equal(statSync(join(observed.cwd, "contract.json")).mode & 0o777, 0o600);
  toolError(await call(client, "validate_contract", fixture("voucher")), /already running/);
  cancellation.abort(new Error("Intentional client cancellation"));
  await canceled;
  await until(() => !running(pid) && readdirSync(directory).length === 0, "Canceled child or scratch files remained");
  const next = call(client, "validate_contract", fixture("voucher"));
  const replacement = await until(() => {
    const runningChild = childPid(pids);
    return runningChild !== pid && runningChild;
  }, "The execution slot did not accept a new child");
  process.kill(replacement, "SIGCONT");
  assert.equal(data(await next).valid, true);
});

test("disconnecting mid-call reaps the CLI subprocess and removes scratch files", async (t) => {
  const { client, directory, transport, pids } = await connect(t, { version: legacy, pause: true });
  const serverPid = transport.pid;
  const interrupted = assert.rejects(call(client, "analyze_contract", heavyContract()), /closed|abort|disconnect/i);
  void interrupted.catch(() => {});
  const pid = await until(() => childPid(pids), "CLI child did not start");
  t.after(() => { if (running(pid)) process.kill(pid, "SIGKILL"); });
  await client.close();
  await interrupted;
  await until(() => !running(serverPid) && !running(pid) && readdirSync(directory).length === 0, "Disconnect left a child or scratch data");
});

function rawPeer(t) {
  const directory = scratch(t);
  const child = spawn(process.execPath, [server], { env: { TMPDIR: directory }, stdio: ["pipe", "pipe", "pipe"] });
  const responses = [];
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => responses.push(JSON.parse(line)));
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  child.stdin.on("error", () => {});
  const closed = once(child, "close");
  t.after(async () => { child.stdin.end(); await closed; });
  const send = (id, method, params) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  const response = (id) => until(() => responses.find((candidate) => candidate.id === id), `Response ${id} missing`);
  return { child, closed, directory, send, response, responses, stderr: () => stderr };
}

async function initialize(peer) {
  peer.send(1, "initialize", { protocolVersion: legacy, capabilities: {}, clientInfo: { name: "raw-check", version: "1" } });
  assert.equal((await peer.response(1)).result.protocolVersion, legacy);
}

test("the stdio transport handles a malformed line and rejects a malformed request envelope", async (t) => {
  const peer = rawPeer(t);
  await initialize(peer);
  peer.child.stdin.write("{invalid-json\n");
  peer.send(2, "tools/call", { name: 17, arguments: {} });
  assert.equal((await peer.response(2)).error.code, -32602);
  peer.send(3, "tools/list", {});
  assert.equal((await peer.response(3)).result.tools.length, 2);
  assert.deepEqual(peer.responses.map(({ id }) => id), [1, 2, 3]);
  assert.deepEqual(readdirSync(peer.directory), []);
});

test("an oversized unterminated stdio frame closes the connection without an analysis result", async (t) => {
  const peer = rawPeer(t);
  await initialize(peer);
  peer.child.stdin.write(Buffer.alloc(2 * 1024 * 1024 + 1, 32));
  await until(() => /protocol error/.test(peer.stderr()), "Oversized frame did not trigger a transport error");
  const [code] = await peer.closed;
  assert.equal(code, 0);
  assert.equal(peer.responses.length, 1);
  assert.deepEqual(readdirSync(peer.directory), []);
});

test("malformed and contradictory CLI responses cannot be interpreted as passes", () => {
  const example = readFileSync(join(root, "docs/examples/reports/voucher-repaired.json"));
  assert.throws(() => analysisResult(0, Buffer.from("{")), /Invalid report JSON/);
  assert.throws(() => analysisResult(1, example), /process exit disagree/);
  assert.throws(() => analysisResult(6, example), /did not complete analysis/);
  assert.throws(() => analysisResult(4, Buffer.alloc(0)), /could not produce a bounded report/);
});
