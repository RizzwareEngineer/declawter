import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { planHash } from "../core/plan.ts";
import { openState, type State } from "../core/state.ts";
import type { Details, Plan } from "../core/types.ts";
import { createViews, viewPlan } from "./views.ts";

const start = Date.UTC(2026, 11, 1);
const plan: Plan = {
  title: "Unsubscribe from Example Shop and trash 2 emails",
  steps: ["Send one unsubscribe request"],
  openings: [
    { type: "use-site", site: "www.example.com" },
    { type: "gmail-trash", messages: ["aaaa000000000001", "aaaa000000000002"] },
  ],
  details: ["email"],
  confirm: "I bought this",
};
const search: Plan = {
  title: "Look in your mail",
  steps: [],
  openings: [{ type: "gmail-read" }],
  details: [],
};

let folder = "";
let state: State;
let details: Details = {};
let pictures: string[] = [];

const views = () =>
  createViews({
    state,
    features: [
      { kind: "inbox", title: "Marketing mail", scan: { plan: search, find: async () => [] }, remove: fail },
      { kind: "broker", title: "Data brokers", remove: fail },
    ],
    details: () => details,
    hasPicture: (jobId) => pictures.includes(jobId),
  });
const fail = async () => ({ status: "failed" as const, summary: "" });

const runOne = () => {
  state.record("inbox", [
    {
      key: "shop@example.com",
      company: "Example Shop",
      title: "2 mails",
      facts: { emails: 2 },
      plan,
      seenAt: start,
    },
  ]);
  const [finding] = state.findings();
  assert.ok(finding);
  const { id } = state.approve(finding.id, planHash(plan), true);
  assert.equal(state.claim(1)?.id, id);
  return { findingId: finding.id, jobId: id };
};

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "declawter-views-"));
  state = openState(join(folder, "state.sqlite"), () => start);
  details = {};
  pictures = [];
});
afterEach(() => {
  state.close();
  rmSync(folder, { recursive: true, force: true });
});

test("the overview names the known details and never shows their values", () => {
  details = { email: ["marisol@example.com"], city: ["Millbrook"] };
  const { knownDetails } = views().overview();
  assert.deepEqual(knownDetails.toSorted(), ["city", "email"]);
  assert.doesNotMatch(JSON.stringify(views().overview()), /marisol|Millbrook/);
});

test("only features that search are listed as searches, with their approval and last run", () => {
  assert.deepEqual(
    views()
      .overview()
      .searches.map(({ kind, approved, last }) => [kind, approved, last]),
    [["inbox", false, undefined]],
  );
  state.approveScan("inbox", search, planHash(search));
  const { id } = state.startScan("inbox", search);
  const [shown] = views().overview().searches;
  assert.equal(shown?.approved, true);
  assert.equal(shown?.last?.id, id);
});

test("a finding shows its plan with the hash to approve, and counts mails without naming them", () => {
  const { findingId, jobId } = runOne();
  const [finding] = views().findings();
  assert.equal(finding?.id, findingId);
  assert.deepEqual(finding?.plan, {
    hash: planHash(plan),
    title: plan.title,
    steps: plan.steps,
    opens: [
      { type: "use-site", site: "www.example.com" },
      { type: "gmail-trash", messages: 2 },
    ],
    details: ["email"],
    confirm: "I bought this",
  });
  assert.equal(finding?.job?.id, jobId);
  assert.equal(finding?.job?.status, "running");
});

test("a plan that sends mail shows its text and who gets it, and a file shows its address", () => {
  const openings: Plan["openings"] = [
    {
      type: "gmail-send",
      to: [
        { name: "Ledger", address: "a@example.com" },
        { name: "Archive", address: "b@example.com" },
      ],
      subject: "Request",
      text: "Hello",
    },
    { type: "read-file", site: "register.example.org", path: "/list.csv" },
  ];
  state.record("broker", [
    { key: "k", company: "Brokers", title: "t", facts: {}, plan: { ...plan, openings }, seenAt: start },
  ]);
  assert.deepEqual(views().findings()[0]?.plan.opens, [
    {
      type: "gmail-send",
      to: ["Ledger (a@example.com)", "Archive (b@example.com)"],
      letter: "Subject: Request\n\nHello",
    },
    { type: "read-file", site: "register.example.org", address: "https://register.example.org/list.csv" },
  ]);
});

test("a plan with a login shows the site of the login and never its name", () => {
  const shown = viewPlan({ ...plan, login: { name: "login-1", site: "www.example.com" } });
  assert.equal(shown.login, "www.example.com");
  assert.doesNotMatch(JSON.stringify(shown), /login-1/);
});

for (const [prover, closed, seals] of [
  ["exceeds", false, [false, false]],
  ["exceeds", true, [false, true]],
  ["within_boundary", false, [true, false]],
  ["within_boundary", true, [true, true]],
] as const) {
  test(`a job with the proof "${prover}" and closed "${closed}" shows exactly that`, () => {
    const { jobId } = runOne();
    const shown = () =>
      views()
        .jobs()
        .map((job) => [job.proven, job.closed]);
    assert.deepEqual(shown(), [[false, false]]);
    state.finish(jobId, { status: "failed", summary: "", proof: { prover, closed } });
    assert.deepEqual(shown(), [[...seals]]);
  });
}

