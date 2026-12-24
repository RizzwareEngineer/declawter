import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createBrokers } from "../features/brokers.ts";
import { createInbox } from "../features/inbox.ts";
import { readDetails } from "../guard/details.ts";
import { createGate } from "../openshell/gate.ts";
import { shell } from "../openshell/shell.ts";
import { image } from "../plugin/places.ts";
import { registerWith } from "../testing/register.ts";
import { startWorld } from "../testing/world.ts";
import { type AskAgent, createEngine } from "./engine.ts";
import { createJudge } from "./judge.ts";
import { planHash } from "./plan.ts";
import { openState } from "./state.ts";

const here = "host.openshell.internal";
const signedBy = (domain: string) => ({
  "Authentication-Results": `mx.google.com; dkim=pass header.i=@${domain}`,
});
const day = 86_400_000;
const mail = [
  {
    id: "aaaa000000000001",
    from: "Lampworks <deals@example.com>",
    subject: "Half price lamps",
    at: Date.now() - day,
    headers: {
      ...signedBy("example.com"),
      "List-Unsubscribe": `<http://${here}:8896/one-click?u=a%40example.com&t=1>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  },
  {
    id: "aaaa000000000002",
    from: "Lampworks <deals@example.com>",
    subject: "Your receipt 1182",
    at: Date.now() - 2 * day,
    headers: { "List-Unsubscribe": `<http://${here}:8896/one-click?u=a%40example.com&t=1>` },
  },
  {
    id: "aaaa000000000003",
    from: "Gardenbox <news@example.org>",
    subject: "Spring is here",
    at: Date.now() - day,
    headers: { ...signedBy("example.org"), "List-Unsubscribe": `<http://${here}:8896/choices>` },
  },
  { id: "aaaa000000000004", from: "Ana <ana@example.net>", subject: "Dinner?", at: Date.now() },
];

const mailServer = await startWorld(mail, 8897);
const site = await startWorld([], 8896);
mailServer.profile.emailAddress = "marisol.tenley@example.com";
site.files.register = registerWith(
  "1,Ledger One,https://one.example.com,privacy@one.example.com,9,3",
  "2,Springfield Records,https://two.example.com,springfield@two.example.com,9,2",
  "3,Ledger Three,https://three.example.com,privacy@three.example.com,9,1",
);
const folder = mkdtempSync(join(tmpdir(), "declawter-live-"));
const state = openState(join(folder, "state.sqlite"));
const places = { sites: [`${here}:8896`], mail: "host.docker.internal:8897" };
const problems: unknown[] = [];
const pictures: Buffer[] = [];
const details = () => readDetails(join(process.env.LIVE_HOME ?? homedir(), ".declawter", "details.json"));

const askAgent: AskAgent = async ({ sessionKey }) => {
  const use = (command: Parameters<typeof engine.useBrowser>[1]) => engine.useBrowser(sessionKey, command);
  const ref = (page: string, sign: RegExp) => /\[ref=(\w+)\]/.exec(sign.exec(page)?.[0] ?? "")?.[1] ?? "";
  const page = await use({ command: "goto", target: "{{start}}" });
  await use({ command: "fill", target: ref(page, /textbox.*/), text: "{{email}}" });
  await use({ command: "click", target: ref(page, /radio "Send me nothing".*/) });
  const end = await use({ command: "click", target: ref(page, /button.*/) });
  assert.match(end, /\{\{email\}\} gets no more email/);
  engine.takeReport(sessionKey, { outcome: "done", summary: "The page says you are unsubscribed" });
};
const engine = createEngine({
  state,
  gate: createGate(shell, places),
  run: shell,
  features: [createInbox(places), createBrokers(places)],
  judge: createJudge(async ({ message }) => {
    const senders = JSON.parse(message.split("Data:\n")[1] ?? "[]") as { sender: number; name: string }[];
    return JSON.stringify({
      senders: senders.map(({ sender, name }) => ({
        sender,
        kind: "marketing",
        keep: name === "Lampworks" ? [1] : [],
      })),
    });
  }),
  askAgent,
  details,
  image,
  closedPolicy: new URL("../../sandbox/closed.json", import.meta.url).pathname,
  keepProof: async (_job, picture) => {
    pictures.push(picture);
  },
  onProblem: (problem) => problems.push(problem),
  test: places,
});

after(async () => {
  await engine.stop();
  state.close();
  mailServer.close();
  site.close();
  rmSync(folder, { recursive: true, force: true });
});

test("marketing mail is found, unsubscribed and trashed, and nothing else is touched", async () => {
  const [feature] = [createInbox(places)];
  const plan = feature?.scan?.plan;
  assert.ok(plan);
  state.approveScan("inbox", plan, planHash(plan));
  engine.startScan("inbox");
  await engine.idle();
  const found = state.findings();
  assert.deepEqual(found.map(({ company }) => company).sort(), ["Gardenbox", "Lampworks"], explain());
  for (const { id, plan: shown } of found) state.approve(id, planHash(shown));
  engine.tick();
  await engine.idle();
  for (const job of state.jobs()) assert.equal(job.status, "done", explain());
  assert.deepEqual([...mailServer.trashed].sort(), ["aaaa000000000001", "aaaa000000000003"]);
  const posts = site.received.filter(({ method }) => method === "POST");
  assert.deepEqual(posts.map(({ url, body }) => `${url} ${body}`).sort(), [
    "/leave email=marisol.tenley%40example.com&what=none",
    "/one-click?u=a%40example.com&t=1 List-Unsubscribe=One-Click",
  ]);
  assert.equal(pictures.length, 1);
  assert.deepEqual(problems, []);
  assert.ok(state.jobs().flatMap(({ id }) => state.activity(id)).length > 5);
});

test("each broker in the register gets one email, except where the real guard finds a detail in the address", async () => {
  const plan = createBrokers(places).scan?.plan;
  assert.ok(plan);
  state.approveScan("broker", plan, planHash(plan));
  engine.startScan("broker");
  await engine.idle();
  const found = state.findings().find(({ company }) => company === "Data brokers, part 1");
  assert.ok(found, explain());
  state.approve(found.id, planHash(found.plan));
  engine.tick();
  await engine.idle();
  const job = state.jobs().find(({ findingId }) => findingId === found.id);
  assert.equal(job?.status, "needs-person", explain());
  assert.equal(job?.summary, "The request went to 2 data brokers. The guard stopped 1");
  assert.match(state.steps()[0]?.reason ?? "", /^Ask {{city}} Records yourself/);
  assert.match(state.steps()[0]?.link ?? "", /^mailto:springfield@two\.example\.com\?subject=/);
  assert.equal(state.asked().size, 3);
  const recipients = mailServer.sent.map((text) => /^To: (.*)\r$/m.exec(text)?.[1]);
  assert.deepEqual(recipients, ["privacy@one.example.com", "privacy@three.example.com"]);
  assert.match(mailServer.sent[0] ?? "", /Name: Marisol Tenley\r\nEmail: marisol\.tenley@example\.com/);
  assert.deepEqual(problems, []);
});

const explain = () => JSON.stringify({ jobs: state.jobs(), problems: problems.map(String) }, null, 1);
