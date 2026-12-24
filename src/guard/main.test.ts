import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "../..");

const answersAt = async (host: string, port: number) => {
  const socket = connect({ host, port });
  try {
    await once(socket, "connect");
    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
};

test("the built guard starts from any folder and listens on one local address only", async (t) => {
  execFileSync(process.execPath, ["build.ts"], { cwd: root });
  const folder = mkdtempSync(join(tmpdir(), "declawter-built-"));
  cpSync(join(root, "dist"), folder, { recursive: true });
  const { DECLAWTER_GUARD_HOST: _, ...withoutHost } = process.env;
  const guard = spawn(process.execPath, [join(folder, "guard.js")], {
    env: { ...withoutHost, HOME: folder, USERPROFILE: folder, DECLAWTER_GUARD_PORT: "0" },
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
  const port = Number(/listens on port (\d+)/.exec(said)?.[1]);
  assert.equal(await answersAt("127.0.0.1", port), true, said);
  assert.equal(await answersAt("127.0.0.2", port), false);
});
