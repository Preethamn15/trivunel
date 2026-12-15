# Read-only local MCP adapter

The adapter serves local stdio using the official TypeScript SDK v2. The locked server dependency is `@modelcontextprotocol/server@2.5.0`. The matching `@modelcontextprotocol/client@2.5.0` is a development dependency for protocol tests and the demo. The SDK manages the wire protocol and cancellation. The adapter invokes the existing CLI for all contract validation, bounded exploration and report generation. [MCP 2026-07-28 specification release](https://blog.modelcontextprotocol.io/posts/2026-07-28/) · [SDK protocol versions](https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions)

The official SDK client verified discovery on `2026-07-28` and the `initialize` handshake on `2025-11-25`. Other compatibility behavior comes from the SDK. Neither the tests nor the demo connect to a named AI host.

## Install and start

Use Node 24.22.0 from [`.node-version`](../.node-version).

```sh
npm --prefix mcp ci --ignore-scripts --no-audit --no-fund
node mcp/src/server.ts
```

The process waits for protocol input and writes JSON-RPC to stdout. A local host can launch it with a configuration like this. Use the host's equivalent fields and absolute paths to Node and the script.

```json
{
  "mcpServers": {
    "agentpreflight": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/agentpreflight/mcp/src/server.ts"]
    }
  }
}
```

## Tools

Both input schemas accept an object with one required string field, `contract`. Pass the raw inline JSON text so the contract reader can reject duplicate keys. Additional fields are rejected. The UTF-8 byte cap is 256 KiB. The tools declare `readOnlyHint: true` and `openWorldHint: false`.

| Tool | Structured result |
| --- | --- |
| `validate_contract` | `valid`, `contract` with ID and schema version when available, `diagnostics` from the CLI, and `limits` from the contract schema. An invalid contract can be a successful validation call with `valid: false`. |
| `analyze_contract` | `cliExitCode` and the full [portable report v1](portable-report-v1.md), including safety verdict, coverage, reached states, assumption worlds, findings and recovery suggestions, completion and review outcomes, and the embedded witness when available. |

Call tools through a connected SDK client.

```ts
const text = await readFile("fixtures/contracts/voucher.json", "utf8");
const args = { arguments: { contract: text } };
const validation = await client.callTool({ name: "validate_contract", ...args });
const analysis = await client.callTool({ name: "analyze_contract", ...args });
```

Check the tool error status first. A completed analysis may return exit `0` for a bounded pass, `1` for violation, `3` for conditional risk or `4` for incomplete exploration. Exit `4` with a complete report envelope describes the paths actually covered. If analysis cannot produce its report, the adapter returns a tool error. A timeout, invalid invocation or contradictory CLI response also returns a tool error without an analysis conclusion. The text content mirrors the structured JSON for clients that read only text.

## Reproduce and inspect the demo

```sh
mcp_runs=$(mktemp -d)
node mcp/demo.ts > "$mcp_runs/demo.json"
node -e 'const fs=require("node:fs"); const demo=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); console.log(JSON.stringify(demo.cases[0].report))' "$mcp_runs/demo.json" > "$mcp_runs/unsafe.report.json"
node src/cli.ts replay fixtures/contracts/voucher.json "$mcp_runs/unsafe.report.json"
```

The recorded SDK demo contains the negotiated revision, discovered schemas and actual reports. The unsafe run returned exit `1`, verdict `violation`, seven explored states and a three-transition witness. The repaired run returned exit `0`, verdict `pass-within-bounds`, six explored states and reachable violation-free completion under its declared guarantee. [Recorded SDK demo](evidence/mcp/voucher-demo.json)

Open the [dashboard](dashboard.md) and choose **Import report** to inspect `unsafe.report.json`. In the trace, a modeled write commits despite a timeout. The same report replays against the original contract in the CLI.

## Security and limitations

- The server launches one CLI process at a time using the running Node binary, the bundled CLI path and fixed argument lists. It supplies an empty subprocess environment and a private scratch directory. It writes the inline text to one exclusive file with owner-only permissions. Client data supplies neither executable arguments nor file paths.
- The SDK caps the inbound stdio buffer at 2 MiB. The adapter caps CLI stdout at 4 MiB and stderr at 64 KiB and caps the serialized tool payload at 2 MiB. The original search bounds still apply. A large report can be inspected directly through the CLI if the MCP payload limit is reached.
- A 10-second CLI deadline, cancellation, and graceful connection shutdown terminate the child and await its close before removing scratch files. Abrupt termination of the parent by the OS can prevent cleanup. The transport sends protocol data on stdout and bounded diagnostic text on stderr.
- The CLI reads a sequential finite model. It never dispatches modeled tools. The adapter accepts a single inline contract per call and uses the contract's authored bounds. Completion is reported separately from safety. Use the CLI for export options, gate settings, and semantic replay.
- This milestone verifies macOS process behavior and official SDK interoperability. Running the adapter in a particular AI host, testing other operating systems, and hosted CI remain separate release checks.

Run `npm --prefix mcp test` for the protocol and failure-boundary suite. After installing the dashboard toolchain, `npm --prefix mcp run typecheck` runs strict TypeScript checking using its pinned compiler.
