import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { readChanges } from "./needs.ts";
import { git, run } from "./run.ts";

const root = resolve(import.meta.dirname, "..");
const target = process.argv[2] ?? "origin/main";
const body = process.env.PR_BODY ?? "";
const base = git(root, "merge-base", target, "HEAD").trim();
const changes = readChanges(git(root, "diff", "--name-status", "-M", base, "HEAD"));
const present = changes.filter(({ status }) => status !== "D").flatMap(({ paths }) => paths.slice(-1));
const tests = present.filter((path) => path.endsWith(".test.ts"));
const product = changes.some(({ paths }) =>
  paths.some((path) => /^(src|sandbox|skills|checks)\//.test(path) && !path.endsWith(".test.ts")),
);
const claim = /^(No new test: \S.*|No behaviour change)\s*$/m.exec(body)?.[1];

function passes(folder: string, test: string): { ok: boolean; output: string } {
  return run(process.execPath, ["--test", "--test-reporter=tap", test], { cwd: folder });
}

function failsOnBase(): string[] {
  const folder = mkdtempSync(join(tmpdir(), "declawter-base-"));
  try {
    git(root, "archive", "--format=tar", "-o", join(folder, "base.tar"), base);
    const tar = process.platform === "win32" ? "C:\\Windows\\System32\\tar.exe" : "tar";
    const unpacked = run(tar, ["-xf", "base.tar"], { cwd: folder });
    if (!unpacked.ok) throw new Error(unpacked.output);
    if (existsSync(join(root, "node_modules")))
      symlinkSync(join(root, "node_modules"), join(folder, "node_modules"), "junction");
    const problems: string[] = [];
    for (const test of tests) {
      mkdirSync(dirname(join(folder, test)), { recursive: true });
      cpSync(join(root, test), join(folder, test));
      const { ok, output } = passes(folder, test);
      const unloaded = /ERR_MODULE_NOT_FOUND|SyntaxError|does not provide an export/.test(output);
      console.log(
        `${test}: ${ok ? "passes" : "fails"} on ${base.slice(0, 9)}${unloaded ? " because the code is missing, so read what it asserts" : ""}`,
      );
      if (ok) problems.push(`${test} also passes on the old code`);
    }
    return problems;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const problems: string[] = [];
if (product && tests.length === 0 && !claim) {
  problems.push('Product code changed without a test. Add one, or the line "No new test: <reason>".');
}
if (claim) console.log(`Claim to check against the diff: ${claim}`);
if (tests.length > 0 && claim !== "No behaviour change") problems.push(...failsOnBase());
for (const test of tests) if (!passes(root, test).ok) problems.push(`${test} fails on the last commit`);
for (const problem of problems) console.log(problem);
process.exitCode = problems.length === 0 ? 0 : 1;
