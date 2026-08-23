import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { guardWriterMutation } from "../../src/pi/mutation-guard.js";

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-guard-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  await Promise.all([
    writeFile(
      path.join(root, "Specs", "1.11-v1-Spec.md"),
      "---\nstatus: sealed\nsealed: 2026-08-23\ntarget: Scenes/1.11.md\n---\n",
    ),
    writeFile(path.join(root, "Specs", "1.11-v1-Run.md"), "ledger"),
    writeFile(path.join(root, "Scenes", "1.11.md"), "prose"),
    writeFile(
      path.join(root, ".writer", "session.json"),
      '{"activeSpec":"Specs/1.11-v1-Spec.md"}\n',
    ),
  ]);
  return root;
}

test("blocks generic mutations of sealed specs, active ledgers, and active manuscripts", async () => {
  const root = await project();
  for (const pathname of ["Specs/1.11-v1-Spec.md", "Specs/1.11-v1-Run.md", "Scenes/1.11.md"]) {
    const decision = await guardWriterMutation(root, "edit", { path: pathname });
    assert.equal(decision.block, true, pathname);
  }
  assert.deepEqual(await guardWriterMutation(root, "write", { path: "Notes.md" }), {
    block: false,
  });
  assert.deepEqual(await guardWriterMutation(root, "bash", { command: "anything" }), {
    block: false,
  });
});

test("allows creation and editing of a new unsealed revision", async () => {
  const root = await project();
  assert.deepEqual(await guardWriterMutation(root, "write", { path: "Specs/1.11-v2-Rev.md" }), {
    block: false,
  });
  assert.deepEqual(await guardWriterMutation(root, "write", { path: "Specs/1.11-v2-Spec.md" }), {
    block: false,
  });
  await writeFile(
    path.join(root, "Specs", "1.11-v2-Spec.md"),
    "---\nstatus: draft\ntarget: Scenes/1.11.md\n---\n",
  );
  assert.deepEqual(await guardWriterMutation(root, "edit", { path: "Specs/1.11-v2-Spec.md" }), {
    block: false,
  });
  await writeFile(
    path.join(root, "Specs", "1.11-v2-Rev.md"),
    "---\nstatus: sealed\nsealed: 2026-08-23\n---\n",
  );
  const sealedRevision = await guardWriterMutation(root, "edit", {
    path: "Specs/1.11-v2-Rev.md",
  });
  assert.equal(sealedRevision.block, true);
  assert.match(sealedRevision.reason ?? "", /revision requests are immutable/);
});

test("allows only manuscript edits whose resulting change is valid frontmatter", async () => {
  const root = await project();
  const manuscript = path.join(root, "Scenes", "1.11.md");
  await writeFile(manuscript, "---\ntitle: Old Title\nstatus: draft\n---\nBody prose.\n");

  assert.deepEqual(
    await guardWriterMutation(root, "edit", {
      path: "Scenes/1.11.md",
      edits: [{ oldText: "title: Old Title", newText: "title: New Title" }],
    }),
    { block: false },
  );
  assert.deepEqual(
    await guardWriterMutation(root, "edit", {
      path: "Scenes/1.11.md",
      edits: JSON.stringify([
        { oldText: "title: Old Title", newText: "title: Another Title" },
        { oldText: "status: draft", newText: "status: revised" },
      ]),
    }),
    { block: false },
  );

  const proseEdit = await guardWriterMutation(root, "edit", {
    path: "Scenes/1.11.md",
    oldText: "Body prose.",
    newText: "Changed body prose.",
  });
  assert.equal(proseEdit.block, true);
  assert.match(proseEdit.reason ?? "", /frontmatter.*body remains identical/);

  assert.equal(
    (
      await guardWriterMutation(root, "edit", {
        path: "Scenes/1.11.md",
        oldText: "title: Old Title",
        newText: "title: [broken",
      })
    ).block,
    true,
  );
  assert.equal(
    (
      await guardWriterMutation(root, "write", {
        path: "Scenes/1.11.md",
        content: "---\ntitle: Replacement\n---\nBody prose.\n",
      })
    ).block,
    true,
  );
});

test("allows adding valid frontmatter without changing a legacy manuscript body", async () => {
  const root = await project();
  assert.deepEqual(
    await guardWriterMutation(root, "edit", {
      path: "Scenes/1.11.md",
      oldText: "prose",
      newText: "---\ntitle: Chapter 1.11\nstatus: draft\n---\nprose",
    }),
    { block: false },
  );
});
