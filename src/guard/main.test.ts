import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "../..");

test("the built guard starts from any folder", async (t) => {
  execFileSync(process.execPath, ["build.ts"], { cwd: root });
  const folder = mkdtempSync(join(tmpdir(), "declawter-built-"));
  cpSync(join(root, "dist"), folder, { recursive: true });
  const guard = spawn(process.execPath, [join(folder, "guard.js")], {
    env: { ...process.env, HOME: folder, USERPROFILE: folder, DECLAWTER_GUARD_PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(async () => {
    const ended = once(guard, "exit");
    if (guard.exitCode === null && guard.kill()) await ended;
    rmSync(folder, { recursive: true, force: true });
  });
  const said = await Promise.race([
    once(guard.stdout, "data").then(String),
    once(guard, "exit").then(() => "ended"),
  ]);
  assert.match(said, /listens on port \d+/);
});
