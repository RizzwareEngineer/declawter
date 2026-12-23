import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { createGate } from "./gate.ts";
import { readLog } from "./logs.ts";
import { shell, succeed } from "./shell.ts";

const sandbox = `dc-live-${randomBytes(3).toString("hex")}`;
const image = process.env.DECLAWTER_IMAGE ?? "declawter-sandbox:cli";
const gate = createGate(shell);
const status = async (...args: string[]) => {
  const answer = await shell([
    "openshell",
    "sandbox",
    "exec",
    "-n",
    sandbox,
    "--no-login-shell",
    "--",
    "curl",
    "-s",
    "-m",
    "15",
    "-o",
    "/dev/null",
    "-w",
    "%{http_code}",
    ...args,
  ]);
  return answer.stdout.trim();
};
const unsubscribe = "https://www.example.com/unsubscribe/a%40b?token=a.b&to=x%40example.com";
const oneClick = "List-Unsubscribe=One-Click";

before(async () => {
  const policy = new URL("../../sandbox/closed.json", import.meta.url).pathname;
  await succeed(shell, [
    "openshell",
    "sandbox",
    "create",
    "--name",
    sandbox,
    "--from",
    image,
    "--policy",
    policy,
    "--detach",
    "--",
    "sleep",
    "infinity",
  ]);
});

after(() => shell(["openshell", "sandbox", "delete", sandbox]));

test("a real sandbox reaches the approved request only, and nothing after it closes", async () => {
  assert.equal(await status("-X", "POST", unsubscribe), "000");
  const proof = await gate.open(sandbox, {
    openings: [
      {
        type: "one-request",
        site: "www.example.com",
        path: "/unsubscribe/a%40b",
        query: "token=a.b&to=x%40example.com",
        body: oneClick,
      },
    ],
    details: [],
  });
  assert.equal(proof.prover, "within_boundary");
  assert.equal(await status("-d", oneClick, unsubscribe), "405");
  assert.equal(await status("-d", `${oneClick}&phone=1`, unsubscribe), "403");
  assert.equal(await status("-d", oneClick, `${unsubscribe}&more=1`), "403");
  assert.equal(await status("-X", "POST", unsubscribe), "403");
  assert.equal(await status(unsubscribe), "403");
  assert.equal(await status("-X", "POST", "https://www.example.com/other"), "403");
  assert.equal(await status("https://www.wikipedia.org/"), "000");
  await gate.close(sandbox);
  assert.equal(await status("-X", "POST", unsubscribe), "000");
  await new Promise((settle) => setTimeout(settle, 1000));
  const log = await readLog(shell, sandbox);
  const has = (verdict: string, target: string) =>
    log.some((entry) => entry.verdict === verdict && entry.target === target);
  assert.ok(has("allowed", "www.example.com/unsubscribe/a@b"));
  assert.ok(has("blocked", "www.example.com/other"));
  assert.ok(log.some((entry) => entry.reason === "It was not the exact request that you approved"));
  assert.ok(has("blocked", "www.wikipedia.org"));
});
