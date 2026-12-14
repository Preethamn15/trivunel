import { isRecord } from "./model-input.ts";
import { decodeContract } from "./contract-json.ts";
import { CONTRACT_SCHEMA_V1 } from "./contract-schema.ts";
import { checkSemantics } from "./contract-semantics.ts";
import { checkStructure } from "./contract-structure.ts";
import type { ContractDiagnostic } from "./contract-diagnostics.ts";
import type { ContractV1 } from "./contract-schema.ts";

export type ContractValidation = { ok: true; contract: ContractV1 } | { ok: false; diagnostics: ContractDiagnostic[] };

export function validateContract(bytes: Uint8Array): ContractValidation {
  const decoded = decodeContract(bytes);
  if ("diagnostic" in decoded) return { ok: false, diagnostics: [decoded.diagnostic] };

  const { value } = decoded;
  if (isRecord(value) && Object.hasOwn(value, "schemaVersion") && value.schemaVersion !== 1) {
    return { ok: false, diagnostics: [{ code: "unsupported-version", path: "/schemaVersion", message: "Only contract schema version 1 is supported" }] };
  }
  const structural = checkStructure(CONTRACT_SCHEMA_V1, value);
  if (structural.length > 0) return { ok: false, diagnostics: structural };

  const contract = value as ContractV1;
  const diagnostics = checkSemantics(contract);
  return diagnostics.length > 0 ? { ok: false, diagnostics } : { ok: true, contract };
}
