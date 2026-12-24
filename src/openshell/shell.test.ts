import assert from "node:assert/strict";
import { test } from "node:test";
import { inTries, ProgramFailure, shell, succeed } from "./shell.ts";

test("a value in env reaches that one child process and nothing else", async () => {
  const name = "DECLAWTER_TEST_VALUE";
  const print = [
    process.execPath,
    "-e",
    `process.stdout.write(JSON.stringify([process.env.${name} ?? null, process.env.PATH, process.argv.length]))`,
  ];
  const withValue = await shell(print, { env: { [name]: "planted" } });
  assert.deepEqual(JSON.parse(withValue.stdout), ["planted", process.env.PATH, 1]);
  assert.equal(process.env[name], undefined);
  const without = await shell(print);
  assert.deepEqual(JSON.parse(without.stdout), [null, process.env.PATH, 1]);
});

test("a program that hangs is ended, and does not count as done", async () => {
  const started = Date.now();
  const answer = await shell([process.execPath, "-e", "setTimeout(() => {}, 8000)"], { timeoutMs: 300 });
  assert.equal(answer.code, 124);
  assert.ok(Date.now() - started < 6000);
});

test("a program that leaves a child behind is not waited for, and keeps its answer", async () => {
  const child = `require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"],
    { stdio: "inherit" }).unref();`;
  const started = Date.now();
  const [ends, hangs] = await Promise.all([
    shell([process.execPath, "-e", `${child} process.stdout.write("started")`]),
    shell([process.execPath, "-e", `${child} setTimeout(() => {}, 15000)`], { timeoutMs: 1500 }),
  ]);
  assert.deepEqual([ends.code, ends.stdout, hangs.code], [0, "started", 124]);
  assert.ok(Date.now() - started < 10_000);
});

test("a program that writes without end is ended before it fills the memory", async () => {
  const flood = `const part = "a".repeat(2 ** 20);
    let left = 40;
    const write = () => left-- > 0 && process.stdout.write(part, write);
    write();`;
  const answer = await shell([process.execPath, "-e", flood]);
  assert.equal(answer.code, 124);
  assert.ok(answer.stdout.length <= 32 * 2 ** 20);
});

test("a program gets its input", async () => {
  const answer = await shell([process.execPath, "-e", "process.stdin.pipe(process.stdout)"], {
    input: "hello",
  });
  assert.deepEqual([answer.code, answer.stdout], [0, "hello"]);
});

test("a program that ends without reading its input does no harm", async () => {
  const answer = await shell([process.execPath, "-e", "process.stdin.destroy()"], {
    input: "a".repeat(2 ** 24),
  });
  assert.equal(answer.code, 0);
});

test("a failure names the program and its answer, and not the arguments that can hold a detail", async () => {
  const run = async () => ({ code: 1, stdout: "", stderr: `start ${"y".repeat(700)} end\n` });
  const argv = ["openshell", "sandbox", "exec", "-n", "job", "--", "fill", "marisol@example.com"];
  await assert.rejects(succeed(run, argv), (problem: ProgramFailure) => {
    assert.ok(problem instanceof ProgramFailure);
    assert.match(problem.message, /^openshell sandbox exec failed: y{596} end$/);
    assert.match(problem.output, /^openshell sandbox exec failed: start y{700} end$/);
    return true;
  });
});

test("work that fails is tried twice more and then told", async () => {
  for (const [failures, tries] of [
    [0, 1],
    [2, 3],
    [3, 3],
  ] as const) {
    let count = 0;
    const work = inTries(async () => {
      count += 1;
      if (count <= failures) throw new Error(`failure ${count}`);
      return "done";
    });
    if (failures === 3) await assert.rejects(work, /failure 3/);
    else assert.equal(await work, "done");
    assert.equal(count, tries);
  }
});
