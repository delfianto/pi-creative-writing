import assert from "node:assert/strict";
import test from "node:test";
import { commandPath } from "../../src/pi/commands/path.js";

test("accepts Pi @ file-reference tokens as writer command paths", () => {
  assert.equal(commandPath("Specs/Chapter-01-Spec.md"), "Specs/Chapter-01-Spec.md");
  assert.equal(commandPath("@Specs/Chapter-01-Spec.md"), "Specs/Chapter-01-Spec.md");
  assert.equal(commandPath('@"Specs/Chapter 01-Spec.md"'), "Specs/Chapter 01-Spec.md");
  assert.equal(commandPath("@'Specs/Chapter 01-Spec.md'"), "Specs/Chapter 01-Spec.md");
  assert.equal(commandPath("@"), "");
});
