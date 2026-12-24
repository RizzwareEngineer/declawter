import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { Window } from "happy-dom";
import type { ControlUiView } from "openclaw/plugin-sdk/control-ui";
import { Check } from "typebox/value";
import type { Kind } from "../../core/types.ts";
import {
  contract,
  type FindingView,
  type JobView,
  type Overview,
  type PlanView,
  type SearchView,
  type StepView,
} from "../contract.ts";
import { mountPage } from "./page.ts";

type Sent = { action: string; payload: Record<string, unknown> };
type World = { overview: Overview; findings: FindingView[]; steps: StepView[]; jobs: JobView[] };
type Answer = (payload: never) => unknown;

const day = 24 * 60 * 60_000;
const planOf = (title: string, more: Partial<PlanView> = {}): PlanView => ({
  hash: Buffer.from(title).toString("hex").padEnd(64, "0").slice(0, 64),
  title,
  steps: [`${title}, step one`],
  opens: [{ type: "use-site", site: "shop.example.com" }],
  details: ["email"],
  ...more,
});
const finding = (id: string, more: Partial<FindingView> = {}): FindingView => ({
  id,
  kind: "inbox",
  company: `Company ${id}`,
  title: `Title of ${id}`,
  facts: {},
  plan: planOf(`Plan ${id}`),
  seenAt: 0,
  status: "open",
  cameBack: false,
  ...more,
});
const job = (id: string, status: JobView["status"], more: Partial<JobView> = {}): JobView => ({
  id,
  kind: "inbox",
  title: `Job ${id}`,
  status,
  summary: "",
  createdAt: Date.now(),
  ...(status === "waiting" || status === "running" ? {} : { endedAt: Date.now() }),
  proven: true,
  closed: true,
  hasPicture: false,
  allowed: 0,
  blocked: 0,
  ...more,
});
const search = (kind: Kind, more: Partial<SearchView> = {}): SearchView => ({
  kind,
  title: `Search ${kind}`,
  plan: planOf(`Search for ${kind}`, { opens: [{ type: "gmail-read" }], details: [] }),
  approved: true,
  ...more,
});

let window: Window;
let stop = new AbortController();
beforeEach(() => {
  window = new Window({ url: "https://openclaw.example.com/" });
  stop = new AbortController();
  Object.assign(globalThis, {
    document: window.document,
    HTMLElement: window.HTMLElement,
    ShadowRoot: window.ShadowRoot,
    FormData: window.FormData,
    CSS: window.CSS,
    matchMedia: () => ({ matches: true }),
  });
});
afterEach(async () => {
  stop.abort();
  await window.happyDOM.close();
});

const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await new Promise(setImmediate);
};

