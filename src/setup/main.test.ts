import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("the setup command names the step that failed and the program that is missing, and ends as a failure", (t) => {
  const home = mkdtempSync(join(tmpdir(), "declawter-main-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, PATH: home, Path: home, HOME: home, USERPROFILE: home };
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, "main.ts")], {
    env,
    encoding: "utf8",
  });
  assert.equal(stdout, "Check the tools … failed\n");
  assert.match(stderr, /openshell does not run on this computer\. The README says what setup needs/);
  assert.equal(status, 1);
  assert.deepEqual(readdirSync(home), []);
});
