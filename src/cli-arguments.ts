export const EXIT = {
  success: 0, violation: 1, invalid: 2, conditional: 3, incomplete: 4,
  replay: 5, internal: 6, completion: 7,
} as const;

export const GATE_EXIT = {
  passed: EXIT.success, violation: EXIT.violation, "conditional-risk": EXIT.conditional,
  incomplete: EXIT.incomplete, "completion-required": EXIT.completion,
} as const;

export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode: number = EXIT.invalid) {
    super(message);
    this.exitCode = exitCode;
  }
}

type CommandSpec = { arguments: string[]; flags: string[]; values: string[] };
const analyze: CommandSpec = {
  arguments: ["CONTRACT"],
  flags: ["--json", "--human", "--gate", "--require-completion"],
  values: ["--export-report", "--export-witness", "--export", "--max-states", "--max-transitions"],
};
const commands = {
  help: { arguments: [], flags: [], values: [] },
  version: { arguments: [], flags: ["--json", "--human"], values: [] },
  schema: { arguments: [], flags: ["--report", "--json"], values: [] },
  validate: { arguments: ["INPUT"], flags: ["--report", "--json", "--human"], values: [] },
  analyze,
  replay: { arguments: ["CONTRACT", "WITNESS_OR_REPORT"], flags: ["--json", "--human"], values: [] },
  "analyze-contract": { arguments: ["CONTRACT"], flags: [], values: ["--export"] },
  "replay-contract": { arguments: ["CONTRACT", "WITNESS"], flags: [], values: [] },
} satisfies Record<string, CommandSpec>;
type Command = keyof typeof commands;

export function usage() {
  const lines = Object.entries(commands).filter(([name]) => !name.endsWith("-contract")).map(([name, spec]) =>
    `  ${name} ${spec.arguments.join(" ")} ${spec.flags.map((flag) => `[${flag}]`).join(" ")} ${spec.values
      .filter((value) => value !== "--export").map((value) => `[${value} VALUE]`).join(" ")}`.replace(/ +/g, " ").trim());
  return [
    "Trivunel · Bounded reliability analysis for AI agent workflows.",
    "Usage: trivunel COMMAND",
    ...lines.map((line) => `  ${line}`),
    "",
    "Use --report with schema or validate to work with portable reports.",
    "Use --gate with analyze to apply the fail-closed safety gate explicitly.",
    "Use --require-completion to also require a valid completion in every assumption world.",
    "Use -- to end option parsing.",
    "",
    "From a source checkout, run ./trivunel COMMAND or node src/cli.ts COMMAND.",
    "",
    "Examples",
    "  trivunel analyze fixtures/contracts/voucher.json --json --export-report voucher.report.json",
    "  trivunel replay fixtures/contracts/voucher.json voucher.report.json",
  ].join("\n");
}

export function parseArguments(args: string[]) {
  const [name = "help", ...rest] = args;
  if ((name === "-h" || name === "--help") && rest.length === 0) return parseArguments(["help"]);
  if ((name === "-v" || name === "--version") && rest.length === 0) return parseArguments(["version"]);
  if (!Object.hasOwn(commands, name)) throw new CliError(`Unknown command ${JSON.stringify(name)}. Run help for usage.`);
  const command = name as Command;
  const spec: CommandSpec = commands[command];
  if (rest.length === 1 && (rest[0] === "-h" || rest[0] === "--help")) return parseArguments(["help"]);
  const positions: string[] = [];
  const flags = new Set<string>();
  const values = new Map<string, string>();
  let options = true;
  for (let index = 0; index < rest.length; index++) {
    const argument = rest[index];
    if (options && argument === "--") {
      options = false;
    } else if (options && argument.startsWith("-")) {
      if (flags.has(argument) || values.has(argument)) throw new CliError(`Repeated option ${JSON.stringify(argument)}`);
      if (spec.flags.includes(argument)) flags.add(argument);
      else if (spec.values.includes(argument)) {
        const value = rest[++index];
        if (!value || value.startsWith("-")) throw new CliError(`Missing value for ${argument}`);
        values.set(argument, value);
      } else throw new CliError(`Unknown option ${JSON.stringify(argument)} for ${command}`);
    } else if (argument) positions.push(argument);
    else throw new CliError("Paths must be nonempty");
  }
  if (positions.length !== spec.arguments.length) {
    throw new CliError(`Usage: node src/cli.ts ${command} ${spec.arguments.join(" ")}`.trimEnd());
  }
  if (flags.has("--json") && flags.has("--human")) throw new CliError("Choose one of --json and --human");
  if (values.has("--export") && values.has("--export-witness")) throw new CliError("Choose one witness export option");
  return { command, positions, flags, values };
}

export type Arguments = ReturnType<typeof parseArguments>;
