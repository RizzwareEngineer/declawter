import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, mock, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import { planHash } from "../core/plan.ts";
import { openState } from "../core/state.ts";
import type { Plan } from "../core/types.ts";
import { readDetails } from "../guard/details.ts";
import type { Overview } from "./contract.ts";
import { createPlugin } from "./plugin.ts";

const folder = mkdtempSync(join(tmpdir(), "declawter-plugin-"));
process.env.PATH = join(folder, "no-programs");
const detailsFile = join(folder, "details.json");
const errors: string[] = [];
const told: string[] = [];

const letter = "Jane Sample\n12 Elm Street\nLamps & Shades Co.\nBig spring sale at www.lamps.example.com";
const judged = {
  senders: 1,
  company: "Lamps & Shades Co.",
  web: "www.lamps.example.com",
  email: "",
  address: "",
  number: "",
  kind: "advertising",
  recipient: { name: "Jane Sample", address: "12 Elm Street" },
};

type Answer = { ok: boolean; result?: unknown; error?: string };
type Action = { id: string; handler: (context: { payload: unknown }) => Promise<Answer> };
type Service = { start: (context: unknown) => unknown; stop?: () => unknown };
type Tool = { name: string; execute: (id: string, input: unknown) => Promise<unknown> };
type MakeTool = (context: { sessionKey?: string }) => Tool | null;

const actions = new Map<string, Action["handler"]>();
const services: Service[] = [];
const tools = new Map<string, MakeTool>();
const api = {
  id: "declawter",
  logger: { error: (text: string) => errors.push(text), warn: () => {} },
  lifecycle: { runInBackgroundContext: <T>(work: () => T) => work() },
  runtime: {
    agent: { runEmbeddedAgent: async () => ({ payloads: [{ text: letter }], meta: {} }) },
    subagent: { complete: async () => ({ text: JSON.stringify(judged) }) },
  },
  registerService: (service: Service) => services.push(service),
  registerTool: (make: MakeTool, { name }: { name: string }) => tools.set(name, make),
  session: {
    controls: { registerSessionAction: ({ id, handler }: Action) => actions.set(id, handler) },
  },
} as unknown as OpenClawPluginApi;
createPlugin({
  detailsFile,
  tokenFile: join(folder, "none"),
  image: "none",
  closedPolicy: "none",
}).register(api);
const timer = mock.method(globalThis, "setInterval");
const gatewayEvents = { emit: (name: string) => told.push(name) };
for (const service of services) await service.start({ stateDir: folder, gatewayEvents });
const state = openState(join(folder, "declawter", "state.sqlite"));

after(async () => {
  for (const service of services.toReversed()) await service.stop?.();
  state.close();
  rmSync(folder, { recursive: true, force: true });
});

test("each hour a clean-up that failed is tried again", async () => {
  const [everyHour, wait] =
    timer.mock.calls.find(({ arguments: [, ms] }) => ms === 3_600_000)?.arguments ?? [];
  assert.equal(wait, 3_600_000);
  const known = errors.length;
  assert.ok(known > 0);
  everyHour?.();
  for (let tries = 0; tries < 100 && errors.length === known; tries++) await sleep(20);
  assert.equal(errors[known], errors[0]);
});

const ask = async (operation: string, payload: unknown = {}) => {
  const action = actions.get(operation);
  assert.ok(action, operation);
  return action({ payload });
};

const plan: Plan = {
  title: "Leave the shop",
  steps: [],
  openings: [{ type: "use-site", site: "www.example.com" }],
  details: [],
  confirm: "I bought a lamp",
};
const addFinding = (key: string) => {
  const known = new Set(state.findings().map(({ id }) => id));
  state.record("settlement", [{ key, company: "Shop", title: "", facts: {}, plan, seenAt: 1 }]);
  const added = state.findings().find(({ id }) => !known.has(id));
  assert.ok(added);
  return added.id;
};

test("only the browser and the report are tools of an agent, and only inside a job", async () => {
  assert.deepEqual([...tools.keys()].sort(), ["declawter_browser", "declawter_report"]);
  for (const make of tools.values()) {
    for (const context of [{}, { sessionKey: "agent:main:main" }, { sessionKey: "agent:declawter:main" }])
      assert.equal(make(context), null);
    assert.ok(make({ sessionKey: "agent:declawter:job-1" }));
  }
  const browser = tools.get("declawter_browser")?.({ sessionKey: "agent:declawter:job-1" });
  await assert.rejects(async () => browser?.execute("1", { command: "snapshot" }), /No job is running/);
});

test("the page can't use the browser or report for an agent", async () => {
  for (const [operation, payload] of [
    ["browser", { command: "snapshot" }],
    ["report", { outcome: "done", summary: "x" }],
  ] as const) {
    assert.match((await ask(operation, payload)).error ?? "", /Only the agent of a job/, operation);
  }
});

test("an approval counts only with the hash of the plan and the tick that it asks for", async () => {
  const id = addFinding("lamp");
  const hash = planHash(plan);
  const approve = async (item: object) => {
    const { result } = await ask("approve", { items: [{ id, hash, confirmed: true, ...item }] });
    return (result as { refused: { id: string; reason: string }[] }).refused;
  };
  assert.match((await approve({ hash: "0".repeat(64) }))[0]?.reason ?? "", /The plan changed/);
  assert.match((await approve({ confirmed: false }))[0]?.reason ?? "", /Confirm this first/);
  assert.deepEqual(state.jobs(), []);
  assert.deepEqual(await approve({}), []);
  assert.equal(state.jobs()[0]?.findingId, id);
});

