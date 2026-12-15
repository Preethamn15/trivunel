import { CONTRACT_LIMITS } from "./contract-schema.ts";
import { pointer } from "./contract-diagnostics.ts";
import type { ContractDiagnostic } from "./contract-diagnostics.ts";

export const DECLARATIVE_WITNESS_LIMIT = 1024 * 1024;

class JsonError extends Error {
  readonly diagnostic: ContractDiagnostic;

  constructor(diagnostic: ContractDiagnostic) {
    super(diagnostic.message);
    this.diagnostic = diagnostic;
  }
}

// Scan original tokens before JSON.parse can discard repeated decoded keys.
function scanJson(text: string): void {
  let index = 0;
  const whitespace = /[ \t\r\n]*/y;
  const scalar = /(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/y;

  function skipWhitespace(): void {
    whitespace.lastIndex = index;
    index += whitespace.exec(text)![0].length;
  }

  function fail(path: string, message: string, code = "malformed-json", offset = index): never {
    throw new JsonError({ code, path, message, offset });
  }

  function readString(path: string): string {
    const start = index++;
    while (index < text.length) {
      const character = text[index++];
      if (character === "\\") index++;
      else if (character === '"') {
        try {
          const value: string = JSON.parse(text.slice(start, index));
          if (!value.isWellFormed()) fail(path, "JSON strings must contain valid Unicode", "invalid-unicode", start);
          return value;
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          fail(path, "Invalid JSON string", "malformed-json", start);
        }
      }
    }
    fail(path, "Unterminated JSON string", "malformed-json", start);
  }

  function readContainer(path: string, depth: number, object: boolean): void {
    if (depth > CONTRACT_LIMITS.depth) fail(path, `Container nesting exceeds ${CONTRACT_LIMITS.depth}`, "input-limit");
    const close = object ? "}" : "]";
    const keys = new Set<string>();
    index++;
    skipWhitespace();
    if (text[index] === close) {
      index++;
      return;
    }
    for (let item = 0; ; item++) {
      let name: string | number = item;
      if (object) {
        if (text[index] !== '"') fail(path, "Expected an object property name");
        const start = index;
        name = readString(path);
        if (keys.has(name)) fail(pointer(path, name), "Duplicate JSON property", "duplicate-key", start);
        keys.add(name);
        skipWhitespace();
        if (text[index] !== ":") fail(pointer(path, name), "Expected ':' after property name");
        index++;
      }
      readValue(pointer(path, name), depth + 1);
      skipWhitespace();
      if (text[index] === close) {
        index++;
        return;
      }
      if (text[index] !== ",") fail(path, `Expected ',' or '${close}'`);
      index++;
      skipWhitespace();
    }
  }

  function readValue(path: string, depth: number): void {
    skipWhitespace();
    const character = text[index];
    if (character === "{" || character === "[") readContainer(path, depth, character === "{");
    else if (character === '"') readString(path);
    else {
      scalar.lastIndex = index;
      const token = scalar.exec(text)?.[0];
      if (token === undefined) fail(path, "Expected a JSON value");
      if (/^-?[0-9]/.test(token) && /[.eE]/.test(token)) {
        fail(path, "Contract numbers must use plain integer notation", "number-format");
      }
      index = scalar.lastIndex;
    }
  }

  readValue("", 1);
  skipWhitespace();
  if (index !== text.length) fail("", "Unexpected content after JSON value");
}

export function decodeBoundedJson(bytes: Uint8Array, label: string, limit: number): { value: unknown } | { diagnostic: ContractDiagnostic } {
  if (bytes.byteLength > limit) {
    return { diagnostic: { code: "input-limit", path: "", message: `${label} exceeds ${limit / 1024} KiB` } };
  }
  let text: string;
  try {
    // Keep a BOM visible so it is rejected by the JSON scanner.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { diagnostic: { code: "invalid-utf8", path: "", message: `${label} must use valid UTF-8` } };
  }
  try {
    scanJson(text);
    // Contract counters are mathematical integers. JSON serializes -0 as 0, so
    // normalize before either execution or replay can observe a signed zero.
    return { value: JSON.parse(text, (_key, value: unknown) => Object.is(value, -0) ? 0 : value) };
  } catch (error) {
    if (error instanceof JsonError) return { diagnostic: error.diagnostic };
    if (error instanceof SyntaxError) return { diagnostic: { code: "malformed-json", path: "", message: "Invalid JSON document" } };
    throw error;
  }
}

export function decodeContract(bytes: Uint8Array) {
  return decodeBoundedJson(bytes, "Contract", CONTRACT_LIMITS.bytes);
}
