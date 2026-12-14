import { isRecord } from "./model-input.ts";
import { pointer } from "./contract-diagnostics.ts";
import type { ContractDiagnostic } from "./contract-diagnostics.ts";
import type { Schema } from "./contract-schema.ts";

function tag(schema: Schema): { key: string | number; value: unknown } | undefined {
  if (schema.prefixItems?.[0]?.const !== undefined) return { key: 0, value: schema.prefixItems[0].const };
  for (const key of ["type", "kind"]) {
    const field = schema.properties?.[key];
    if (field?.const !== undefined) return { key, value: field.const };
  }
}

function observedTag(value: unknown, key: string | number): unknown {
  if (typeof key === "number" && Array.isArray(value)) return value[key];
  if (typeof key === "string" && isRecord(value) && Object.hasOwn(value, key)) return value[key];
}

function checkUnion(variants: readonly Schema[], value: unknown, path: string, found: ContractDiagnostic[]): void {
  const discriminant = tag(variants[0]);
  if (discriminant && variants.every((variant) => tag(variant)?.key === discriminant.key)) {
    const observed = observedTag(value, discriminant.key);
    const matching = variants.find((variant) => tag(variant)?.value === observed);
    if (matching) check(matching, value, path, found);
    else found.push({ code: "invalid-variant", path: pointer(path, discriminant.key), message: "Unknown or missing variant discriminator" });
    return;
  }

  for (const variant of variants) {
    const errors: ContractDiagnostic[] = [];
    check(variant, value, path, errors);
    if (errors.length === 0) return;
  }
  found.push({ code: "type-mismatch", path, message: "Value matches none of the allowed shapes" });
}

function checkArray(schema: Schema, array: unknown[], path: string, found: ContractDiagnostic[]): void {
  if ((schema.minItems !== undefined && array.length < schema.minItems) ||
      (schema.maxItems !== undefined && array.length > schema.maxItems)) {
    found.push({ code: "array-size", path, message: `Expected ${schema.minItems ?? 0}–${schema.maxItems ?? "unbounded"} items` });
    return;
  }
  const seen = new Set<unknown>();
  for (const [index, item] of array.entries()) {
    const childPath = pointer(path, index);
    if (schema.uniqueItems && seen.has(item)) found.push({ code: "duplicate-item", path: childPath, message: "List items must be unique" });
    seen.add(item);
    const itemSchema = schema.prefixItems?.[index] ?? schema.items;
    if (itemSchema) check(itemSchema, item, childPath, found);
  }
}

function checkObject(schema: Schema, value: Record<string, unknown>, path: string, found: ContractDiagnostic[]): void {
  const entries = Object.entries(value);
  if ((schema.minProperties !== undefined && entries.length < schema.minProperties) ||
      (schema.maxProperties !== undefined && entries.length > schema.maxProperties)) {
    found.push({ code: "map-size", path, message: `Expected ${schema.minProperties ?? 0}–${schema.maxProperties ?? "unbounded"} properties` });
    return;
  }
  for (const name of schema.required ?? []) {
    if (!Object.hasOwn(value, name)) found.push({ code: "missing-field", path: pointer(path, name), message: "Required field is missing" });
  }
  for (const [name, item] of entries) {
    const childPath = pointer(path, name);
    if (schema.propertyNames) check(schema.propertyNames, name, childPath, found);
    if (schema.properties && Object.hasOwn(schema.properties, name)) check(schema.properties[name], item, childPath, found);
    else if (schema.additionalProperties) check(schema.additionalProperties, item, childPath, found);
    else found.push({ code: "unknown-field", path: childPath, message: "Field is not defined by contract v1" });
  }
}

function check(schema: Schema, value: unknown, path: string, found: ContractDiagnostic[]): void {
  if (schema.anyOf) return checkUnion(schema.anyOf, value, path, found);
  if (schema.const !== undefined && schema.const !== value) {
    found.push({ code: "invalid-value", path, message: `Expected ${JSON.stringify(schema.const)}` });
  }
  if (schema.enum && !schema.enum.some((option) => option === value)) {
    found.push({ code: "invalid-value", path, message: `Expected one of ${schema.enum.join(", ")}` });
  }
  if (schema.not?.enum.some((option) => option === value) ||
      (schema.pattern && typeof value === "string" && !new RegExp(schema.pattern).test(value))) {
    found.push({ code: "unsafe-identifier", path, message: "Identifier contains invalid characters, is too long, or is reserved" });
  }
  if (schema.type === "array" && Array.isArray(value)) checkArray(schema, value, path, found);
  else if (schema.type === "object" && isRecord(value)) checkObject(schema, value, path, found);
  else if (schema.type === "integer" && typeof value === "number" && Number.isSafeInteger(value)) {
    if ((schema.minimum !== undefined && value < schema.minimum) || (schema.maximum !== undefined && value > schema.maximum)) {
      found.push({ code: "integer-range", path, message: `Expected an integer from ${schema.minimum} to ${schema.maximum}` });
    }
  } else if (schema.type && !((schema.type === "string" && typeof value === "string") ||
      (schema.type === "boolean" && typeof value === "boolean"))) {
    found.push({ code: "type-mismatch", path, message: `Expected ${schema.type}` });
  }
}

export function checkStructure(schema: Schema, value: unknown): ContractDiagnostic[] {
  const diagnostics: ContractDiagnostic[] = [];
  check(schema, value, "", diagnostics);
  return diagnostics;
}
