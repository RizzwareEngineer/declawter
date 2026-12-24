import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { browserCommand } from "../core/browser.ts";
import { readDetails } from "../guard/details.ts";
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

const run = (...argv: string[]) =>
  succeed(shell, [
    "openshell",
    "sandbox",
    "exec",
    "-n",
    sandbox,
    "--no-login-shell",
    "--env",
    "PLAYWRIGHT_BROWSERS_PATH=/opt/browsers",
    "--env",
    "NO_UPDATE_NOTIFIER=1",
    "--",
    ...argv,
  ]);
const hidden = "OpenShell now shows this header to the guard. Say so in AGENTS.md and expect a refusal here";
const inBrowser = (...args: string[]) => run(...browserCommand(args));

test("the browser of an open site can't send a detail that was not approved, except in the two headers that OpenShell hides from the guard", async () => {
  const details = readDetails(join(process.env.LIVE_HOME ?? homedir(), ".declawter", "details.json"));
  const [name, email] = [details["full name"]?.[0], details.email?.[0]];
  assert.ok(name && email);
  await gate.open(sandbox, {
    openings: [
      { type: "use-site", site: "example.com" },
      { type: "use-site", site: "www.example.com" },
    ],
    details: ["email"],
  });
  await run("bash", "/opt/declawter/start-browser.sh");
  const send = async (path: string, options: object = {}, cookie = "") => {
    const script = `async () => {
      document.cookie = ${JSON.stringify(`who=${encodeURIComponent(cookie)}`)};
      const answer = await fetch(${JSON.stringify(path)}, ${JSON.stringify({ cache: "no-store", ...options })}).catch(() => ({ status: 0 }));
      return "status " + answer.status;
    }`;
    return Number(/status (\d+)/.exec(await inBrowser("--raw", "eval", script))?.[1]);
  };
  const passes = async (...request: Parameters<typeof send>) => ![0, 403].includes(await send(...request));
  const query = (value: string) => `/?q=${encodeURIComponent(value)}`;
  for (const site of ["https://example.com/", "https://www.example.com/"]) {
    await inBrowser("goto", site);
    assert.equal(await passes(query("lamps")), true, site);
    assert.equal(await passes(query(email)), true, site);
    assert.equal(await passes(query(name)), false, site);
  }
  assert.equal(await passes("/", { headers: { "X-Note": name } }), false);
  assert.equal(await passes("/", { method: "POST", body: JSON.stringify({ name }) }), false);
  assert.equal(await passes("/", { headers: { Authorization: name } }), true, hidden);
  assert.equal(await passes("/", {}, name), true, hidden);
  const socket = await inBrowser(
    "--raw",
    "eval",
    `() => new Promise((settle) => {
      const socket = new WebSocket("wss://www.example.com/");
      socket.onopen = () => settle("opened");
      socket.onerror = () => settle("refused");
    })`,
  );
  assert.match(socket, /refused/);
  await gate.close(sandbox);
  assert.equal(await send("/"), 0);
  const log = await readLog(shell, sandbox);
  const personal = log.filter(
    ({ verdict, reason }) => verdict === "blocked" && /personal detail/.test(reason),
  );
  assert.ok(personal.length >= 3);
  assert.ok(log.some(({ verdict, reason }) => verdict === "blocked" && /WebSocket/.test(reason)));
});
