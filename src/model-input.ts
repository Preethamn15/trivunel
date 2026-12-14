export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function matchesKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

export function choice<T extends string>(value: unknown, allowed: readonly T[], name: string): T {
  const matched = allowed.find((item) => item === value);
  if (matched === undefined) throw new Error(`${name} must be one of ${allowed.join(", ")}`);
  return matched;
}

export function integer(value: unknown, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export function orderId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    throw new Error("orderId must contain 1–64 letters, digits, underscores, or hyphens");
  }
  return value;
}