test("a job shows its proof, its picture and how much was allowed and blocked", () => {
  const { jobId } = runOne();
  assert.deepEqual(
    views()
      .jobs()
      .map(({ proven, closed, hasPicture, allowed, blocked }) => [
        proven,
        closed,
        hasPicture,
        allowed,
        blocked,
      ]),
    [[false, false, false, 0, 0]],
  );
  pictures = [jobId];
  const entry = { at: start, method: "GET", target: "www.example.com/", reason: "" };
  state.addActivity(jobId, [
    { ...entry, verdict: "allowed" },
    { ...entry, verdict: "allowed", at: start + 1 },
    { ...entry, verdict: "blocked", target: "ads.example.org" },
  ]);
  state.finish(jobId, {
    status: "done",
    summary: "Out",
    proof: { prover: "within_boundary", closed: true },
  });
  assert.deepEqual(
    views()
      .jobs()
      .map(({ proven, closed, hasPicture, allowed, blocked }) => [
        proven,
        closed,
        hasPicture,
        allowed,
        blocked,
      ]),
    [[true, true, true, 2, 1]],
  );
  assert.deepEqual(views().activity(jobId).at(-1), { ...entry, at: start + 1, verdict: "allowed" });
  assert.deepEqual(views().activity("another job"), []);
});

test("a plan shows the whole address of its request and the link where the work starts", () => {
  const request = { type: "one-request", site: "mail.example.com", path: "/out", body: "" } as const;
  const start = "https://www.example.com/leave?u=1";
  const shown = (query: string) => viewPlan({ ...plan, openings: [{ ...request, query }], start });
  assert.deepEqual(shown("email=me%40example.com").opens, [
    {
      type: "one-request",
      site: "mail.example.com",
      address: "https://mail.example.com/out?email=me%40example.com",
    },
  ]);
  assert.equal(shown("").opens[0]?.address, "https://mail.example.com/out");
  assert.equal(shown("").start, start);
});

test("a finding shows its newest job", () => {
  const { findingId, jobId } = runOne();
  state.finish(jobId, { status: "failed", summary: "It broke" });
  const second = state.approve(findingId, planHash(plan), true);
  assert.equal(views().findings()[0]?.job?.id, second.id);
});

test("a job says when part of its record is missing", () => {
  const { jobId } = runOne();
  assert.equal(views().jobs()[0]?.partRecord, undefined);
  state.finish(jobId, { status: "done", summary: "Out", proof: { partRecord: true } });
  assert.equal(views().jobs()[0]?.partRecord, true);
});

test("a covered detail is named in plain words", () => {
  const { jobId } = runOne();
  state.finish(jobId, {
    status: "needs-person",
    summary: "They wrote to {{email}}",
    steps: [{ reason: "Tell them your code, {{first name}}" }],
  });
  assert.equal(views().jobs()[0]?.summary, "They wrote to your email");
  assert.equal(views().steps()[0]?.reason, "Tell them your code, your first name");
});

test("no text of a finding, a plan or the record shows a name in double braces, and the hash stays", () => {
  const covered: Plan = {
    ...plan,
    title: "Claim for {{full name}}",
    steps: ["Send it from {{email}}"],
    confirm: "I live in {{city}}, {{state}}",
  };
  state.record("settlement", [
    {
      key: "case",
      company: "Shop of {{first name}}",
      title: "Up to $5 for {{state}}",
      facts: { why: "You bought it in {{city}}", evidence: [{ subject: "Hello {{first name}}", at: 1 }] },
      plan: covered,
      seenAt: start,
    },
  ]);
  const [subject] = state.findings();
  assert.ok(subject);
  const { id } = state.approve(subject.id, planHash(covered), true);
  state.addActivity(id, [
    {
      at: start,
      verdict: "allowed",
      method: "GET",
      target: "lamps.example.com/u?email={{email}}",
      reason: "",
    },
  ]);
  const [shown] = views().findings();
  assert.equal(shown?.plan.hash, planHash(covered));
  assert.equal(shown?.plan.confirm, "I live in your city, your state");
  assert.deepEqual(shown?.facts, {
    why: "You bought it in your city",
    evidence: [{ subject: "Hello your first name", at: 1 }],
  });
  assert.equal(views().activity(id)[0]?.target, "lamps.example.com/u?email=your email");
  assert.equal(views().jobs()[0]?.title, "Claim for your full name");
  state.claim(1);
  state.finish(id, { status: "needs-person", summary: "", steps: [{ reason: "Call them" }] });
  assert.equal(views().steps()[0]?.company, "Shop of your first name");
  const all = [views().overview(), views().findings(), views().steps(), views().jobs(), views().activity(id)];
  assert.doesNotMatch(JSON.stringify(all), /\{\{/);
});

test("a step names its company, and a link that is not web or mail is left out", () => {
  const { jobId } = runOne();
  state.finish(jobId, {
    status: "needs-person",
    summary: "A code is needed",
    steps: [
      { reason: "Type the code", link: "https://www.example.com/code" },
      { reason: "Write to them", link: "mailto:help@example.com" },
      { reason: "Open this", link: "javascript:alert(1)" },
      { reason: "Call them" },
    ],
  });
  assert.deepEqual(
    views()
      .steps()
      .map(({ company, reason, link }) => [company, reason, link]),
    [
      ["Example Shop", "Type the code", "https://www.example.com/code"],
      ["Example Shop", "Write to them", "mailto:help@example.com"],
      ["Example Shop", "Open this", undefined],
      ["Example Shop", "Call them", undefined],
    ],
  );
});
