import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
import { addedCode, judgeSize } from "./size.ts";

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

test("only added code counts for the size, by the new name of a moved file", () => {
  const moved = (added: string, from: string, to: string) => `${added}\t0\t\0${from}\0${to}`;
  const numstat = [
    "300\t900\tsrc/core/engine.ts",
    "50\t0\tmypackage-lock.json",
    moved("150", "src/testing/big.ts", "checks/tool.ts"),
    moved("900", "src/core/o.ts", "src/core/o.test.ts"),
    "-\t-\tpicture.png",
    "600\t0\tdocs/a\tb.test.ts",
    "800\t0\tsrc/core/\u00e9 a.test.ts",
    "70\t0\tsrc/core/engine.live.ts",
    "90\t0\tsrc/testing/machine.ts",
    "80\t0\tsrc/guard/proto/guard.proto",
    "4000\t0\tpackage-lock.json",
    "60\t0\tREADME.md",
  ];
  assert.deepEqual(addedCode(`${numstat.join("\0")}\0`), { lines: 500, unread: [] });
  assert.deepEqual(addedCode(""), { lines: 0, unread: [] });
  assert.deepEqual(addedCode("7\t0\ta.md\tb.ts\0-\t-\tb.ts\0"), { lines: 7, unread: ["b.ts"] });
});

test("more than 500 lines of code fail, unless the text says why DC allowed it", () => {
  assert.equal(judgeSize({ lines: 500, unread: [] }, "").ok, true);
  for (const body of ["", "Size allowed by DC: \n", "Size allowed by DC: <reason>"]) {
    assert.equal(judgeSize({ lines: 501, unread: [] }, body).ok, false, body);
  }
  const { ok, text } = judgeSize({ lines: 501, unread: [] }, "## Risk\r\nSize allowed by DC: one table\r\n");
  assert.equal(ok, true);
  assert.match(text, /adds 501 lines.*Size allowed by DC: one table$/);
});

test("the path check fails a change that is too big, also one that hides its lines", () => {
  const folder = mkdtempSync(join(tmpdir(), "declawter-size-"));
  const commit = (name: string, text: string): void => {
    writeFileSync(join(folder, name), text);
    git(folder, "add", "-A");
    git(folder, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", name);
  };
  const check = (body = "") =>
    spawnSync(process.execPath, [join(import.meta.dirname, "paths.ts"), folder, "main"], {
      encoding: "utf8",
      env: { ...process.env, PR_BODY: body, GITHUB_STEP_SUMMARY: "" },
    });
  try {
    git(folder, "init", "-q", "-b", "main");
    commit("old.ts", "a\n".repeat(600));
    git(folder, "checkout", "-q", "-b", "change");
    git(folder, "mv", "old.ts", "new.ts");
    commit("a.ts", "a\n".repeat(500));
    assert.deepEqual([check().status, check().stdout.includes("adds 500 lines")], [0, true]);
    commit("b.ts", "b\n");
    assert.equal(check().status, 1);
    assert.equal(check("Size allowed by DC: one table").status, 0);
    commit(".gitattributes", "*.ts binary\n");
    git(folder, "rm", "-q", "b.ts");
    commit("c.ts", "\0\n");
    assert.deepEqual([check().status, check().stdout.includes("c.ts")], [1, true]);
    assert.equal(check("Size allowed by DC: one table").status, 0);
    git(folder, "mv", "c.ts", "c.png");
    commit(".gitattributes", "");
    assert.equal(check().status, 0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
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