const open = async (start: Partial<World> = {}, answers: Record<string, Answer> = {}) => {
  const world: World = {
    overview: { knownDetails: ["email"], searches: [search("inbox")] },
    findings: [],
    steps: [],
    jobs: [],
    ...start,
  };
  const sent: Sent[] = [];
  const toasts: { message: string; severity?: string | undefined }[] = [];
  const events = new Set<(payload: unknown) => void>();
  const listeners = new Set<() => void>();
  const all = (items: unknown[]) => ({ items, version: "1" });
  const usual: Record<string, Answer> = {
    overview: () => world.overview,
    findings: () => all(world.findings),
    steps: () => all(world.steps),
    jobs: () => all(world.jobs),
    approve: () => ({ refused: [] }),
  };
  const request = async (
    _method: string,
    { actionId, payload }: { actionId: keyof typeof contract.operations; payload: Sent["payload"] },
  ) => {
    const { kind, input, output } = contract.operations[actionId];
    assert.ok(Check(input, payload), `${actionId} does not take ${JSON.stringify(payload).slice(0, 300)}`);
    if (kind === "action") sent.push({ action: actionId, payload });
    try {
      const result = structuredClone(
        (await (answers[actionId] ?? usual[actionId])?.(payload as never)) ?? {},
      );
      assert.ok(Check(output, result), `${actionId} does not answer like that`);
      return { ok: true, result };
    } catch (problem) {
      if (problem instanceof TypeError) throw problem;
      return { ok: false, error: (problem as Error).message };
    }
  };
  const dialogs: HTMLElement[] = [];
  const container = document.createElement("div");
  document.body.append(container);
  const host = {
    pluginId: contract.pluginId,
    signal: stop.signal,
    connection: { connected: true },
    request,
    onEvent: (_name: string, tell: (payload: unknown) => void) => {
      events.add(tell);
      return () => events.delete(tell);
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    components: {
      mountDialog: (_place: HTMLElement, { content }: { content: HTMLElement }) => {
        document.body.append(content);
        dialogs.push(content);
        return {
          update: () => {},
          dispose: () => {
            content.remove();
            dialogs.splice(dialogs.indexOf(content), 1);
          },
        };
      },
    },
    ui: { showToast: (toast: (typeof toasts)[number]) => toasts.push(toast) },
  };
  const context = { host, signal: stop.signal, presented: true, props: {} };
  const given = context as unknown as Parameters<ControlUiView>[1];
  const mounted = mountPage(container, given);
  await settle();
  const within = (place: HTMLElement) => ({
    text: () => (place.lastElementChild?.textContent ?? "").replace(/\s+/g, " "),
    find: <Element extends HTMLElement>(selector: string) => {
      const element = place.querySelector<Element>(selector);
      assert.ok(element, `there is no ${selector}`);
      return element;
    },
    button: (label: string) => {
      const found = [...place.querySelectorAll("button")].find(
        (button) => (button.getAttribute("aria-label") ?? button.textContent) === label,
      );
      assert.ok(found, `there is no button "${label}"`);
      return found;
    },
  });
  const page = within(container);
  const row = (id: string) => page.find(`#declawter-item-${id}`);
  return {
    world,
    sent,
    toasts,
    page,
    row,
    has: (selector: string) => container.querySelector(selector) !== null,
    words: () => container.children[1]?.textContent ?? "",
    dialog: () => {
      assert.equal(dialogs.length, 1);
      return within(dialogs[0] as HTMLElement);
    },
    dialogs,
    choose: async (id: string) => {
      page.find<HTMLInputElement>(`#declawter-row-${id}`).click();
      await settle();
    },
    connect: async (connected: boolean) => {
      host.connection.connected = connected;
      for (const listener of listeners) listener();
      await settle();
    },
    present: async () => {
      mounted?.update?.(given);
      await settle();
    },
    change: async () => {
      for (const tell of events) tell({});
      await settle();
    },
  };
};
const press = async (button: HTMLElement) => {
  button.click();
  await settle();
};
const submit = async (form: HTMLElement) => {
  form.dispatchEvent(new window.Event("submit", { cancelable: true }) as unknown as Event);
  await settle();
};
const claim = (id: string) =>
  finding(id, { kind: "settlement", plan: planOf(`Claim ${id}`, { confirm: `I bought ${id}` }) });

test("the dialog shows each step, place, start, detail and statement of what was chosen", async () => {
  const start = "https://shop.example.com/leave?u=1";
  const { choose, page, dialog } = await open({
    findings: [
      finding("a", { plan: planOf("Plan a", { start }) }),
      finding("b"),
      finding("c", { kind: "settlement", plan: planOf("Claim c", { confirm: "I bought c" }) }),
    ],
  });
  await choose("a");
  await choose("c");
  await press(page.button("Do these 2"));
  const text = dialog().text();
  for (const part of [
    "Plan a, step one",
    "Claim c, step one",
    "Opensshop.example.com, to read it and fill in forms",
    `Starts at${start}`,
    "SendsYour email, only to shop.example.com",
    "LoginNo saved login",
    "This is true: I bought c",
  ])
    assert.ok(text.includes(part), `${part} is missing in ${text}`);
  assert.doesNotMatch(text, /Plan b/);
});

const mailing = {
  type: "gmail-send" as const,
  letter: "Subject: Delete my data\n\nHello",
  to: ["Ledger One (one@example.com)", "Ledger Two (two@example.com)"],
};

test("the dialog shows the email and every address that a yes sends it to", async () => {
  const mailPlan = { ...finding("a").plan, opens: [mailing] };
  const { choose, page, dialog } = await open({ findings: [finding("a", { plan: mailPlan })] });
  await choose("a");
  await press(page.button("Get rid of this one"));
  const text = dialog().text();
  for (const part of ["Subject: Delete my data", ...mailing.to]) assert.ok(text.includes(part), part);
});

test("the dialog shows the whole address of a one-click request and what it can hold", async () => {
  const address = "https://mail.example.com/out?email=me%40example.com";
  const opens: PlanView["opens"] = [
    { type: "one-request", site: "mail.example.com", address },
    { type: "gmail-trash", messages: 2 },
  ];
  const { choose, page, dialog } = await open({
    findings: [finding("a", { plan: planOf("Plan a", { opens, details: [] }) })],
  });
  await choose("a");
  await press(page.button("Get rid of this one"));
  const text = dialog().text();
  assert.ok(text.includes(address));
  assert.ok(text.includes("SendsThe sender's own link, which can hold your email address"));
  assert.doesNotMatch(text, /none of your details/i);
});

test("the yes sends the hash of each chosen plan, and a claim only with its tick", async () => {
  const [a, b, c, d] = [finding("a"), finding("b"), claim("c"), claim("d")];
  const { choose, page, dialog, sent, dialogs } = await open({ findings: [a, b, c, d] });
  for (const id of ["a", "c", "d"]) await choose(id);
  await press(page.button("Do these 3"));
  assert.match(dialog().text(), /2 stay on the list until you tick their boxes/);
  dialog().find<HTMLInputElement>(".declawter-confirm input").click();
  await settle();
  await press(dialog().button("Yes, do 2"));
  assert.deepEqual(sent, [
    {
      action: "approve",
      payload: {
        items: [
          { id: "c", hash: c.plan.hash, confirmed: true },
          { id: "a", hash: a.plan.hash, confirmed: false },
        ],
      },
    },
  ]);
  assert.equal(dialogs.length, 0);
});

test("the yes does nothing while no statement is ticked", async () => {
  const { choose, page, dialog, sent } = await open({ findings: [claim("c")] });
  await choose("c");
  await press(page.button("File this claim"));
  const yes = dialog().button("Yes, file it");
  assert.equal(yes.disabled, true);
  await press(yes);
  assert.deepEqual(sent, []);
});

test("a plan that opens nothing is not called a claim or a removal", async () => {
  const plan = planOf("Claim it yourself", { opens: [], details: [] });
  const { choose, page, dialog } = await open({ findings: [finding("a", { kind: "settlement", plan })] });
  await choose("a");
  await press(page.button("Show me what to do"));
  assert.doesNotMatch(dialog().text(), /file (a|this|it)|get rid/i);
  assert.equal(dialog().button("Yes, show me what to do").disabled, false);
});

const crowd = (size: number) => Array.from({ length: size }, (_, index) => finding(`s${index}`));

test("refusals show their number, open their section and leave the reason in the row", async () => {
  const findings = crowd(298);
  const refused = ["s290", "s297"];
  const { page, dialog, toasts, has, row, sent, words } = await open(
    { findings },
    {
      approve: ({ items }: { items: { id: string }[] }) => ({
        refused: items
          .filter(({ id }) => refused.includes(id))
          .map(({ id }) => ({ id, reason: "The plan changed. Look at it again before you approve" })),
      }),
    },
  );
  assert.ok(words().includes("Show 286 more"));
  page.find<HTMLInputElement>(".declawter-all input").click();
  await settle();
  await press(page.button("Get rid of these 298"));
  assert.equal(has("#declawter-item-s290"), false);
  await press(dialog().button("Yes, get rid of 298"));
  assert.deepEqual(
    sent.map(({ payload }) => (payload.items as unknown[]).length),
    [200, 98],
  );
  assert.deepEqual(
    toasts.map(({ message }) => message),
    ["2 things not started. The reason is in the row."],
  );
  for (const id of refused) assert.match(row(id).textContent ?? "", /Not started\. The plan changed/);
});

test("a refusal goes away once the finding has a newer job, so its real reason shows", async () => {
  const { choose, page, dialog, row, world, change, toasts } = await open(
    { findings: [finding("a", { job: job("old", "failed") })] },
    { approve: () => ({ refused: [{ id: "a", reason: "This is already under way" }] }) },
  );
  await choose("a");
  await press(page.button("Get rid of this one"));
  await press(dialog().button("Yes, do this"));
  assert.match(row("a").textContent ?? "", /Not started\. This is already under way/);
  assert.equal(toasts.length, 1);
  world.findings = [finding("a", { job: job("new", "failed", { summary: "The page did not load" }) })];
  await change();
  assert.match(row("a").textContent ?? "", /This did not work\. The page did not load/);
  assert.doesNotMatch(row("a").textContent ?? "", /Not started/);
});

test("one action runs once, also after a double click", async () => {
  let finish = () => {};
  const { page, sent } = await open(
    { findings: [finding("a")] },
    { dismiss: () => new Promise<void>((settled) => (finish = settled)) },
  );
  const keep = page.button("Keep Company a");
  keep.click();
  keep.click();
  await settle();
  assert.deepEqual(sent, [{ action: "dismiss", payload: { id: "a" } }]);
  finish();
  await settle();
});

test("an older answer never replaces a newer list", async () => {
  const waiting: ((findings: FindingView[]) => void)[] = [];
  const { change, words } = await open(
    {},
    {
      findings: () => new Promise((answer) => waiting.push((items) => answer({ items, version: "1" }))),
    },
  );
  await change();
  assert.equal(waiting.length, 2);
  waiting[1]?.([finding("new")]);
  await settle();
  waiting[0]?.([finding("old")]);
  await settle();
  assert.match(words(), /Company new/);
  assert.doesNotMatch(words(), /Company old/);
});

const formOf = (dialogOrPage: { find: (selector: string) => HTMLElement }) => dialogOrPage.find("form");
const fields = (form: HTMLElement, name: string) => [
  ...form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`),
];

test("the first visit sends only the filled details and the ticked searches", async () => {
  const searches = [search("inbox", { approved: false }), search("broker", { approved: false })];
  const { page, sent, words } = await open({ overview: { knownDetails: [], searches } });
  assert.doesNotMatch(words(), /Leave a field empty/);
  const form = formOf(page);
  const [city] = fields(form, "city");
  assert.ok(city);
  city.value = " Millbrook ";
  fields(form, "search")[0]?.click();
  await submit(form);
  assert.deepEqual(sent, [
    { action: "save-details", payload: { details: { city: ["Millbrook"] } } },
    {
      action: "approve-search",
      payload: { kind: "inbox", hash: searches[0]?.plan.hash, confirmed: false },
    },
  ]);
});

test("a second email alone goes to its own place, and the page says what is saved and stays", async () => {
  const { page, dialog, sent, dialogs } = await open({
    overview: { knownDetails: ["email", "birth date"], searches: [search("inbox")] },
  });
  await press(page.button("Your details"));
  assert.match(dialog().text(), /Leave a field empty to keep what is saved/);
  assert.match(dialog().text(), /Full nameBirth date \(saved\)Email/);
  const form = formOf(dialog());
  const [first, second] = fields(form, "email");
  const [city] = fields(form, "city");
  assert.deepEqual(
    [first, second, city].map((field) => field?.placeholder),
    ["Saved. Type to replace it", "", ""],
  );
  assert.ok(second);
  second.value = "two@example.com";
  await submit(form);
  assert.deepEqual(sent, [
    { action: "save-details", payload: { details: { email: ["", "two@example.com"] } } },
  ]);
  assert.equal(dialogs.length, 0);
});

test("a class action past its deadline is off the list, and only finished jobs count as gone", async () => {
  const due = (id: string, deadline: number) => finding(id, { kind: "settlement", facts: { deadline } });
  const { has, words, page } = await open({
    findings: [
      due("open", Date.now()),
      due("closed", Date.now() - 2 * day),
      finding("done", { status: "gone", job: job("one", "done") }),
      finding("over", { status: "gone" }),
      finding("over too", { status: "gone", job: job("two", "failed") }),
    ],
  });
  assert.deepEqual([has("#declawter-item-open"), has("#declawter-item-closed")], [true, false]);
  assert.match(words(), /1 thing to decide/);
  assert.match(words(), /Gone so far1/);
  assert.equal(has("#declawter-item-done"), false);
  assert.doesNotMatch(words(), /Company done/);
  await press(page.button("Show what is gone"));
  assert.match(words(), /Company done/);
});

test("a job with a gap in its record never claims that it sent nothing", async () => {
  const { page, words, change, world } = await open({
    findings: [finding("a")],
    jobs: [job("one", "done", { partRecord: true })],
  });
  await press(page.button("What it did"));
  assert.match(words(), /Part of the record is missing/);
  assert.doesNotMatch(words(), /nothing/i);
  assert.doesNotMatch(words(), /prover|sandbox/i);
  world.jobs = [job("one", "done")];
  await change();
  assert.match(words(), /It sent nothing that is on record/);
  assert.doesNotMatch(words(), /is missing/);
});

test("a letter shows up also when an older list arrives before the one that holds it", async () => {
  const picture = "A".repeat(40);
  Object.assign(globalThis, {
    createImageBitmap: async () => ({ width: 10, height: 10, close: () => {} }),
  });
  Object.assign(window.HTMLCanvasElement.prototype, {
    getContext: () => ({ fillRect: () => {}, drawImage: () => {} }),
    toDataURL: () => `data:image/jpeg;base64,${picture}`,
  });
  const { page, words, world, change, row } = await open(
    { overview: { knownDetails: [], searches: [search("postal")] }, findings: [finding("a")] },
    { "read-letter": () => ({ id: "letter" }) },
  );
  const input = page.find<HTMLInputElement>("input[type=file]");
  const file = new window.File(["x"], "letter.jpg", { type: "image/jpeg" });
  Object.defineProperty(input, "files", { value: [file] });
  input.dispatchEvent(new window.Event("change") as unknown as Event);
  await settle();
  assert.match(words(), /Reading your letter/);
  world.findings = [finding("a"), finding("letter", { kind: "postal" })];
  await change();
  assert.doesNotMatch(words(), /Reading your letter/);
  assert.match(row("letter").textContent ?? "", /Title of letter.*If you say yes/);
});

test("a photo that is dropped on the junk mail is read like one that was chosen", async () => {
  const { page, words } = await open({
    overview: { knownDetails: [], searches: [search("postal")] },
    findings: [finding("a")],
  });
  const drag = async (type: "dragover" | "drop") => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    const files = [new window.File(["x"], "letter.pdf", { type: "application/pdf" })];
    Object.assign(event, { dataTransfer: { files } });
    page.find(".declawter-letter").dispatchEvent(event as unknown as Event);
    await settle();
    return event.defaultPrevented;
  };
  assert.equal(await drag("dragover"), true);
  assert.doesNotMatch(words(), /not a photo/);
  assert.equal(await drag("drop"), true);
  assert.match(words(), /not a photo that the browser can read/);
});

const usd = (yearly: number, more = {}) => ({ yearly, currency: "USD", ...more });
const lost = "DeClawter does not answer. Check that OpenClaw runs, then try again";
const loseConnection = () => {
  throw new TypeError("Failed to fetch");
};

test("the page counts no trial as money that is spent or saved, and its row says what it would cost", async () => {
  const subscription = (id: string, more: Partial<FindingView>) =>
    finding(id, { kind: "subscription", ...more });
  const { words, row } = await open({
    findings: [
      subscription("paid", { facts: usd(120) }),
      subscription("trial", { facts: usd(99, { trialEnds: Date.now() + day }) }),
      subscription("cancelled", {
        status: "gone",
        facts: usd(77, { trialEnds: 5 }),
        job: job("one", "done"),
      }),
    ],
  });
  assert.match(words(), /Subscriptions here\$120\.00 a year/);
  assert.doesNotMatch(words(), /already cancelled/i);
  assert.match(row("trial").textContent ?? "", /\$99\.00 a year/);
});

test("a class action asks its question, and its no is a no to the question", async () => {
  const question = "Did you buy a filter?";
  const facts = { question, sources: ["one.example.org", "two.example.org"] };
  const { row, page, words, sent, toasts } = await open({
    findings: ["a", "b"].map((id) => finding(id, { kind: "settlement", facts })),
  });
  assert.match(row("a").textContent ?? "", /Company aDid you buy a filter\?Title of aNot me/);
  assert.doesNotMatch(words(), /Select all/);
  await press(page.button("More about Company a"));
  assert.match(page.find("#declawter-more-a").textContent ?? "", /one\.example\.org, two\.example\.org/);
  await press(page.button("Company a does not fit me"));
  assert.deepEqual(sent, [{ action: "dismiss", payload: { id: "a" } }]);
  assert.equal(toasts[0]?.message, "Company a is off the list. Find it under Set aside.");
});

test("the dialog repeats the question right before the statement that answers it", async () => {
  const plan = planOf("Claim a", { confirm: "I bought a filter" });
  const facts = { question: "Did you buy a filter?" };
  const { page, choose, dialog } = await open({
    findings: [finding("a", { kind: "settlement", plan, facts })],
  });
  await choose("a");
  await press(page.button("File this claim"));
  assert.match(dialog().text(), /Did you buy a filter\?\s*This is true: I bought a filter/);
});

test("an open row shows the subjects and the complaint, and its buttons act on that row", async () => {
  const facts = {
    subjects: ["Last chance", "We miss you"],
    complaint: "Hello,\n\nPlease refund this charge.",
  };
  const { page, dialog, sent } = await open({ findings: [finding("a", { facts }), finding("b")] });
  await press(page.button("More about Company a"));
  const opened = page.find("#declawter-more-a");
  assert.match(opened.textContent ?? "", /Last subjectsLast chanceWe miss you/);
  assert.equal(opened.querySelector("pre")?.textContent, facts.complaint);
  await press(page.button("Get rid of this one"));
  assert.match(dialog().text(), /Get rid of Company a\?.*Plan a, step one/);
  await press(dialog().button("Not now"));
  await press(page.button("Keep it"));
  assert.deepEqual(sent, [{ action: "dismiss", payload: { id: "a" } }]);
});

test("an open row shows the email that goes out and each address that gets it", async () => {
  const to = Array.from({ length: 100 }, (_, at) => `Ledger ${at} (privacy${at}@example.com)`);
  const mailPlan = { ...finding("a").plan, opens: [{ ...mailing, to }] };
  const { page } = await open({ findings: [finding("a", { plan: mailPlan })] });
  await press(page.button("More about Company a"));
  const opened = page.find("#declawter-more-a");
  assert.equal(opened.querySelector("pre")?.textContent, mailing.letter);
  const shown = [...opened.querySelectorAll(".declawter-brokers li")].map(({ textContent }) => textContent);
  assert.deepEqual(shown, to);
});

test("the bar and the boxes show what is chosen, also with 500 rows", async () => {
  const { page, choose, words } = await open({ findings: crowd(500) });
  const all = page.find<HTMLInputElement>(".declawter-all input");
  const isTicked = (id: string) => page.find<HTMLInputElement>(`#declawter-row-${id}`).checked;
  await choose("s0");
  await choose("s1");
  assert.match(words(), /2 chosen/);
  assert.deepEqual([all.checked, all.indeterminate], [false, true]);
  all.click();
  await settle();
  assert.match(words(), /500 chosen/);
  assert.deepEqual(
    [isTicked("s1"), isTicked("s10"), all.checked, all.indeterminate],
    [true, true, true, false],
  );
  await choose("s1");
  assert.match(words(), /499 chosen/);
  assert.deepEqual(
    [isTicked("s1"), isTicked("s10"), all.checked, all.indeterminate],
    [false, true, false, true],
  );
});

