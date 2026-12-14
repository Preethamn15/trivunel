export type ContractDiagnostic = {
  code: string;
  path: string;
  message: string;
  offset?: number;
};

export function pointer(path: string, name: string | number): string {
  return `${path}/${String(name).replaceAll("~", "~0").replaceAll("/", "~1")}`;
}
