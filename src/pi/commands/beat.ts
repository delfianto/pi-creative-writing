import {
  acceptActiveBeat,
  commitActiveBeat,
  openActiveBeat,
  validateActiveBeat,
} from "../../workflow/beat-transaction.js";
import { renderJson } from "../../workflow/transaction.js";
import { assertNoArguments, type WriterCommand } from "./types.js";

const beatUsage = "/writer beat open|validate|accept|commit";

export const beatCommands = [
  {
    path: ["beat"],
    usage: beatUsage,
    async execute() {
      throw new Error(`Usage: ${beatUsage}`);
    },
  },
  {
    path: ["beat", "open"],
    usage: "/writer beat open",
    async execute(args, { ctx }) {
      assertNoArguments(args, "/writer beat open");
      const result = await openActiveBeat(ctx.cwd);
      ctx.ui.notify(
        `Beat ${result.beat} is now drafting. Draft only beneath its canonical story-spec callout.`,
        "info",
      );
    },
  },
  {
    path: ["beat", "validate"],
    usage: "/writer beat validate",
    async execute(args, { ctx }) {
      assertNoArguments(args, "/writer beat validate");
      const result = await validateActiveBeat(ctx.cwd);
      ctx.ui.notify(renderJson(result.validation), result.validation.ok ? "info" : "error");
    },
  },
  {
    path: ["beat", "accept"],
    usage: "/writer beat accept <criterion-number> <evidence>",
    async execute(args, { ctx }) {
      const number = Number(args[0]);
      if (!Number.isSafeInteger(number) || number < 1 || !args.slice(1).join(" ").trim())
        throw new Error("Usage: /writer beat accept <criterion-number> <evidence>");
      const result = await acceptActiveBeat(ctx.cwd, number, args.slice(1).join(" "));
      ctx.ui.notify(
        `Recorded evidence for Beat ${result.beat}, criterion ${result.criterion}.`,
        "info",
      );
    },
  },
  {
    path: ["beat", "commit"],
    usage: "/writer beat commit",
    async execute(args, { ctx }) {
      assertNoArguments(args, "/writer beat commit");
      const result = await commitActiveBeat(ctx.cwd);
      ctx.ui.notify(`Beat ${result.beat} passed and was committed.`, "info");
    },
  },
] satisfies readonly WriterCommand[];