test("what changed is said aloud, and what is new or stayed the same is not", async () => {
  const { page, world, change } = await open({ findings: ["a", "b", "c", "d"].map((id) => finding(id)) });
  const said = () => page.find("[aria-live]").textContent;
  assert.equal(said(), "");
  world.findings = [
    finding("a", { status: "gone", job: job("one", "done", { summary: "The sender confirmed it" }) }),
    finding("b", { job: job("two", "failed", { summary: "The page did not load" }) }),
    finding("c", { job: job("three", "needs-person", { summary: "Call them" }) }),
    finding("d"),
    finding("e", { job: job("four", "failed") }),
  ];
  await change();
  assert.equal(
    said(),
    "Company a is gone. The sender confirmed it. Company b did not work. The page did not load. Company c needs you. Call them",
  );
});

test("a row that is under way can't be chosen, and opens to its whole title and its plan", async () => {
  const { page, has } = await open({
    findings: [finding("a", { job: job("one", "running") }), finding("b")],
  });
  assert.equal(page.find("label[for=declawter-row-b]").textContent, "Company b");
  assert.equal(has("#declawter-row-a"), false);
  await press(page.button("More about Company a"));
  const opened = page.find("#declawter-more-a");
  assert.match(opened.textContent ?? "", /^Title of a.*If you say yes.*Plan a, step one/);
  assert.equal(opened.querySelector("button"), null);
});

