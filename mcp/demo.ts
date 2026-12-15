import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { readReport } from "../src/report-validation.ts";

const client = new Client({ name: "agentpreflight-demo", version: "0.7.0" }, {
  versionNegotiation: { mode: { pin: "2026-07-28" } },
});
const transport = new StdioClientTransport({
  command: process.execPath, args: [fileURLToPath(new URL("./src/server.ts", import.meta.url))],
});
try {
  await client.connect(transport);
  const discovered = await client.listTools();
  const cases = [];
  for (const [fixture, exit] of [["voucher", 1], ["voucher-repaired", 0]] as const) {
    const file = new URL(`../fixtures/contracts/${fixture}.json`, import.meta.url);
    const result = await client.callTool({ name: "analyze_contract", arguments: { contract: await readFile(file, "utf8") } });
    assert.equal(result.isError !== true, true, JSON.stringify(result.content));
    const data = result.structuredContent as { cliExitCode: number; report: unknown };
    assert.equal(data.cliExitCode, exit);
    const report = readReport(Buffer.from(JSON.stringify(data.report)));
    cases.push({ fixture, cliExitCode: data.cliExitCode, report });
  }
  process.stdout.write(`${JSON.stringify({
    protocolVersion: client.getNegotiatedProtocolVersion(), server: client.getServerVersion(),
    tools: discovered.tools, cases,
  }, null, 2)}\n`);
} finally {
  await client.close();
}
