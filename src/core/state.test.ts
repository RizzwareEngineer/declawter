import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { planHash } from "./plan.ts";
import { openState, type State } from "./state.ts";
import type { Found, Plan } from "./types.ts";

const day = 24 * 60 * 60 * 1000;
const start = Date.UTC(2026, 11, 1);
const plan = (title = "Unsubscribe from Example Shop"): Plan => ({
  title,
  steps: ["Send one unsubscribe request"],
  openings: [{ type: "use-site", site: "www.example.com" }],
  details: [],
});
const found = (key: string, seenAt = start, change: Partial<Found> = {}): Found => ({
  key,
  company: "Example Shop",
  title: "12 mails a month",
  facts: { count: 12 },
  plan: plan(),
  seenAt,
  ...change,
});

let clock = start;
let folder = "";
let file = "";
let state: State;
const first = () => {
  const [finding] = state.findings();
  assert.ok(finding);
  return finding;
};
const approveFirst = () => state.approve(first().id, planHash(first().plan));

beforeEach(() => {
  clock = start;
  folder = mkdtempSync(join(tmpdir(), "declawter-state-"));
  file = join(folder, "state.sqlite");
  state = openState(file, () => clock);
});
afterEach(() => {
  state.close();
  rmSync(folder, { recursive: true, force: true });
});

test("a second search updates a finding and does not list it twice", () => {
  state.record("inbox", [found("shop@example.com")]);
  state.record("inbox", [found("shop@example.com", start + day, { title: "20 mails a month" })]);
  assert.deepEqual(
    state.findings().map(({ title }) => title),
    ["20 mails a month"],
  );
});

test("a search counts what is new or came back, and not what was on the list or dismissed", () => {
  const both = [found("a@example.com"), found("b@example.com")];
  assert.equal(state.record("inbox", [...both, found("a@example.com")]), 2);
  assert.equal(state.record("inbox", both), 0);
  state.dismiss(first().id);
  assert.equal(state.record("inbox", both), 0);
  assert.equal(state.record("inbox", [found("c@example.com")], ["c@example.com"]), 0);
  clock = start + day;
  assert.equal(state.record("inbox", [found("c@example.com", start + 2 * day)]), 1);
});

test("an approval counts only for the plan that was shown", () => {
  state.record("inbox", [found("shop@example.com")]);
  const shown = planHash(first().plan);
  state.record("inbox", [
    found("shop@example.com", start, {
      plan: { ...plan(), openings: [{ type: "use-site", site: "www.example.org" }] },
    }),
  ]);
  assert.throws(() => state.approve(first().id, shown), /plan changed/);
  assert.deepEqual(state.jobs(), []);
});

test("one finding has one job at a time, also after a double click", () => {
  state.record("inbox", [found("shop@example.com")]);
  approveFirst();
  assert.throws(approveFirst, /already under way/);
  assert.equal(state.jobs().length, 1);
});

test("a job keeps the plan that was approved when a later search changes it", () => {
  state.record("inbox", [found("shop@example.com")]);
  approveFirst();
  state.record("inbox", [found("shop@example.com", start, { plan: plan("Something else") })]);
  assert.equal(state.claim(3)?.plan.title, "Unsubscribe from Example Shop");
});

test("no more jobs run at once than allowed, and each is given out once", () => {
  state.record("inbox", [found("a@example.com"), found("b@example.com"), found("c@example.com")]);
  for (const finding of state.findings()) state.approve(finding.id, planHash(finding.plan));
  const taken = [state.claim(2), state.claim(2), state.claim(2)];
  assert.equal(new Set(taken.slice(0, 2).map((job) => job?.id)).size, 2);
  assert.equal(taken[2], undefined);
});

test("an approval that waited for more than a day opens nothing", () => {
  state.record("inbox", [found("shop@example.com")]);
  approveFirst();
  clock = start + day;
  assert.equal(state.claim(3), undefined);
  assert.equal(state.jobs()[0]?.status, "failed");
  approveFirst();
  assert.ok(state.claim(3));
});