test("an empty list says that a search still runs, and that DeClawter looks again every day", async () => {
  const last = job("one", "running", { kind: "inbox" });
  const { words, world, change } = await open({
    overview: { knownDetails: [], searches: [search("inbox", { last }), search("broker")] },
  });
  assert.match(words(), /Searching\./);
  world.overview = { knownDetails: [], searches: [search("inbox"), search("broker")] };
  await change();
  assert.match(words(), /Nothing on the list\.DeClawter looks again every day and tells you here\./);
});

test("a section counts only its open rows, also when a gone one still stands there", async () => {
  const one = finding("a", { kind: "subscription", facts: usd(120) });
  const two = finding("b", { kind: "subscription", facts: usd(60) });
  const { world, change, page, row } = await open({ findings: [one, two] });
  assert.match(page.find(".declawter-margin").textContent ?? "", /Subscriptions 2\$180\.00 a year/);
  world.findings = [one, { ...two, status: "gone", job: job("one", "done") }];
  await change();
  assert.ok(row("b"));
  assert.match(page.find(".declawter-margin").textContent ?? "", /Subscriptions 1\$120\.00 a year/);
});

test("a yes that gets no answer says so in the dialog, which stays open for another try", async () => {
  let isLost = true;
  const answer = () => (isLost ? loseConnection() : { refused: [] });
  const { choose, page, dialog, dialogs } = await open({ findings: [finding("a")] }, { approve: answer });
  await choose("a");
  await press(page.button("Get rid of this one"));
  await press(dialog().button("Yes, do this"));
  assert.ok(dialog().text().includes(lost));
  isLost = false;
  await press(dialog().button("Yes, do this"));
  assert.equal(dialogs.length, 0);
});

