import assert from "node:assert/strict";
import test from "node:test";
import { WriterCommandRegistry } from "../../src/pi/commands/router.js";
import { type WriterCommand, type WriterCommandEnvironment } from "../../src/pi/commands/types.js";

function environment(notifications: string[]): WriterCommandEnvironment {
  return {
    ctx: {
      ui: {
        notify(message: string) {
          notifications.push(message);
        },
      },
    },
  } as unknown as WriterCommandEnvironment;
}

test("routes the longest command path and preserves only trailing arguments", async () => {
  const calls: Array<{ command: string; args: string[] }> = [];
  const commands = [
    {
      path: ["timeline"],
      usage: "/writer timeline",
      summary: "show timeline status",
      async execute(args) {
        calls.push({ command: "timeline", args });
      },
    },
    {
      path: ["timeline", "init", "resume"],
      usage: "/writer timeline init resume",
      async execute(args) {
        calls.push({ command: "resume", args });
      },
    },
  ] satisfies readonly WriterCommand[];

  await new WriterCommandRegistry(commands).dispatch("timeline init resume extra", environment([]));
  assert.deepEqual(calls, [{ command: "resume", args: ["extra"] }]);
});

test("generates help from visible executable definitions", async () => {
  const notifications: string[] = [];
  const commands = [
    {
      path: ["status"],
      usage: "/writer status",
      summary: "show status",
      async execute() {},
    },
    {
      path: ["status", "raw"],
      usage: "/writer status raw",
      async execute() {},
    },
  ] satisfies readonly WriterCommand[];

  const registry = new WriterCommandRegistry(commands);
  assert.equal(registry.help, "Writer commands:\n/writer status — show status");
  await registry.dispatch("", environment(notifications));
  assert.equal(notifications[0], registry.help);
  await assert.rejects(
    registry.dispatch("unknown", environment(notifications)),
    /Usage: \/writer help \| \/writer status/,
  );
});

test("rejects duplicate command paths when constructing the registry", () => {
  const duplicate = {
    path: ["status"],
    usage: "/writer status",
    async execute() {},
  } satisfies WriterCommand;
  assert.throws(
    () => new WriterCommandRegistry([duplicate, duplicate]),
    /Duplicate writer command path: status/,
  );
});
