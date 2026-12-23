import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { after, test } from "node:test";
import { browserCommand } from "../core/browser.ts";
import { type AskAgent, createEngine } from "../core/engine.ts";
import type { Feature } from "../core/feature.ts";
import { planHash } from "../core/plan.ts";
import { openState } from "../core/state.ts";
import type { Plan } from "../core/types.ts";
import { readDetails } from "../guard/details.ts";
import { createGate } from "../openshell/gate.ts";
import { type Shell, shell } from "../openshell/shell.ts";
import { createLogins } from "./onepassword.ts";

const site = "host.openshell.internal:8898";
const username = "lamp-reader@example.net";
const password = "Kettle&Violet=77%Harbor";
const received: { url: string; body: string }[] = [];
const asked: string[] = [];
const signIn = `<!doctype html><title>Sign in</title><h1>Sign in</h1><form method="post" action="/account">
<label>User name <input name="user" type="email" required></label><label>Password <input name="pass" type="password" maxlength="40"></label>
<button>Sign in</button></form>`;
const account = `<!doctype html><title>Account</title><h1>Your plan</h1><form method="post" action="/cancel">
<button>Cancel my plan</button></form>`;

const server = createServer(async (request, response) => {
  const { method = "", url = "" } = request;
  const body = await text(request);
  if (method === "GET") asked.push(url);
  if (method === "POST") received.push({ url, body });
  const sent = new URLSearchParams(body);
  const page = (content: string) => response.writeHead(200, { "content-type": "text/html" }).end(content);
  if (method === "GET" && url === "/sign-in") return page(signIn);
  if (url === "/account")
    return page(
      sent.get("user") === username && sent.get("pass") === password
        ? account.replace("Your plan", `Plan of ${username}`)
        : "<h1>Wrong</h1>",
    );
  if (method === "POST" && url === "/cancel") return page("<h1>Your plan is cancelled</h1>");
  response.writeHead(404).end();
});
await new Promise<void>((settle) => server.listen(8898, "127.0.0.1", settle));

const folder = mkdtempSync(join(tmpdir(), "declawter-login-"));
const tokenFile = join(folder, "token");
writeFileSync(tokenFile, "ops_dummy", { mode: 0o600 });
const state = openState(join(folder, "state.sqlite"));
const places = { sites: [site] };
const item = { id: "abc123", urls: [{ href: `http://${site}/sign-in` }] };
const fields = [
  { purpose: "USERNAME", value: username },
  { purpose: "PASSWORD", value: password },
];
const commands: string[] = [];
const run: Shell = async (argv, options) => {
  commands.push(argv.join(" "));
  if (!argv.includes("op")) return shell(argv, options);
  const answer = argv.includes("list") ? [item] : { ...item, fields };
  return { code: 0, stdout: JSON.stringify(answer), stderr: "" };
};
const logins = createLogins({ run, tokenFile, vault: "Test", test: places });
const problems: unknown[] = [];
const pages: string[] = [];

const askAgent: AskAgent = async ({ sessionKey, message }) => {
  pages.push(message);
  const use = async (command: Parameters<typeof engine.useBrowser>[1]) => {
    const page = await engine.useBrowser(sessionKey, command);
    pages.push(page);
    return page;
  };
  const ref = (page: string, sign: RegExp) => /\[ref=(\w+)\]/.exec(sign.exec(page)?.[0] ?? "")?.[1] ?? "";
  await askForPlaceholder(sessionKey);
  const first = await use({ command: "goto", target: "{{start}}" });
  await use({ command: "fill", target: ref(first, /textbox "User name".*/), text: "{{username}}" });
  await use({ command: "fill", target: ref(first, /textbox "Password".*/), text: "{{password}}" });
  const inside = await use({ command: "click", target: ref(first, /button "Sign in".*/) });
  assert.match(inside, /Plan of \{\{username\}\}/);
  const end = await use({ command: "click", target: ref(inside, /button "Cancel my plan".*/) });
  assert.match(end, /Your plan is cancelled/);
  engine.takeReport(sessionKey, { outcome: "done", summary: "The page says your plan is cancelled" });
};
const askForPlaceholder = async (sessionKey: string) => {
  const sandbox = `dcjob-${sessionKey.split("job-")[1]?.replaceAll("-", "").slice(0, 12)}`;
  const inSandbox = async (...argv: string[]) => {
    const env = ["--env", "HOME=/sandbox", "--env", "PLAYWRIGHT_BROWSERS_PATH=/opt/browsers"];
    const command = [
      "openshell",
      "sandbox",
      "exec",
      "-n",
      sandbox,
      "--no-login-shell",
      ...env,
      "--",
      ...argv,
    ];
    return (await shell(command)).stdout.trim();
  };
  const held = await inSandbox("printenv", "DECLAWTER_PASSWORD");
  assert.match(held, /^openshell:resolve:env:/);
  const spellings = [held, encodeURIComponent(held), held.replace("o", "%6f"), held.replace("o", "%256f")];
  for (const place of ["find?q=", "find/"])
    for (const word of spellings)
      await inSandbox(...browserCommand(["goto", `http://${site}/${place}${word}`]));
};
const cancel: Feature = {
  kind: "subscription",
  title: "Subscriptions",
  remove: (work) => work.browse({ goal: "Cancel the plan", start: `http://${site}/sign-in` }),
};
const engine = createEngine({
  state,
  gate: createGate(run, places),
  run,
  features: [cancel],
  judge: async () => assert.fail("nothing to judge"),
  askAgent,
  details: () => readDetails(join(process.env.LIVE_HOME ?? homedir(), ".declawter", "details.json")),
  image: process.env.DECLAWTER_IMAGE ?? "declawter-sandbox:1",
  closedPolicy: new URL("../../sandbox/closed.json", import.meta.url).pathname,
  keepProof: async () => undefined,
  logins,
  onProblem: (problem) => problems.push(problem),
  test: places,
});

after(async () => {
  await engine.stop();
  state.close();
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

test("a job signs in with a saved login, and neither the agent nor the record gets it", async () => {
  const [login] = await logins.list();
  assert.ok(login);
  const plan: Plan = {
    title: "Cancel the lamp plan",
    steps: ["Sign in and cancel"],
    openings: [{ type: "use-site", site }],
    details: [],
    login,
  };
  state.record("subscription", [
    { key: "lamp", company: "Lampworks", title: "Lamp plan", facts: {}, plan, seenAt: 1 },
  ]);
  const [finding] = state.findings();
  assert.ok(finding);
  const { id } = state.approve(finding.id, planHash(plan));
  engine.tick();
  await engine.idle();
  const explain = JSON.stringify({ jobs: state.jobs(), problems: problems.map(String), pages }, null, 1);
  assert.equal(state.job(id).status, "done", explain);
  assert.deepEqual(
    received.map(({ url }) => url),
    ["/account", "/cancel"],
  );
  const kept = JSON.stringify([pages, state.jobs(), state.activity(id), problems.map(String)]);
  for (const secret of [password, encodeURIComponent(password)]) {
    assert.ok(![kept, ...commands].some((text) => text.includes(secret)));
  }
  assert.ok(!kept.includes(username));
  assert.ok(asked.some((url) => url.startsWith("/find")));
  assert.ok(!asked.some((url) => decodeURIComponent(url).includes(password)));
  const left = JSON.parse((await shell(["openshell", "provider", "list", "-o", "json"])).stdout);
  assert.ok(!left.providers.some(({ name }: { name: string }) => name === login.name));
});