test("a list that got lost is said in plain words and asked for again without a click", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let isLost = true;
  const { words } = await open(
    {},
    { findings: () => (isLost ? loseConnection() : { items: [finding("a")], version: "1" }) },
  );
  assert.ok(words().includes(`${lost}. Try again`));
  isLost = false;
  context.mock.timers.tick(3000);
  await settle();
  assert.match(words(), /Company a/);
  assert.doesNotMatch(words(), /does not answer/);
});

test("a click on Try again asks for the list at once", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let isLost = true;
  const { words, page } = await open(
    {},
    { findings: () => (isLost ? loseConnection() : { items: [finding("a")], version: "1" }) },
  );
  isLost = false;
  await press(page.button("Try again"));
  assert.match(words(), /Company a/);
});

test("the page says when there is no connection and from when its list is", async () => {
  const { words, connect, has } = await open({ findings: [finding("a")] });
  assert.equal(has(".declawter-notice"), false);
  await connect(false);
  assert.match(
    words(),
    /No connection to OpenClaw\. This is how it stood today at .+\. The page goes on by itself when it is back\..*Company a/,
  );
  await connect(true);
  assert.equal(has(".declawter-notice"), false);
});

test("an open dialog follows what changes behind it, and a search does not touch its yes", async () => {
  const trash = planOf("Plan b", { opens: [{ type: "gmail-trash", messages: 3 }], details: [] });
  const { choose, page, dialog, world, change, sent } = await open({
    overview: { knownDetails: [], searches: [search("inbox")] },
    findings: [finding("a"), finding("b", { plan: trash })],
  });
  await choose("a");
  await choose("b");
  await press(page.button("Get rid of these 2"));
  assert.match(dialog().text(), /You have not filled in any details/);
  world.overview = { ...world.overview, knownDetails: ["email"] };
  world.findings = [finding("a", { plan: planOf("Another plan") }), finding("b", { plan: trash })];
  await change();
  assert.doesNotMatch(dialog().text(), /You have not filled in/);
  assert.match(dialog().text(), /Plan a, step one/);
  await press(dialog().button("Yes, get rid of 2"));
  const items = [
    { id: "a", hash: planOf("Plan a").hash, confirmed: false },
    { id: "b", hash: trash.hash, confirmed: false },
  ];
  assert.deepEqual(sent, [{ action: "approve", payload: { items } }]);
});

