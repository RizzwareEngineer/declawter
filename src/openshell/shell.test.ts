import assert from "node:assert/strict";
import { test } from "node:test";
import { shell } from "./shell.ts";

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
