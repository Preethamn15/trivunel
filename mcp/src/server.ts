import { Server } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { CLI_TIMEOUT_MS, ToolFailure } from "./cli-boundary.ts";
import { callTool, tools } from "./tools.ts";
import pkg from "../package.json" with { type: "json" };

const FRAME_LIMIT = 2 * 1024 * 1024;
const TOOL_RESULT_LIMIT = 2 * 1024 * 1024;

function failure(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}

class LocalStdioTransport extends StdioServerTransport {
  override async close() {
    await super.close();
    // The SDK pauses stdin on a frame error. Release the pipe even when the
    // peer keeps its write end open after the connection has closed.
    process.stdin.destroy();
  }
}

export function serve(timeoutMs = CLI_TIMEOUT_MS) {
  const lifetime = new AbortController();
  const transport = new LocalStdioTransport(process.stdin, process.stdout, { maxBufferSize: FRAME_LIMIT });
  let active = false;
  let logged = false;
  const handle = serveStdio(() => {
    const server = new Server({ name: "agentpreflight", version: pkg.version }, { capabilities: { tools: {} } });
    server.setRequestHandler("tools/list", () => ({ tools }));
    server.setRequestHandler("tools/call", async ({ params }, ctx) => {
      if (active) return failure("A CLI request is already running. Retry when it finishes.");
      active = true;
      try {
        const signal = AbortSignal.any([ctx.mcpReq.signal, lifetime.signal]);
        const data = await callTool(params.name, params.arguments, signal, timeoutMs);
        const result = server.projectCallToolResult({
          structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }],
        }, undefined);
        if (Buffer.byteLength(JSON.stringify(result)) > TOOL_RESULT_LIMIT) {
          return failure("MCP tool result exceeded the 2 MiB limit. Run the CLI for the full report.");
        }
        return result;
      } catch (error) {
        return failure(error instanceof ToolFailure ? error.message : "CLI execution or response verification failed.");
      } finally {
        active = false;
      }
    });
    return server;
  }, {
    transport,
    maxSubscriptions: 0,
    onerror: () => {
      if (!logged) process.stderr.write("AgentPreflight MCP transport reported a protocol error.\n");
      logged = true;
    },
  });
  function shutdown() {
    lifetime.abort();
    void handle.close();
  }
  process.stdin.once("end", shutdown);
  process.stdin.once("close", shutdown);
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

if (import.meta.main) serve();