test("the dialog warns before a file of a site is read without any saved detail", async () => {
  const opens: PlanView["opens"] = [{ type: "read-file", site: "list.example.com" }];
  const broker = search("broker", { approved: false, plan: planOf("Look for brokers", { opens }) });
  const { page, dialog } = await open({
    overview: { knownDetails: [], searches: [search("inbox"), broker] },
  });
  await press(page.button("Turn on the search for Data brokers"));
  assert.match(dialog().text(), /You have not filled in any details/);
});

test("a page that is shown again tells the days from now", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 23, 12) });
  const deadline = new Date(2026, 11, 26, 12).getTime();
  const { row, present } = await open({ findings: [finding("a", { facts: { deadline } })] });
  assert.match(row("a").textContent ?? "", /Closes in 3 days/);
  context.mock.timers.setTime(new Date(2026, 11, 25, 12).getTime());
  await present();
  assert.match(row("a").textContent ?? "", /Closes in 1 day\./);
});

test("nothing moves for a person who asked for less motion", async () => {
  const motionOf = async (prefersReducedMotion: "reduce" | "no-preference") => {
    window.happyDOM.settings.device.prefersReducedMotion = prefersReducedMotion;
    const { page } = await open({ findings: [finding("a", { job: job("one", "running") })] });
    const { animation, transition } = window.getComputedStyle(page.find(".declawter-pen") as never);
    document.body.replaceChildren();
    return [animation, transition];
  };
  const [moving, sliding] = await motionOf("no-preference");
  assert.match(`${moving} ${sliding}`, /declawter-sweep.*clip-path/);
  assert.deepEqual(await motionOf("reduce"), ["none", "none"]);
});

