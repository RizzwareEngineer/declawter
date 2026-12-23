import { globSync } from "node:fs";
import { resolve } from "node:path";
import { type Result, run } from "./run.ts";
import { runSuite } from "./suite.ts";

const root = resolve(import.meta.dirname, "..");
const npx = (...args: string[]): Result => run("npx", ["--no-install", ...args], { cwd: root, shell: true });

const steps: [string, () => Result | Promise<Result>][] = [
  ["format and lint", () => npx("biome", "ci", ".")],
  ["types", () => npx("tsc", "--noEmit")],
  ["tests", () => runSuite(root, globSync(["src/**/*.test.ts", "checks/**/*.test.ts"], { cwd: root }))],
  ["rules", () => run(process.execPath, ["checks/rules.ts", "."], { cwd: root })],
  [
    "known vulnerabilities in what we ship",
    () =>
      run("npm", ["audit", "--omit=dev", "--omit=peer", "--audit-level=high"], { cwd: root, shell: true }),
  ],
];

let failed = 0;
for (const [name, step] of steps) {
  const started = Date.now();
  const { ok, output } = await step();
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${((Date.now() - started) / 1000).toFixed(1)} s`);
  if (!ok) {
    failed += 1;
    console.log(output);
  }
}
process.exitCode = failed === 0 ? 0 : 1;
