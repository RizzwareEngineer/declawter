import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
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

test("a dismissed finding stays dismissed after a new search", () => {
  state.record("inbox", [found("shop@example.com")]);
  state.dismiss(first().id);
  state.record("inbox", [found("shop@example.com", start + 30 * day)]);
  assert.equal(first().status, "dismissed");
  assert.throws(approveFirst, /not open/);
  state.restore(first().id);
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

test("a search runs only while its approval matches, and only once at a time", () => {
  const search = plan("Look for marketing mail");
  assert.throws(() => state.startScan("inbox", search), /not approved/);
  state.approveScan("inbox", search, planHash(search));
  assert.equal(state.startScan("inbox", search).id, state.startScan("inbox", search).id);
  const wider: Plan = { ...search, openings: [{ type: "gmail-read" }] };
  assert.equal(state.isScanApproved("inbox", wider), false);
  assert.throws(() => state.startScan("inbox", wider), /not approved/);
});

test("a job that was cut off by a stop is failed after a restart, and can be approved again", () => {
  state.record("inbox", [found("shop@example.com")]);
  approveFirst();
  state.claim(3);
  state.close();
  state = openState(file, () => clock);
  assert.equal(state.stopRunning(), 1);
  assert.equal(state.jobs()[0]?.status, "failed");
  assert.equal(approveFirst().status, "waiting");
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
  assert.equal(state.activity().length, 2);
});
