import type { tap } from "node:test/reporters";

// Keep counts independently of the console log, without test paths or stack traces.
export default async function* summary(events: Parameters<typeof tap>[0]): AsyncGenerator<string> {
  for await (const { type, data } of events) {
    if (type === "test:summary" && data.file === undefined) {
      yield `${JSON.stringify({ success: data.success, counts: data.counts })}\n`;
    }
  }
}
