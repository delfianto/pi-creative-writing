import assert from "node:assert/strict";
import test from "node:test";
import { writerArgumentCompletions, writerHelp } from "../../src/pi/commands/registry.js";

test("lists every top-level writer workflow command", () => {
  assert.match(writerHelp, /\/writer config/);
  assert.match(writerHelp, /\/writer debug \[user-input\]/);
  assert.match(writerHelp, /\/writer spec \[path\]\|clear/);
  assert.match(writerHelp, /\/writer preset \[name\]\|list\|clear/);
  assert.doesNotMatch(writerHelp, /preset use/);
  assert.doesNotMatch(writerHelp, /preset status/);
  assert.match(writerHelp, /\/writer execute/);
  assert.match(writerHelp, /\/writer timeline init/);
  assert.match(writerHelp, /\/writer beat edit <number> <instruction>/);
  assert.match(writerHelp, /\/writer polish <number> <instruction>/);
  assert.match(writerHelp, /\/writer line-edit <instruction>/);
  assert.doesNotMatch(writerHelp, /beat open\|validate\|accept\|commit/);
  assert.doesNotMatch(writerHelp, /timeline init resume/);
});

test("completes the flat public writer command surface", () => {
  assert.deepEqual(
    writerArgumentCompletions("timeline r")?.map((item) => item.value),
    ["timeline resume", "timeline rebuild"],
  );
  assert.deepEqual(
    writerArgumentCompletions("polish")?.map((item) => item.value),
    ["polish", "polish cancel"],
  );
  assert.deepEqual(
    writerArgumentCompletions("line-edit")?.map((item) => item.value),
    ["line-edit", "line-edit cancel"],
  );
  assert.deepEqual(
    writerArgumentCompletions("beat")?.map((item) => item.value),
    ["beat edit"],
  );
  assert.equal(writerArgumentCompletions("timeline init resume"), null);
});
