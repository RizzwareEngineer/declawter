import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { pathToFileURL } from "node:url";
import { scanSecrets } from "./gitleaks.ts";
import { git, gitBytes } from "./run.ts";

const root = resolve(import.meta.dirname, "..");
const at = "@";
const publicAddress = `1+tester${at}users.noreply.github.com`;
const key = `key = "${["ghp", "aB3dE6gH9jK2mN5pQ8sT1vW4xY7zA0cD2fG5"].join("_")}"\n`;
const passing = 'import { test } from "node:test";\ntest("one", () => {});\n';
const failing = 'import { test } from "node:test";\ntest("one", () => {\n  throw new Error("no");\n});\n';

function temporary(t: TestContext): string {
  const folder = mkdtempSync(join(tmpdir(), "declawter-program-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function write(folder: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
}

function gitAs(folder: string, address: string, ...args: string[]): string {
  const settings = [
    "user.name=Tester",
    `user.email=${address}`,
    "commit.gpgsign=false",
    "core.autocrlf=false",
  ];
  return git(folder, ...settings.flatMap((setting) => ["-c", setting]), ...args);
}

function commit(
  folder: string,
  files: Record<string, string>,
  message = "Change",
  address = publicAddress,
): void {
  write(folder, files);
  gitAs(folder, address, "add", "-A");
  gitAs(folder, address, "commit", "-q", "--allow-empty", "-m", message);
}

function repo(t: TestContext, files: Record<string, string> = { "a.txt": "nothing\n" }): string {
  const folder = temporary(t);
  git(folder, "init", "-q", "-b", "main");
  commit(folder, files);
  return folder;
}

function project(t: TestContext): string {
  const folder = temporary(t);
  const isTest = (path: string): boolean => path.endsWith(".test.ts");
  for (const name of ["checks", "src", "biome.json", "package.json", "tsconfig.json"]) {
    cpSync(join(root, name), join(folder, name), { recursive: true, filter: (path) => !isTest(path) });
  }
  symlinkSync(join(root, "node_modules"), join(folder, "node_modules"), "junction");
  git(folder, "init", "-q", "-b", "main");
  commit(folder, { ".gitignore": "node_modules\n" });
  git(folder, "tag", "base");
  return folder;
}

interface Ended {
  code: number | null;
  output: string;
}

function start(program: string, args: string[], changes: NodeJS.ProcessEnv = {}): Ended {
  const unwanted = /^(NODE_TEST_CONTEXT|PR_BODY|GITHUB_STEP_SUMMARY|PRIVATE_TERMS_FILE)$/;
  const kept = Object.entries(process.env).filter(
    ([name]) => !unwanted.test(name) && !(name.toUpperCase() === "PATH" && "PATH" in changes),
  );
  const env = { ...Object.fromEntries(kept), ...changes };
  const done = spawnSync(process.execPath, [program, ...args], { env, encoding: "utf8" });
  return { code: done.status, output: `${done.stdout}${done.stderr}` };
}

function fails({ code, output }: Ended, reason: RegExp): void {
  assert.match(output, reason);
  assert.equal(code, 1, output);
}

function rules(t: TestContext, folder: string, changes: NodeJS.ProcessEnv = {}): Ended {
  const terms = join(temporary(t), "terms.txt");
  writeFileSync(terms, "jane doe\n");
  return start(join(root, "checks", "rules.ts"), [folder], { PRIVATE_TERMS_FILE: terms, ...changes });
}

function newTests(folder: string, changes: NodeJS.ProcessEnv = {}): Ended {
  return start(join(folder, "checks", "new-tests.ts"), ["base"], changes);
}

function commitUnusualName(folder: string, name: string): void {
  const blob = gitBytes(folder, "export {};\n", "hash-object", "-w", "--stdin").toString("utf8").trim();
  gitBytes(folder, `100644 ${blob}\t${name}\0`, "update-index", "-z", "--index-info");
  gitAs(folder, publicAddress, "commit", "-q", "-m", "Change");
}

test("rules passes a clean folder and history", (t) => {
  const folder = repo(t, { "a.txt": `noreply${at}example.com\n`, "run.sh": "echo a#b\n" });
  const { code, output } = rules(t, folder);
  assert.equal(output, "2 files, 1 private terms\n");
  assert.equal(code, 0);
});

test("a .gitleaks.toml does not switch off the secret scan", (t) => {
  const settings = '[[rules]]\nid = "none"\nregex = "matches-nothing"\n';
  const folder = repo(t, { "a.txt": key, ".gitleaks.toml": settings });
  const ended = rules(t, folder);
  fails(ended, /\.gitleaks\.toml could switch off/);
  assert.equal([...ended.output.matchAll(/leaks found: 1/g)].length, 2, ended.output);
});

test("a .gitleaksignore does not switch off the secret scan", (t) => {
  const folder = repo(t, { "a.txt": key });
  const finding = "a.txt:github-pat:1";
  commit(folder, { ".gitleaksignore": `${finding}\n${join(folder, finding)}\n` });
  const ended = rules(t, folder);
  fails(ended, /\.gitleaksignore could switch off/);
  fails(ended, /leaks found: 1/);
  fails(rules(t, repo(t, { "sub/.gitleaksignore": "" })), /\.gitleaksignore could switch off/);
});

test("a key that is not committed yet is found", (t) => {
  const folder = repo(t);
  write(folder, { "b.txt": key });
  fails(rules(t, folder), /leaks found: 1/);
});

test("git attributes, a NUL byte and an allow mark do not hide a key", (t) => {
  const hidden = repo(t, { "a.txt": key, ".gitattributes": "*.txt -diff\n" });
  commit(hidden, { "a.txt": "nothing\n" });
  fails(rules(t, hidden), /leaks found: 1/);
  const binary = repo(t, { "a.txt": `\0\n${key}` });
  commit(binary, { "a.txt": "nothing\n" });
  fails(rules(t, binary), /leaks found: 1/);
  fails(rules(t, repo(t, { "a.txt": `${key.trim()} gitleaks:allow\n` })), /leaks found: 1/);
});

test("a key that a merge added and the next commit removed is found", (t) => {
  const folder = repo(t);
  git(folder, "checkout", "-q", "-b", "side");
  commit(folder, { "side.txt": "side\n" });
  git(folder, "checkout", "-q", "main");
  commit(folder, { "main.txt": "main\n" });
  gitAs(folder, publicAddress, "merge", "-q", "--no-commit", "--no-ff", "side");
  commit(folder, { "a.txt": key });
  assert.equal(git(folder, "rev-list", "--merges", "HEAD").trim().split("\n").length, 1);
  commit(folder, { "a.txt": "nothing\n" });
  fails(rules(t, folder), /leaks found/);
});

test("a history that is not whole fails", async (t) => {
  const folder = repo(t, { "a.txt": key });
  commit(folder, { "a.txt": "nothing\n" });
  const shallow = join(temporary(t), "shallow");
  git(folder, "clone", "-q", "--depth", "1", pathToFileURL(folder).href, shallow);
  fails(rules(t, shallow), /clone is shallow/);

  const broken = repo(t, { "a.txt": "one\n" });
  const blob = git(broken, "rev-parse", "HEAD:a.txt").trim();
  commit(broken, { "a.txt": "two\n" });
  rmSync(join(broken, ".git", "objects", blob.slice(0, 2), blob.slice(2)), { force: true });
  assert.equal((await scanSecrets(broken)).ok, false);
  fails(rules(t, broken), /cat-file/);
});

test("private details in commits are found", (t) => {
  const address = `jane${at}company.com`;
  const inMessage = repo(t);
  commit(inMessage, {}, `Ask ${address}`);
  fails(rules(t, inMessage), /commit \w+ holds a real email address/);

  const link = repo(t);
  commit(link, {}, `See ${["https://claude.ai", "code", "session_1"].join("/")}`);
  fails(rules(t, link), /commit \w+ holds a session link/);

  const author = repo(t);
  commit(author, {}, "Change", `jane${at}example.com`);
  fails(rules(t, author), /an author address[\s\S]*committer address/);
});

test("private details in file names and older versions are found", (t) => {
  const address = `jane${at}company.com`;
  const inOldVersion = repo(t, { "a.txt": `one\n${address}\n` });
  commit(inOldVersion, { "a.txt": "nothing\n" });
  fails(rules(t, inOldVersion), /a\.txt:2 in version \w+ holds a real email address/);

  const inOldName = repo(t, { [address]: "nothing\n", "b.txt": "Jane Doe\n" });
  git(inOldName, "rm", "-q", address, "b.txt");
  commit(inOldName, { "a.txt": "nothing\n" });
  fails(rules(t, inOldName), /file name "jane.*" holds a real email address/);
  fails(rules(t, inOldName), /b\.txt:1 in version \w+ holds a private term/);

  const uncommitted = repo(t);
  write(uncommitted, { [address]: "nothing\n", "b.txt": address });
  fails(rules(t, uncommitted), /b\.txt:1 holds a real email address\nfile name "jane.*" holds/);
});

test("rules fails on a comment and on a pull request text without its headings", (t) => {
  fails(rules(t, repo(t, { "a.yml": "on: push # x\n" })), /a\.yml:1 holds a comment/);
  fails(rules(t, repo(t), { PR_BODY: "nothing" }), /no heading "## Verification"/);
});

test("a changed test of the checks asks for a reviewer, also under an unusual name", (t) => {
  const folder = repo(t);
  const paths = (): Ended => start(join(root, "checks", "paths.ts"), [folder, "base"]);
  git(folder, "tag", "base");
  commit(folder, { "src/\u00e9.test.ts": passing });
  assert.match(paths().output, /changes 1 files and needs: fast simulation\n/);
  commit(folder, { "checks/\u00e9.test.ts": passing });
  assert.match(paths().output, /changes 2 files and needs: fast simulation, reviewer\n/);
  assert.equal(paths().code, 0);
  fails(start(join(root, "checks", "paths.ts"), [folder, "no-such-base"]), /no-such-base/);
});

test("a program that can't find git fails", (t) => {
  const folder = project(t);
  const env = { PATH: temporary(t) };
  fails(rules(t, folder, env), /ENOENT/);
  fails(newTests(folder, env), /ENOENT/);
  fails(start(join(root, "checks", "paths.ts"), [folder, "base"], env), /ENOENT/);
});

test("product code without a test fails, whatever its name", (t) => {
  for (const name of ["src/b.ts", "src/b c.ts", "src/b\u00e9.ts", "src/b\nc.ts"]) {
    const folder = project(t);
    commitUnusualName(folder, name);
    fails(newTests(folder), /Product code changed without a test/);
    assert.equal(newTests(folder, { PR_BODY: "No new test: a reason" }).code, 0, name);
  }
});

test("a new test must fail on the old code and pass on the new", (t) => {
  for (const name of ["src/b.test.ts", "src/\u00e9.test.ts"]) {
    const folder = project(t);
    commit(folder, { [name]: passing });
    fails(newTests(folder), /does not fail on the old code/);
    assert.equal(newTests(folder, { PR_BODY: "No behaviour change" }).code, 0);
    commit(folder, { [name]: failing });
    fails(newTests(folder), /does not pass on the last commit/);
    const asserts = `import { ready } from "./ready.ts";\n${passing}`;
    commit(folder, { [name]: asserts, "src/ready.ts": "export const ready = true;\n" });
    assert.equal(newTests(folder).code, 0);
    commit(folder, { [name]: 'process.kill(process.pid, "SIGKILL");\n' });
    fails(newTests(folder), /does not fail on the old code/);
  }
});

const skippedSuite =
  'import { describe, test } from "node:test";\n\ndescribe.skip("a", () => {\n  test("b", () => {\n    throw new Error("no");\n  });\n});\n';

test("a skipped, todo, empty or failing test is no success, whatever it prints", (t) => {
  const folder = temporary(t);
  const suite = pathToFileURL(join(root, "checks", "suite.ts")).href;
  write(folder, {
    "suite.mjs": `import { runSuite } from ${JSON.stringify(suite)};\nconst { ok, output } = await runSuite(import.meta.dirname, process.argv.slice(2));\nconsole.log(output);\nprocess.exitCode = ok ? 0 : 1;\n`,
    "good.test.ts": passing,
  });
  const cases: [string, RegExp][] = [
    [skippedSuite, /a was skipped/],
    [`console.log("# tests 9\\n# skipped 0");\n${passing}test.skip("a", () => {});\n`, /a was skipped/],
    [`${passing}test("a", (t) => t.skip());\n`, /a was skipped/],
    [`${passing}test.todo("a");\n`, /a was skipped or is a todo/],
    ["export {};\n", /bad\.test\.ts ran no test/],
    ['import { describe } from "node:test";\ndescribe("a", () => {});\n', /bad\.test\.ts ran no test/],
    [`${passing}process.exit(0);\n`, /bad\.test\.ts ran no test/],
    [failing, /one failed/],
    ['process.kill(process.pid, "SIGKILL");\n', /bad\.test\.ts failed/],
  ];
  for (const [text, reason] of cases) {
    write(folder, { "bad.test.ts": text });
    fails(start(join(folder, "suite.mjs"), ["good.test.ts", "bad.test.ts"]), reason);
  }
  fails(start(join(folder, "suite.mjs"), []), /no test file/);
  assert.equal(start(join(folder, "suite.mjs"), ["good.test.ts"]).code, 0);
});

test("npm run check fails on a skipped test and names each step", (t) => {
  const folder = project(t);
  const all = (text: string): Ended => {
    write(folder, { "src/b.test.ts": text });
    return start(join(folder, "checks", "all.ts"), []);
  };
  const ended = all(skippedSuite);
  fails(ended, /^FAIL {2}tests/m);
  assert.match(ended.output, /^pass {2}format and lint[\s\S]*^pass {2}types[\s\S]*^pass {2}rules/m);
  assert.match(all(passing).output, /^pass {2}tests/m);
});
