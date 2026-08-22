import { type WriterCommand, type WriterCommandEnvironment } from "./types.js";

function tokensFor(args: string): string[] {
  return args.trim() ? args.trim().split(/\s+/) : [];
}

function matches(command: WriterCommand, tokens: string[]): boolean {
  return command.path.every((part, index) => tokens[index] === part);
}

function validateCommands(commands: readonly WriterCommand[]): void {
  const paths = new Set<string>();
  for (const command of commands) {
    if (!command.path.length || command.path.some((part) => !part || /\s/.test(part)))
      throw new Error(`Invalid writer command path: ${command.path.join(" ") || "<empty>"}`);
    const key = command.path.join("\0");
    if (paths.has(key)) throw new Error(`Duplicate writer command path: ${command.path.join(" ")}`);
    paths.add(key);
    if (!command.usage.startsWith("/writer "))
      throw new Error(`Invalid writer command usage: ${command.usage}`);
    if (command.summary !== undefined && !command.summary.trim())
      throw new Error(`Empty writer command summary: ${command.path.join(" ")}`);
  }
}

export class WriterCommandRegistry {
  readonly help: string;
  readonly usage: string;
  private readonly ordered: readonly WriterCommand[];

  constructor(readonly commands: readonly WriterCommand[]) {
    validateCommands(commands);
    const visible = commands.filter((command) => command.summary);
    this.help = [
      "Writer commands:",
      ...visible.map((command) => `${command.usage} — ${command.summary}`),
    ].join("\n");
    this.usage = ["Usage: /writer help", ...visible.map((command) => command.usage)].join(" | ");
    this.ordered = [...commands].sort((left, right) => right.path.length - left.path.length);
  }

  async dispatch(args: string, environment: WriterCommandEnvironment): Promise<void> {
    const tokens = tokensFor(args);
    if (!tokens.length || tokens[0] === "help") {
      environment.ctx.ui.notify(this.help, "info");
      return;
    }
    const command = this.ordered.find(
      (candidate) => candidate.path.length <= tokens.length && matches(candidate, tokens),
    );
    if (!command) throw new Error(this.usage);
    await command.execute(tokens.slice(command.path.length), environment);
  }
}
