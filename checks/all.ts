import { resolve } from "node:path";
import { type Result, run } from "./run.ts";

const root = resolve(import.meta.dirname, "..");
const npx = (...args: string[]): Result => run("npx", ["--no-install", ...args], { cwd: root, shell: true });

function tests(): Result {
  const done = run(
    process.execPath,
    ["--test", "--test-reporter=tap", "src/**/*.test.ts", "checks/**/*.test.ts"],
    {
      cwd: root,
    },
  );
  const count = (name: string): number =>
    Number(new RegExp(`^# ${name} (\\d+)$`, "m").exec(done.output)?.[1] ?? "-1");
  const complete = count("tests") > 0 && count("skipped") === 0 && count("todo") === 0;
  return complete ? done : { ok: false, output: `${done.output}\nA test was skipped, or none ran.` };
}

const steps: [string, () => Result][] = [
  ["format and lint", () => npx("biome", "ci", ".")],
  ["types", () => npx("tsc", "--noEmit")],
  ["tests", tests],
  ["rules", () => run(process.execPath, ["checks/rules.ts", "."], { cwd: root })],
  [
    "known vulnerabilities",
    () =>
      run("npm", ["audit", "--omit=dev", "--omit=peer", "--audit-level=high"], { cwd: root, shell: true }),
  ],
];

let failed = 0;
for (const [name, step] of steps) {
  const started = Date.now();
  const { ok, output } = step();
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${((Date.now() - started) / 1000).toFixed(1)} s`);
  if (!ok) {
    failed += 1;
    console.log(output);
  }
}
process.exitCode = failed === 0 ? 0 : 1;
