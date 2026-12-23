import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findComments } from "./comments.ts";
import { install, scanSecrets } from "./gitleaks.ts";
import { missingHeadings } from "./headings.ts";
import { needsOf, readChanges } from "./needs.ts";
import { findPrivate } from "./private.ts";
import { git, run } from "./run.ts";

test("a comment is found, and a link or a pattern is not taken for one", () => {
  const text = 'const link = "https://example.com";\nconst path = /a\\/\\/b/;\nrun(); // later\n/* old */\n';
  assert.deepEqual(findComments("a.ts", text), [3, 4]);
  assert.deepEqual(findComments("a.sh", "#!/bin/sh\necho a#b\n  # note\n"), [3]);
  assert.deepEqual(findComments("sandbox/Dockerfile", "# syntax\nFROM a\n"), [1]);
  assert.deepEqual(findComments("a.css", "a { color: red }\n/* b */\n"), [2]);
  assert.deepEqual(findComments("a.md", "# Title\n"), []);
});

test("a comment after code is found, and a # in a string or a word is not", () => {
  const yaml = [
    "on: push # x",
    'name: "a # b"',
    "other: 'it''s # b'",
    "word: a#b",
    "steps:",
    "  - run: |",
    "      echo it # y",
    '      echo "a # b" a#b',
    "  - run: npm test",
    "    # z",
    "list: [a, 'b # c', \"d # e\"] # w",
    "text: don't # v",
    'long: "one',
    '  # two"',
    "folded: > # u",
    "  words",
    "",
  ].join("\n");
  assert.deepEqual(findComments("a.yml", yaml), [1, 7, 10, 11, 12, 15]);
  assert.deepEqual(findComments("a.yaml", yaml), [1, 7, 10, 11, 12, 15]);
  const shell = [
    "#!/bin/sh",
    "echo one # x",
    `echo 'a # b' "c # d" e#f $# $\{a#b} \\# g`,
    'echo "$(run "a # b") # c"; # y',
    "cat <<END",
    "it's text",
    "END",
    "echo two # z",
    "echo 'one",
    "# two'",
    "(run) # w",
    "",
  ].join("\n");
  assert.deepEqual(findComments("a.sh", shell), [2, 4, 8, 11]);
  assert.deepEqual(findComments("a.sh", 'echo "open\necho one # x\n'), [2]);
  assert.deepEqual(findComments("a.yml", 'a: "open\nb: one # x\n'), [2]);
});

test("a list of changed files that is cut off or unknown is refused", () => {
  for (const list of ["M\ta.ts\n", "M\0a.ts", "M\0", "R100\0a.ts\0", "Q\0a.ts\0"]) {
    assert.throws(() => readChanges(list), /git diff/);
  }
  assert.deepEqual(readChanges(""), []);
});

test("a program that fails, is killed or is missing is no success", () => {
  assert.equal(run(process.execPath, ["-e", ""]).ok, true);
  assert.equal(run(process.execPath, ["-e", "process.exitCode = 3"]).ok, false);
  assert.equal(run(process.execPath, ["-e", "process.kill(process.pid, 'SIGKILL')"]).ok, false);
  assert.equal(run("declawter-no-such-program", []).ok, false);
  assert.throws(() => git(tmpdir(), "no-such-command"), /no-such-command/);
});

test("a gitleaks download with another checksum is refused", async () => {
  const folder = mkdtempSync(join(tmpdir(), "declawter-download-"));
  try {
    const download = async (): Promise<Response> => new Response("not gitleaks");
    await assert.rejects(install(join(folder, "gitleaks"), download), /pinned checksum/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a private detail is found, and made-up ones are allowed", () => {
  const at = "@";
  assert.equal(findPrivate(`mail jane${at}company.com now`, []).length, 1);
  assert.deepEqual(findPrivate(`mail jane${at}example.com or a${at}shop.test`, []), []);
  assert.equal(findPrivate(["https://claude.ai", "code", "session_1"].join("/"), []).length, 1);
  assert.equal(findPrivate(["/home", "jane", "x"].join("/"), []).length, 1);
  assert.equal(findPrivate(`mail jane${at}163.com`, []).length, 1);
  assert.equal(findPrivate(`mail jane${at}1.2.3.com`, []).length, 1);
  for (const start of ["/mnt/c/Users", "/mnt/c/users", "/Users", "C:/Users", "c:\\Users"]) {
    assert.equal(findPrivate(`${start}${start.at(-6)}jane`, []).length, 1, start);
  }
  assert.deepEqual(findPrivate("node@24.19.5, a@1.0.0-beta, b@2.0.0-rc.1 and c@1.x", []), []);
  assert.deepEqual(findPrivate(`noreply${at}github.com 1+a${at}users.noreply.github.com`, []), []);
  assert.equal(findPrivate(`a.noreply${at}github.com`, []).length, 1);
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
  const needs = (...fields: string[]): string[] => needsOf(readChanges(`${fields.join("\0")}\0`), map);
  assert.deepEqual(needs("M", "README.md"), []);
  assert.deepEqual(needs("A", "src/a.test.ts"), ["fast simulation"]);
  assert.deepEqual(needs("D", "src/a.test.ts"), ["fast simulation", "reviewer"]);
  assert.deepEqual(needs("R100", "src/gate.ts", "README.md"), ["fast simulation", "reviewer"]);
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