test("the record shows each place once with its verdict, and every request when asked", async () => {
  const request = (at: number, target: string, verdict: "allowed" | "blocked") => ({
    ...{ at, target, verdict, method: "GET" },
    reason: verdict === "blocked" ? "This site was not approved" : "",
  });
  const items = [
    request(1, "www.example.com/a", "allowed"),
    request(2, "ads.example.org/x", "blocked"),
    request(3, "www.example.com/b", "allowed"),
  ];
  const { page, words } = await open(
    {
      findings: [finding("a")],
      jobs: [job("one", "failed", { allowed: 2, blocked: 1, summary: "The page did not load" })],
    },
    { activity: () => ({ items, version: "1" }) },
  );
  const shownTab = () => page.find("[aria-current=page]").textContent;
  assert.equal(shownTab(), "The list");
  await press(page.button("What it did"));
  assert.equal(shownTab(), "What it did");
  assert.match(words(), /2 allowed, 1 blocked\./);
  assert.match(words(), /Did not work\. The page did not load/);
  const place = (verdict: string) => page.find(`.declawter-place-${verdict}`).textContent;
  assert.equal(place("allowed"), "www.example.comLet through 2 times");
  assert.equal(place("blocked"), "ads.example.orgBlockedThis site was not approved");
  await press(page.button("Show 3 requests"));
  const lines = [...page.find(".declawter-requests").querySelectorAll("li")];
  assert.deepEqual(
    lines.map(({ textContent }) => [textContent?.includes("ads."), textContent?.endsWith("Blocked")]),
    [
      [false, false],
      [true, true],
      [false, false],
    ],
  );
});

test("the requests of a job are read once, however often the list changes meanwhile", async () => {
  let asked = 0;
  let answer = () => {};
  const items = [{ at: 1, target: "www.example.com/a", verdict: "allowed", method: "GET", reason: "" }];
  const { page, change, words } = await open(
    { findings: [finding("a")], jobs: [job("one", "done", { allowed: 1 })] },
    {
      activity: () => {
        asked += 1;
        return new Promise((settled) => (answer = () => settled({ items, version: "1" })));
      },
    },
  );
  await press(page.button("What it did"));
  await change();
  await change();
  answer();
  await settle();
  assert.match(words(), /www\.example\.com/);
  await change();
  assert.equal(asked, 1);
});

test("the last page that a job saw shows when asked, and one that does not come says why", async () => {
  const parts = ["AAAA", "BBBB", "CC=="];
  const { page, has } = await open(
    {
      findings: [finding("a")],
      jobs: [job("one", "done", { hasPicture: true }), job("two", "done", { hasPicture: true })],
    },
    {
      picture: ({ jobId, part }: { jobId: string; part: number }) => {
        if (jobId === "two") throw new Error("This job does not exist");
        return { png: parts[part], parts: parts.length };
      },
    },
  );
  await press(page.button("What it did"));
  assert.equal(has("img"), false);
  await press(page.button("Show the last page it saw"));
  assert.equal(page.find("img").getAttribute("src"), "data:image/png;base64,AAAABBBBCC==");
  await press(page.button("Show the last page it saw"));
  assert.equal(page.find("[role=alert]").textContent, "This job does not exist");
});