test("a finished finding stays off the list during its quiet time, and comes back when it shows up later", () => {
  state.record("inbox", [found("shop@example.com")]);
  approveFirst();
  const job = state.claim(3);
  assert.ok(job);
  state.finish(job.id, { status: "done", summary: "Unsubscribed", quietDays: 10 });
  assert.equal(first().status, "gone");
  state.record("inbox", [found("shop@example.com", start + 10 * day)]);
  assert.equal(first().status, "gone");
  state.record("inbox", [found("shop@example.com", start + 10 * day + 1)]);
  assert.deepEqual([first().status, first().cameBack], ["open", true]);
});

test("a finding that a search knows is over leaves the list, unless a job for it waits or runs", () => {
  const keys = ["over", "waits", "runs", "dismissed", "stays"];
  state.record(
    "subscription",
    keys.map((key) => found(key, start, { company: key })),
  );
  state.record("inbox", [found("over", start, { company: "another kind" })]);
  const idOf = (company: string) => state.findings().find((one) => one.company === company)?.id ?? "";
  state.approve(idOf("runs"), planHash(plan()));
  state.claim(3);
  state.approve(idOf("waits"), planHash(plan()));
  state.dismiss(idOf("dismissed"));
  state.record("subscription", [], [...keys.slice(0, 4), "unknown"]);
  assert.deepEqual(Object.fromEntries(state.findings().map(({ company, status }) => [company, status])), {
    over: "gone",
    waits: "open",
    runs: "open",
    dismissed: "dismissed",
    stays: "open",
    "another kind": "open",
  });
  state.record("subscription", [found("over", start, { company: "over" })]);
  assert.equal(state.finding(idOf("over")).status, "gone");
  state.record("subscription", [found("over", start + 1, { company: "over" })]);
  assert.equal(state.finding(idOf("over")).status, "open");
});

test("a dismissed finding stays dismissed after a new search", () => {
  state.record("inbox", [found("shop@example.com")]);
  state.dismiss(first().id);
  state.record("inbox", [found("shop@example.com", start + 30 * day)]);
  assert.equal(first().status, "dismissed");
  assert.throws(approveFirst, /not open/);
  state.restore(first().id);
  assert.equal(first().status, "open");
});

