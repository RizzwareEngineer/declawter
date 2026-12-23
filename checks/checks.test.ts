import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findComments } from "./comments.ts";
import { scanSecrets } from "./gitleaks.ts";
import { missingHeadings } from "./headings.ts";
import { needsOf, readChanges } from "./needs.ts";
import { findPrivate } from "./private.ts";
import { git } from "./run.ts";
import { addedCode, sizeProblem } from "./size.ts";

test("a comment is found, and a link or a pattern is not taken for one", () => {
  const text = 'const link = "https://example.com";\nconst path = /a\\/\\/b/;\nrun(); // later\n/* old */\n';
  assert.deepEqual(findComments("a.ts", text), [3, 4]);
  assert.deepEqual(findComments("a.sh", "#!/bin/sh\necho a#b\n  # note\n"), [3]);
  assert.deepEqual(findComments("sandbox/Dockerfile", "# syntax\nFROM a\n"), [1]);
  assert.deepEqual(findComments("a.css", "a { color: red }\n/* b */\n"), [2]);
  assert.deepEqual(findComments("a.md", "# Title\n"), []);
});

test("a private detail is found, and made-up ones are allowed", () => {
  const at = "@";
  assert.equal(findPrivate(`mail jane${at}company.com now`, []).length, 1);
  assert.deepEqual(findPrivate(`mail jane${at}example.com or a${at}shop.test`, []), []);
  assert.equal(findPrivate(["https://claude.ai", "code", "session_1"].join("/"), []).length, 1);
  assert.equal(findPrivate(["/home", "jane", "x"].join("/"), []).length, 1);
  assert.deepEqual(findPrivate("one\nJane Doe", ["jane doe"]), [{ line: 2, what: "a private term" }]);
});

test("each missing heading of a pull request text is named", () => {
  const body = "## What Changed\r\nx\r\n## Verification\n### Risk and Rollback\n";
  assert.deepEqual(missingHeadings(body), ["Risk and Rollback", "Deploy Notes"]);
});

test("an unknown path, both names of a moved file and a deleted test need a reviewer", () => {
  const map = [
    { match: "^README\\.md$", needs: [] },
    { match: "\\.test\\.ts$", needs: ["fast simulation"] },
  ];
  const needs = (diff: string): string[] => needsOf(readChanges(diff), map);
  assert.deepEqual(needs("M\tREADME.md\n"), []);
  assert.deepEqual(needs("A\tsrc/a.test.ts\n"), ["fast simulation"]);
  assert.deepEqual(needs("D\tsrc/a.test.ts\n"), ["fast simulation", "reviewer"]);
  assert.deepEqual(needs("R100\tsrc/gate.ts\tREADME.md\n"), ["fast simulation", "reviewer"]);
});

test("only added code counts for the size, and not tests, documents or generated files", () => {
  const numstat = [
    "300\t900\tsrc/core/engine.ts",
    "200\t0\tsandbox/{a.sh => b.sh}",
    "-\t-\tpicture.png",
    "800\t0\tsrc/core/engine.test.ts",
    "70\t0\tsrc/core/engine.live.ts",
    "90\t0\tsrc/testing/machine.ts",
    "80\t0\tsrc/guard/proto/guard.proto",
    "4000\t0\tpackage-lock.json",
    "60\t0\tREADME.md",
  ].join("\n");
  assert.equal(addedCode(`${numstat}\n`), 500);
  assert.equal(addedCode(""), 0);
});

test("more than 500 lines of code fail, unless the text says why DC allowed it", () => {
  assert.equal(sizeProblem(500, ""), undefined);
  assert.match(sizeProblem(501, "") ?? "", /adds 501 lines/);
  assert.match(sizeProblem(501, "Size allowed by DC: \n") ?? "", /adds 501 lines/);
  assert.equal(sizeProblem(501, "## Risk\r\nSize allowed by DC: one table\r\n"), undefined);
});

test("the secret scan finds a planted key, also after a later commit removed it", async () => {
  const folder = mkdtempSync(join(tmpdir(), "declawter-secret-"));
  const commit = (name: string): void => {
    git(folder, "add", "-A");
    git(folder, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", name);
  };
  try {
    git(folder, "init", "-q");
    writeFileSync(join(folder, "a.txt"), "nothing\n");
    commit("one");
    assert.equal((await scanSecrets(folder)).ok, true);
    writeFileSync(join(folder, "a.txt"), `key = "${"ghp_"}${"aB3dE6gH9jK2mN5pQ8sT1vW4xY7zA0cD2fG5"}"\n`);
    commit("two");
    writeFileSync(join(folder, "a.txt"), "nothing\n");
    commit("three");
    assert.equal((await scanSecrets(folder)).ok, false);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
