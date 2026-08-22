import assert from "node:assert/strict";
import test from "node:test";
import { writerHelp } from "../../src/pi/commands/registry.js";

test("lists every top-level writer workflow command", () => {
  assert.match(writerHelp, /\/writer config/);
  assert.match(writerHelp, /\/writer spec \[path\]\|clear/);
  assert.match(writerHelp, /\/writer preset \[name\]\|list\|clear/);
  assert.doesNotMatch(writerHelp, /preset use/);
  assert.doesNotMatch(writerHelp, /preset status/);
  assert.match(writerHelp, /\/writer timeline init/);
  assert.match(writerHelp, /\/writer beat open\|validate\|accept\|commit/);
});