test("a finding can't be dismissed while a job for it waits or runs", () => {
  state.record("inbox", [found("shop@example.com")]);
  approveFirst();
  assert.throws(() => state.dismiss(first().id), /can't be changed/);
  state.claim(3);
  assert.throws(() => state.dismiss(first().id), /can't be changed/);
  assert.equal(first().status, "open");
});

test("a job is done when the person finished the last of its steps", () => {
  state.record("inbox", [found("shop@example.com")]);
  approveFirst();
  const job = state.claim(3);
  assert.ok(job);
  state.finish(job.id, {
    status: "needs-person",
    summary: "Two steps are left",
    steps: [
      { reason: "Open the link in the mail", link: "https://www.example.com/a" },
      { reason: "Press yes" },
    ],
  });
  const [one, two] = state.steps();
  assert.ok(one && two);
  assert.throws(() => state.dismiss(first().id), /can't be changed/);
  state.finishStep(one.id);
  assert.equal(state.job(job.id).status, "needs-person");
  state.finishStep(two.id);
  assert.equal(state.job(job.id).status, "done");
  assert.equal(state.job(job.id).proof.byPerson, true);
  assert.equal(first().status, "gone");
  assert.throws(() => state.finishStep(two.id), /already done/);
});

test("a blocked site needs a new approval, because the plan is another one", () => {
  state.record("subscription", [found("shop")]);
  const old = planHash(first().plan);
  approveFirst();
  const job = state.claim(3);
  assert.ok(job);
  const nextPlan: Plan = {
    ...plan(),
    openings: [...plan().openings, { type: "use-site", site: "login.example.com" }],
  };
  state.finish(job.id, { status: "failed", summary: "It needs login.example.com", nextPlan });
  assert.throws(() => state.approve(first().id, old), /plan changed/);
  assert.deepEqual(approveFirst().plan, nextPlan);
});

const sites = (...names: string[]) => names.map((site) => ({ type: "use-site" as const, site }));
const wider = (from: Plan, ...names: string[]): Plan => ({
  ...from,
  steps: [...from.steps, `Also open ${names.join(", ")}`],
  openings: [...from.openings, ...sites(...names)],
});
const failFor = (nextPlan?: Plan) => {
  const job = state.claim(3);
  assert.ok(job);
  state.finish(job.id, { status: "failed", summary: "It broke", ...(nextPlan ? { nextPlan } : {}) });
  return job;
};

test("the added sites stay through the next searches, so the second yes opens them", () => {
  state.record("subscription", [found("shop")]);
  approveFirst();
  failFor(wider(plan(), "login.example.com"));
  const shown = planHash(first().plan);
  state.record("subscription", [found("shop", start + day)]);
  state.record("subscription", [found("shop", start + 2 * day)]);
  assert.deepEqual(first().plan, wider(plan(), "login.example.com"));
  assert.deepEqual(state.approve(first().id, shown).plan, wider(plan(), "login.example.com"));
});

test("a second job that needs one more site keeps the sites of both", () => {
  state.record("subscription", [found("shop")]);
  approveFirst();
  failFor(wider(plan(), "login.example.com"));
  approveFirst();
  const both = wider(wider(plan(), "login.example.com"), "pay.example.com");
  state.record("subscription", [found("shop", start + day)]);
  failFor(both);
  state.record("subscription", [found("shop", start + 2 * day)]);
  assert.deepEqual(first().plan, both);
});

test("the added sites join a plan of the feature that changed only in its sites", () => {
  state.record("subscription", [found("shop")]);
  approveFirst();
  failFor(wider(plan(), "login.example.com"));
  const shown = planHash(first().plan);
  const moved = { ...plan(), openings: sites("shop.example.com") };
  state.record("subscription", [found("shop", start, { plan: moved })]);
  assert.deepEqual(first().plan, wider(moved, "login.example.com"));
  assert.throws(() => state.approve(first().id, shown), /plan changed/);
  const whole = { ...plan(), openings: sites("shop.example.com", "login.example.com") };
  state.record("subscription", [found("shop", start, { plan: whole })]);
  assert.deepEqual(first().plan, whole);
});

test("the added sites go when the job sends other details, signs in elsewhere or starts on another site", () => {
  const trash = (...messages: string[]) => ({ type: "gmail-trash" as const, messages });
  const own = { ...plan(), openings: [...plan().openings, trash("aaaa000000000001")] };
  const others: Plan[] = [
    { ...own, details: ["phone"] },
    { ...own, start: "https://shop.example.com/" },
    { ...own, login: { name: "shop", site: "www.example.com" } },
    { ...own, confirm: "I bought this" },
  ];
  for (const [index, other] of others.entries()) {
    const change = { plan: own, company: `Shop ${index}` };
    state.record("inbox", [found(`${index}`, start, change)]);
    const { id } = state.findings().find(({ company }) => company === change.company) ?? {};
    assert.ok(id);
    state.approve(id, planHash(own));
    failFor(wider(own, "login.example.com"));
    const shown = planHash(state.finding(id).plan);
    state.record("inbox", [found(`${index}`, start, { ...change, plan: other })]);
    assert.deepEqual(state.finding(id).plan, other);
    assert.throws(() => state.approve(id, shown, true), /plan changed/);
    state.record("inbox", [found(`${index}`, start, change)]);
    assert.deepEqual(state.finding(id).plan, own);
  }
});

test("the added sites stay when a new mail changes the list of mails and the link, and need a new yes", () => {
  const mails = (count: number): Plan => ({
    ...plan(),
    title: `Trash ${count} emails`,
    steps: [`Trash ${count} emails`],
    openings: [
      ...plan().openings,
      {
        type: "gmail-trash",
        messages: Array.from({ length: count }, (_, index) => `aaaa00000000000${index}`),
      },
    ],
    start: `https://www.example.com/leave?mail=${count}`,
  });
  state.record("inbox", [found("shop", start, { plan: mails(1) })]);
  approveFirst();
  failFor(wider(mails(1), "login.example.com"));
  const shown = planHash(first().plan);
  state.record("inbox", [found("shop", start + day, { plan: mails(2) })]);
  assert.deepEqual(first().plan, wider(mails(2), "login.example.com"));
  assert.throws(() => state.approve(first().id, shown), /plan changed/);
});

test("the added sites go after the yes that used them and after a dismissal", () => {
  state.record("subscription", [found("shop")]);
  approveFirst();
  failFor(wider(plan(), "login.example.com"));
  approveFirst();
  failFor();
  state.record("subscription", [found("shop", start + day)]);
  assert.deepEqual(first().plan, plan());
  approveFirst();
  failFor(wider(plan(), "login.example.com"));
  state.dismiss(first().id);
  state.record("subscription", [found("shop", start + 2 * day)]);
  state.restore(first().id);
  state.record("subscription", [found("shop", start + 3 * day)]);
  assert.deepEqual(first().plan, plan());
});

test("the steps of a job leave when a newer job of the same finding starts, and stay gone when it is done", () => {
  const steps = [{ reason: "Unsubscribe on the page" }];
  state.record("inbox", [found("a", start + 1), found("b")]);
  for (const { id, plan: shown } of state.findings()) state.approve(id, planHash(shown));
  for (const summary of ["One", "Two"]) {
    const job = state.claim(1);
    assert.ok(job);
    state.finish(job.id, { status: "failed", summary, steps });
  }
  const [older, other] = state.steps();
  assert.ok(older && other);
  const again = approveFirst();
  assert.deepEqual(state.steps(), [older, other]);
  clock += day;
  assert.equal(state.claim(3), undefined);
  assert.deepEqual(state.steps(), [older, other]);
  const last = approveFirst();
  assert.notEqual(last.id, again.id);
  state.claim(3);
  assert.deepEqual(state.steps(), [other]);
  state.finish(last.id, { status: "done", summary: "Gone" });
  assert.deepEqual(state.steps(), [other]);
});

test("a search runs only while its approval matches, and only once at a time", () => {
  const search = plan("Look for marketing mail");
  assert.throws(() => state.startScan("inbox", search), /not approved/);
  state.approveScan("inbox", search, planHash(search));
  assert.equal(state.startScan("inbox", search).id, state.startScan("inbox", search).id);
  const wider: Plan = { ...search, openings: [{ type: "gmail-read" }] };
  assert.equal(state.isScanApproved("inbox", wider), false);
  assert.throws(() => state.startScan("inbox", wider), /not approved/);
});

test("a job that was cut off by a stop is still known as running after a restart", () => {
  state.record("inbox", [found("shop@example.com")]);
  approveFirst();
  state.claim(3);
  state.close();
  state = openState(file, () => clock);
  assert.deepEqual(
    state.running().map(({ status, plan: { title } }) => [status, title]),
    [["running", state.findings()[0]?.plan.title]],
  );
});

test("the same log read twice is stored once", () => {
  state.record("inbox", [found("shop@example.com")]);
  const job = approveFirst();
  const entry = {
    at: start,
    verdict: "blocked",
    method: "GET",
    target: "www.example.org",
    reason: "",
  } as const;
  state.addActivity(job.id, [entry]);
  state.addActivity(job.id, [entry, { ...entry, at: start + 5 }]);
  assert.equal(state.activity(job.id).length, 2);
  assert.deepEqual(state.activityCounts(), new Map([[job.id, { allowed: 0, blocked: 2 }]]));
  assert.deepEqual(state.activity("another job"), []);
});

test("only the person's own account can read the state file", { skip: process.platform === "win32" }, () => {
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(`${file}-wal`).mode & 0o777, 0o600);
  const older = join(folder, "older.sqlite");
  writeFileSync(older, "", { mode: 0o644 });
  openState(older).close();
  assert.equal(statSync(older).mode & 0o777, 0o600);
});

test("a waiting search never runs a plan that another approval replaced", () => {
  const wide: Plan = { ...plan("Search"), openings: [{ type: "gmail-read" }] };
  const narrow = plan("Search");
  state.approveScan("inbox", wide, planHash(wide));
  const old = state.startScan("inbox", wide);
  state.approveScan("inbox", narrow, planHash(narrow));
  assert.equal(state.claim(3), undefined);
  assert.equal(state.job(old.id).status, "failed");
  state.approveScan("inbox", wide, planHash(wide));
  state.startScan("inbox", wide);
  state.approveScan("inbox", narrow, planHash(narrow));
  state.startScan("inbox", narrow);
  assert.deepEqual(state.claim(3)?.plan, narrow);
});

test("a plan with a statement needs the person to confirm it, for a finding and for a search", () => {
  const claim: Plan = { ...plan(), confirm: "I bought this" };
  state.record("settlement", [found("claim", start, { plan: claim })]);
  assert.throws(() => state.approve(first().id, planHash(claim)), /Confirm this first: I bought this/);
  assert.equal(state.approve(first().id, planHash(claim), true).status, "waiting");
  assert.throws(() => state.approveScan("inbox", claim, planHash(claim)), /Confirm this first/);
  assert.throws(() => state.approveScan("inbox", claim, "another", true), /plan changed/);
  assert.equal(state.isScanApproved("inbox", claim), false);
  state.approveScan("inbox", claim, planHash(claim), true);
  assert.equal(state.isScanApproved("inbox", claim), true);
});

test("steps of a job that failed can be ticked off, and the finding stays on the list", () => {
  state.record("inbox", [found("shop@example.com")]);
  approveFirst();
  const job = state.claim(3);
  assert.ok(job);
  state.finish(job.id, { status: "failed", summary: "It broke", steps: [{ reason: "Look at the page" }] });
  const [step] = state.steps();
  assert.ok(step);
  state.finishStep(step.id);
  assert.equal(state.job(job.id).status, "failed");
  assert.equal(first().status, "open");
  assert.deepEqual(state.steps(), []);
});

test("only a running job can end, and it ends once", () => {
  state.record("inbox", [found("shop@example.com")]);
  const { id } = approveFirst();
  const done = { status: "done", summary: "Gone", steps: [{ reason: "Look" }] } as const;
  assert.throws(() => state.finish(id, { ...done, steps: [...done.steps] }), /not running/);
  state.claim(3);
  state.finish(id, { status: "done", summary: "Gone" });
  assert.throws(() => state.finish(id, { status: "failed", summary: "Later" }), /not running/);
  assert.equal(state.job(id).summary, "Gone");
});

test("a job says when it ended, and a waiting one has no end", () => {
  state.record("inbox", [found("shop@example.com")]);
  const { id, endedAt } = approveFirst();
  state.claim(3);
  clock += 5000;
  state.finish(id, { status: "done", summary: "Gone" });
  assert.deepEqual([endedAt, state.job(id).endedAt], [null, clock]);
});

test("without a quiet time a finding comes back with the next newer mail", () => {
  state.record("inbox", [found("shop@example.com")]);
  const { id } = approveFirst();
  state.claim(3);
  state.finish(id, { status: "done", summary: "Gone" });
  state.record("inbox", [found("shop@example.com", clock + 1)]);
  assert.equal(first().status, "open");
});

test("the last finished job of a finding is the newest one, whatever failed after it", () => {
  const end = (status: "done" | "failed") => {
    state.record("subscription", [found("shop", clock)]);
    const { id } = approveFirst();
    state.claim(3);
    state.finish(id, { status, summary: "" });
    clock += day;
    return id;
  };
  assert.equal(state.lastDone("subscription", "shop"), undefined);
  end("done");
  const newest = end("done");
  end("failed");
  assert.equal(state.lastDone("subscription", "shop")?.id, newest);
  assert.equal(state.lastDone("inbox", "shop"), undefined);
});

test("the last search is the newest one of its kind", () => {
  const search = plan("Search");
  state.approveScan("inbox", search, planHash(search));
  const end = () => {
    const { id } = state.startScan("inbox", search);
    state.claim(3);
    state.finish(id, { status: "done", summary: "" });
    clock += day;
    return id;
  };
  end();
  const newest = end();
  assert.equal(state.lastScan("inbox")?.id, newest);
  assert.equal(state.lastScan("subscription"), undefined);
});

test("a finding or a job that does not exist is named as missing", () => {
  assert.throws(() => state.finding("unknown"), /not on the list/);
  assert.throws(() => state.job("unknown"), /does not exist/);
});

test("an old approval stops only the jobs that still wait, and the oldest of them goes first", () => {
  state.record("inbox", [found("a", start + 3), found("b", start + 2), found("c", start + 1)]);
  const [a, b, c] = state.findings().map(
    ({ id, plan: shown }) =>
      () =>
        state.approve(id, planHash(shown)),
  );
  assert.ok(a && b && c);
  const running = a();
  assert.equal(state.claim(1)?.id, running.id);
  clock += 1000;
  const second = b();
  clock += 1000;
  c();
  state.finish(running.id, { status: "done", summary: "Gone" });
  assert.equal(state.claim(1)?.id, second.id);
  clock += 2 * day;
  assert.equal(state.claim(3), undefined);
  assert.equal(state.job(running.id).status, "done");
  assert.equal(state.job(second.id).status, "running");
});

test("a search that can't be stored whole is not stored at all", () => {
  const broken = { ...found("b"), company: null as unknown as string };
  assert.throws(() => state.record("inbox", [found("a"), broken]));
  assert.deepEqual(state.findings(), []);
});

test("the same finding with another start link needs a new approval", () => {
  const starting = (start: string) => found("shop@example.com", start.length, { plan: { ...plan(), start } });
  state.record("inbox", [starting("https://www.example.com/a")]);
  const shown = planHash(first().plan);
  state.record("inbox", [starting("https://www.example.com/delete-account")]);
  assert.throws(() => state.approve(first().id, shown), /plan changed/);
  assert.deepEqual(state.jobs(), []);
});

test("a job reads the finding as it was at the approval, whatever a later search finds", () => {
  state.record("inbox", [found("shop@example.com")]);
  const job = approveFirst();
  state.record("inbox", [
    found("shop@example.com", start, { company: "Another", facts: { count: 99 }, plan: plan("Else") }),
  ]);
  const { company, facts, plan: approved } = state.approvedFinding(job) ?? {};
  assert.deepEqual([company, facts, approved], ["Example Shop", { count: 12 }, plan()]);
  assert.equal(first().company, "Another");
  const search = plan("Search");
  state.approveScan("inbox", search, planHash(search));
  assert.equal(state.approvedFinding(state.startScan("inbox", search)), undefined);
});

test("a search takes a finding off the list once its deadline has passed", () => {
  const due = (deadline: number) => found("case", start, { facts: { deadline } });
  state.record("settlement", [due(start + day)]);
  state.record("inbox", [found("mail", start, { company: "Mail" })]);
  clock = start + day;
  state.record("settlement", []);
  assert.deepEqual(new Set(state.findings().map(({ status }) => status)), new Set(["open"]));
  clock += 1;
  state.record("inbox", []);
  assert.equal(state.findings().filter(({ status }) => status === "gone").length, 0);
  state.record("settlement", []);
  assert.deepEqual(
    state
      .findings()
      .map(({ kind, status }) => [kind, status])
      .sort(),
    [
      ["inbox", "open"],
      ["settlement", "gone"],
    ],
  );
});

test("a claim under way stays on the list after its deadline, and leaves once it failed", () => {
  state.record("settlement", [found("case", start, { facts: { deadline: start + 1 } })]);
  const { id } = approveFirst();
  clock += 2;
  state.record("settlement", []);
  assert.equal(first().status, "open");
  state.claim(3);
  state.record("settlement", []);
  assert.equal(first().status, "open");
  state.finish(id, { status: "failed", summary: "It broke" });
  state.record("settlement", []);
  assert.equal(first().status, "gone");
});

test("a new fact joins the ones that a finding has", () => {
  const old = { deadline: start + day, listed: ["a"] };
  state.record("settlement", [found("case", start, { facts: old })]);
  state.record("settlement", [], [], [{ key: "case", facts: { listed: ["a", "b"] } }]);
  assert.deepEqual(first().facts, { ...old, listed: ["a", "b"] });
});

test("an address that a job leaves to the person is saved as asked together with the job's steps", () => {
  state.record("inbox", [found("shop")]);
  const { id } = approveFirst();
  state.claim(1);
  state.finish(id, {
    status: "needs-person",
    summary: "",
    steps: [{ reason: "Ask" }],
    asked: ["a@example.com"],
  });
  assert.deepEqual([[...state.asked().keys()], state.steps().length], [["a@example.com"], 1]);
  assert.throws(
    () => state.finish(id, { status: "done", summary: "", asked: ["b@example.com"] }),
    /not running/,
  );
  assert.deepEqual([...state.asked().keys()], ["a@example.com"]);
});

test("each address keeps the last time it was asked, whatever its letter case", () => {
  state.noteAsked("PRIVACY@example.com", start);
  state.noteAsked("privacy@example.com", start - day);
  state.noteAsked("legal@example.org");
  assert.deepEqual([...state.asked()].sort(), [
    ["legal@example.org", clock],
    ["privacy@example.com", start],
  ]);
});