test("each button on the list sends its own order for its own row", async () => {
  const broker = search("broker", { approved: false });
  const { page, dialog, sent } = await open({
    overview: { knownDetails: ["email"], searches: [search("inbox"), broker] },
    findings: [finding("a", { status: "dismissed" }), finding("b"), finding("c")],
    steps: [{ id: "step", jobId: "one", kind: "inbox", company: "Company c", reason: "Call them" }],
  });
  await press(page.button("Show what is set aside"));
  await press(page.button("Put Company a back on the list"));
  await press(page.button("I have done this for Company c"));
  await press(page.button("Search again for Marketing mail"));
  await press(page.button("Turn on the search for Data brokers"));
  await press(dialog().button("Yes, search every day"));
  assert.deepEqual(sent, [
    { action: "restore", payload: { id: "a" } },
    { action: "finish-step", payload: { id: "step" } },
    { action: "search", payload: { kind: "inbox" } },
    { action: "approve-search", payload: { kind: "broker", hash: broker.plan.hash, confirmed: false } },
  ]);
});

test("one click on the first visit chooses every search", async () => {
  const searches = [search("inbox", { approved: false }), search("broker", { approved: false })];
  const { page, sent } = await open({ overview: { knownDetails: [], searches } });
  await press(page.button("Choose all"));
  await submit(formOf(page));
  assert.deepEqual(
    sent.map(({ action, payload }) => [action, payload.kind]),
    [
      ["approve-search", "inbox"],
      ["approve-search", "broker"],
    ],
  );
});

test("the first visit asks for a detail before a search that reads a site, and for no other", async () => {
  const site = "list.example.com";
  const reads = (kind: Kind, opens: PlanView["opens"]) =>
    search(kind, { approved: false, plan: planOf(`Look for ${kind}`, { opens, details: [] }) });
  const searches = [
    search("inbox", { approved: false }),
    reads("settlement", [{ type: "read-site", site }]),
    reads("broker", [{ type: "read-file", site, address: `https://${site}/a.csv` }]),
  ];
  const { page, sent, toasts, words } = await open({ overview: { knownDetails: [], searches } });
  assert.match(words(), /but not all: DeClawter visits no site before it knows one of them/);
  await press(page.button("Choose all"));
  await submit(formOf(page));
  assert.deepEqual(sent, []);
  assert.deepEqual(
    toasts.map(({ message }) => message),
    ["Fill in at least one of your details, or untick this: Search settlement and Search broker"],
  );
  const [city] = fields(formOf(page), "city");
  assert.ok(city);
  city.value = "Millbrook";
  await submit(formOf(page));
  assert.deepEqual(
    sent.map(({ action }) => action),
    ["save-details", "approve-search", "approve-search", "approve-search"],
  );
  const saved = await open({ overview: { knownDetails: ["city"], searches } });
  await press(saved.page.button("Choose all"));
  await submit(formOf(saved.page));
  assert.deepEqual(
    saved.sent.map(({ action }) => action),
    ["approve-search", "approve-search", "approve-search"],
  );
});

test("the first visit sends nothing while a ticked search lacks its statement", async () => {
  const plan = planOf("Look for brokers", { confirm: "This is my own name" });
  const { page, sent, toasts } = await open({
    overview: { knownDetails: [], searches: [search("broker", { approved: false, plan })] },
  });
  const form = formOf(page);
  const [city] = fields(form, "city");
  assert.ok(city);
  city.value = "Millbrook";
  fields(form, "search")[0]?.click();
  await submit(form);
  assert.deepEqual(sent, []);
  assert.deepEqual(
    toasts.map(({ message }) => message),
    ["Confirm this first: This is my own name"],
  );
  fields(form, "confirm")[0]?.click();
  await submit(form);
  assert.deepEqual(sent.at(-1), {
    action: "approve-search",
    payload: { kind: "broker", hash: plan.hash, confirmed: true },
  });
});

test("a double click on the yes approves once", async () => {
  let finish = () => {};
  const approve = () => new Promise((settled) => (finish = () => settled({ refused: [] })));
  const { choose, page, dialog, dialogs, sent } = await open({ findings: [finding("a")] }, { approve });
  await choose("a");
  await press(page.button("Get rid of this one"));
  const yes = dialog().button("Yes, do this");
  yes.click();
  yes.click();
  await settle();
  assert.equal(sent.length, 1);
  finish();
  await settle();
  assert.equal(dialogs.length, 0);
});

test("the complaint is copied as it stands", async () => {
  const copied: string[] = [];
  const clipboard = { writeText: async (text: string) => copied.push(text) };
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  const facts = { complaint: "Hello,\n\nPlease refund this charge." };
  const { page, toasts } = await open({ findings: [finding("a", { facts })] });
  await press(page.button("More about Company a"));
  await press(page.button("Copy the complaint"));
  Reflect.deleteProperty(navigator, "clipboard");
  assert.deepEqual(copied, [facts.complaint]);
  assert.match(toasts[0]?.message ?? "", /^Copied\./);
});