test("a search counts only with the hash of its plan and the tick that it asks for", async (t) => {
  const { searches } = (await ask("overview")).result as Overview;
  const hash = searches.find(({ kind }) => kind === "inbox")?.plan.hash;
  assert.ok(hash);
  const approve = (more: object) => ask("approve-search", { kind: "inbox", hash, confirmed: true, ...more });
  assert.match((await approve({ hash: "0".repeat(64) })).error ?? "", /The plan changed/);
  await t.test("with a sentence to confirm", async () => {
    Object.defineProperty(Object.prototype, "confirm", { value: "It is mine", configurable: true });
    try {
      assert.match((await approve({ confirmed: false })).error ?? "", /Confirm this first: It is mine/);
    } finally {
      Reflect.deleteProperty(Object.prototype, "confirm");
    }
  });
  assert.equal(state.lastScan("inbox"), undefined);
  assert.equal((await approve({})).ok, true);
  const first = state.lastScan("inbox");
  assert.ok(first);
  await t.test("and it starts again when the person asks for it", async () => {
    for (let tries = 0; tries < 200 && state.job(first.id).endedAt === null; tries++) await sleep(20);
    assert.equal((await ask("search", { kind: "inbox" })).ok, true);
    assert.notEqual(state.lastScan("inbox")?.id, first.id);
  });
});

test("saving the details repairs a file that can't be read, and the page opens meanwhile", async () => {
  const save = (details: object) => ask("save-details", { details });
  const known = async () => ((await ask("overview")).result as Overview | undefined)?.knownDetails;
  for (const broken of ["", '{"email": ["marisol@exam', "[]", '{"shoe size": ["9"]}']) {
    writeFileSync(detailsFile, broken, { mode: 0o600 });
    errors.length = 0;
    assert.deepEqual(await known(), [], broken);
    assert.match(errors.join(), /details file/);
    assert.equal((await save({ city: ["Millbrook"] })).ok, true, broken);
    assert.deepEqual(readDetails(detailsFile), { city: ["Millbrook"] });
    assert.deepEqual(await known(), ["city"]);
  }
  chmodSync(detailsFile, 0o644);
  assert.equal((await save({ email: ["marisol@example.com"] })).ok, true);
  assert.deepEqual(readDetails(detailsFile), { city: ["Millbrook"], email: ["marisol@example.com"] });
});

test("the page can set a finding aside, put it back and finish the person's own step", async () => {
  const id = addFinding("mirror");
  const status = () => state.findings().find((finding) => finding.id === id)?.status;
  assert.equal((await ask("dismiss", { id })).ok, true);
  assert.equal(status(), "dismissed");
  assert.equal((await ask("restore", { id })).ok, true);
  assert.equal(status(), "open");
  const job = state.approve(id, planHash(plan), true);
  while (state.job(job.id).status === "waiting") assert.ok(state.claim(100));
  state.finish(job.id, { status: "needs-person", summary: "", steps: [{ reason: "Call them" }] });
  const step = state.steps().find(({ jobId }) => jobId === job.id);
  assert.equal((await ask("finish-step", { id: step?.id })).ok, true);
  assert.equal(state.job(job.id).status, "done");
});

const photo = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).toString("base64");

test("a photo of a letter puts its sender on the list, and half a photo does not", async () => {
  const read = (parts: string[]) => ask("read-letter", { type: "image/jpeg", parts });
  assert.match((await read([photo.slice(0, 8)])).error ?? "", /did not arrive whole/);
  const { result } = await read([photo.slice(0, 4), photo.slice(4)]);
  const found = state.findings().find(({ id }) => id === (result as { id: string }).id);
  assert.deepEqual(
    [found?.kind, found?.company, found?.plan.openings],
    ["postal", "Lamps & Shades Co.", [{ type: "use-site", site: "www.lamps.example.com" }]],
  );
});

test("the page hears of each change that the person makes, also of a job that has to wait", async () => {
  const isOver = () => state.jobs().every(({ status }) => status !== "running" && status !== "waiting");
  for (let tries = 0; tries < 200 && !isOver(); tries++) await sleep(20);
  await sleep(20);
  const approveNew = (key: string) => state.approve(addFinding(key), planHash(plan), true).id;
  const busy = ["one", "two", "three", "four"].map(approveNew);
  while (state.claim(busy.length));
  const id = addFinding("waits");
  const tells = async (operation: string, payload: object) => {
    const before = told.length;
    assert.equal((await ask(operation, payload)).ok, true, operation);
    assert.deepEqual(told.slice(before), ["changed"], operation);
  };
  await tells("dismiss", { id });
  await tells("restore", { id });
  await tells("approve", { items: [{ id, hash: planHash(plan), confirmed: true }] });
  assert.equal(state.jobs().find(({ findingId }) => findingId === id)?.status, "waiting");
  const { searches } = (await ask("overview")).result as Overview;
  const hash = searches.find(({ kind }) => kind === "subscription")?.plan.hash;
  await tells("approve-search", { kind: "subscription", hash, confirmed: true });
  await tells("search", { kind: "inbox" });
  assert.deepEqual(
    (["subscription", "inbox"] as const).map((kind) => state.lastScan(kind)?.status),
    ["waiting", "waiting"],
  );
  for (const jobId of busy)
    state.finish(jobId, { status: "needs-person", summary: "", steps: [{ reason: "Call them" }] });
  const step = state.steps().find(({ jobId }) => busy.includes(jobId));
  await tells("finish-step", { id: step?.id });
  await tells("save-details", { details: { city: ["Millbrook"] } });
  await tells("read-letter", { type: "image/jpeg", parts: [photo] });
});
