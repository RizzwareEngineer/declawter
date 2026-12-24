import assert from "node:assert/strict";
import { test } from "node:test";
import type { FindingView, JobView } from "../contract.ts";
import {
  arrange,
  canChoose,
  cancelled,
  isFirstVisit,
  onList,
  readFacts,
  removed,
  sectionsOf,
  standing,
  stateOf,
  yearlyOf,
} from "./list.ts";

const plan = { hash: "a".repeat(64), title: "Plan", steps: [], opens: [], details: [] };
const finding = (id: string, more: Partial<FindingView> = {}): FindingView => ({
  id,
  kind: "subscription",
  company: id,
  title: "",
  facts: {},
  plan,
  seenAt: 0,
  status: "open",
  cameBack: false,
  ...more,
});
const job = (status: JobView["status"], more: Partial<JobView> = {}): JobView => ({
  id: `job-${status}`,
  kind: "subscription",
  title: "Job",
  status,
  summary: "",
  createdAt: 0,
  proven: false,
  closed: false,
  hasPicture: false,
  allowed: 0,
  blocked: 0,
  ...more,
});
const ids = (findings: FindingView[]) => findings.map(({ id }) => id);
const usd = (yearly: number, more = {}) => ({ yearly, price: yearly / 12, currency: "USD", ...more });

test("money comes first, and a charge after a cancellation before all", () => {
  const all = [
    finding("few mails", { facts: { emails: 2 } }),
    finding("cheap", { facts: usd(12) }),
    finding("many mails", { facts: { emails: 90 } }),
    finding("charged again", { facts: usd(6, { complaint: "Hello" }) }),
    finding("dear", { facts: usd(600) }),
    finding("one price", { facts: { price: 40, currency: "USD" } }),
  ];
  assert.deepEqual(ids(arrange([], all)), [
    "charged again",
    "dear",
    "one price",
    "cheap",
    "many mails",
    "few mails",
  ]);
});

test("rows keep their place when an update changes their value, and new rows go in by value", () => {
  const before = ["b", "a"];
  const all = [
    finding("a", { facts: usd(500) }),
    finding("b", { facts: usd(10) }),
    finding("new", { facts: usd(100) }),
  ];
  assert.deepEqual(ids(arrange(before, all)), ["new", "b", "a"]);
  assert.deepEqual(ids(arrange(["a", "b"], all)), ["a", "new", "b"]);
});

test("a section stands for each kind that has a search or a finding, subscriptions first", () => {
  const search = { kind: "inbox" as const, title: "Marketing mail", plan, approved: true };
  const sections = sectionsOf([search], [finding("a"), finding("b", { kind: "broker" })]);
  assert.deepEqual(
    sections.map(({ kind, title, findings }) => [kind, title, ids(findings)]),
    [
      ["subscription", "Subscriptions", ["a"]],
      ["broker", "Data brokers", ["b"]],
      ["inbox", "Marketing mail", []],
    ],
  );
});

test("yearly sums stay apart per currency and count only what has a yearly price", () => {
  const { sums, without } = yearlyOf([
    finding("a", { facts: usd(119.88) }),
    finding("b", { facts: usd(0.1) }),
    finding("c", { facts: usd(0.2) }),
    finding("d", { facts: { yearly: 95.88, currency: "EUR" } }),
    finding("e", { facts: { price: 5, currency: "USD" } }),
    finding("f", { facts: { yearly: "900", currency: "USD" } }),
    finding("g", { facts: { yearly: 900 } }),
  ]);
  assert.deepEqual(sums, [
    { currency: "USD", amount: 120.18 },
    { currency: "EUR", amount: 95.88 },
  ]);
  assert.equal(without, 3);
});

test("a trial counts in no sum, whether its end or its later price is known or not", () => {
  const all = [
    finding("paid", { facts: usd(120) }),
    finding("paid after a trial", { facts: usd(60, { trialEnds: 5, lastCharge: 9 }) }),
    finding("trial", { facts: usd(99, { trialEnds: 5 }) }),
    finding("trial without a price", { facts: { trialEnds: 5 } }),
    finding("trial without an end", { title: "Trial, then $99.00 a year", facts: usd(99) }),
  ];
  assert.deepEqual(yearlyOf(all), { sums: [{ currency: "USD", amount: 180 }], without: 0 });
});

test("only a subscription that is gone after a finished job counts as cancelled", () => {
  const all = [
    finding("gone", { status: "gone", facts: usd(100), job: job("done") }),
    finding("open", { facts: usd(200) }),
    finding("kept", { status: "dismissed", facts: usd(300) }),
    finding("mail", { status: "gone", kind: "inbox", facts: usd(400), job: job("done") }),
    finding("over", { status: "gone", facts: usd(500) }),
    finding("over after a failure", { status: "gone", facts: usd(600), job: job("failed") }),
  ];
  assert.deepEqual(ids(cancelled(all)), ["gone"]);
  assert.deepEqual(ids(removed(all)), ["gone", "mail"]);
});

test("a finding can be chosen when it is open and no job works on it", () => {
  const cases: [Partial<FindingView>, string, boolean][] = [
    [{}, "open", true],
    [{ job: job("waiting") }, "waiting", false],
    [{ job: job("running") }, "running", false],
    [{ job: job("needs-person") }, "needs-person", false],
    [{ job: job("failed") }, "failed", true],
    [{ job: job("done"), cameBack: true }, "open", true],
    [{ job: job("done"), status: "gone" }, "gone", false],
    [{ status: "dismissed" }, "kept", false],
  ];
  for (const [more, state, choosable] of cases) {
    const subject = finding("a", more);
    assert.equal(stateOf(subject), state);
    assert.equal(canChoose(subject), choosable);
  }
});

test("a gone finding stays on the list only when this visit saw it open", () => {
  const all = [
    finding("open"),
    finding("seen", { status: "gone" }),
    finding("old", { status: "gone" }),
    finding("kept", { status: "dismissed" }),
  ];
  assert.deepEqual(ids(onList(all, new Set(["open", "seen", "kept"]), 0)), ["open", "seen"]);
});

test("facts of the wrong type are left out", () => {
  const facts = readFacts({
    price: "14.99",
    currency: "dollars",
    trialEnds: null,
    subjects: ["One", 2, "Three"],
    proof: [{ subject: "Receipt", at: 5 }, { subject: 1 }, null],
    sources: "one.example.org",
    question: 7,
    lasts: { a: 1 },
  });
  assert.deepEqual(facts, {
    sources: [],
    subjects: ["One", "Three"],
    proof: [{ subject: "Receipt", at: 5 }],
    notes: [],
  });
});

test("a fact that the page has a name for becomes a note, and an empty or unknown one does not", () => {
  const { notes } = readFacts({ phone: "(555) 010-4477", lasts: "5 years", limit: "", takes: 3, shoes: "9" });
  assert.deepEqual(notes, [
    { label: "Lasts", text: "5 years" },
    { label: "Phone", text: "(555) 010-4477" },
  ]);
});

test("the start shows until a search is on or there is something to see", () => {
  const search = { kind: "inbox" as const, title: "", plan, approved: false };
  const empty = { knownDetails: [], searches: [search], findings: [], steps: [], jobs: [] };
  assert.equal(isFirstVisit(empty), true);
  assert.equal(isFirstVisit({ ...empty, searches: [{ ...search, approved: true }] }), false);
  assert.equal(isFirstVisit({ ...empty, findings: [finding("a")] }), false);
});

test("class actions stand by their deadline, the ones for few people last, with their question and sources", () => {
  const early = finding("early", { kind: "settlement", facts: { deadline: 10 } });
  const late = finding("late", { kind: "settlement", facts: { deadline: 20 }, seenAt: 5 });
  const narrow = finding("narrow", { kind: "settlement", facts: { deadline: 5, reach: "narrow" } });
  assert.deepEqual(ids(arrange([], [narrow, late, early])), ["early", "late", "narrow"]);
  const sources = ["one.example.org", "two.example.org"];
  const caseUrl = "https://cases.example.org/one";
  assert.deepEqual(readFacts({ deadline: 10, question: "Did you buy one?", sources, caseUrl }), {
    deadline: 10,
    question: "Did you buy one?",
    sources,
    caseUrl,
    subjects: [],
    proof: [],
    notes: [],
  });
});

test("a passed deadline takes a class action off the list, and the last day still counts", () => {
  const now = new Date(2026, 11, 23, 15, 0).getTime();
  const due = (id: string, day: number, more: Partial<FindingView> = {}) =>
    finding(id, { kind: "settlement", facts: { deadline: new Date(2026, 11, day, 9).getTime() }, ...more });
  const all = [
    due("today", 23),
    due("yesterday", 22),
    due("failed", 22, { job: job("failed") }),
    due("your turn", 22, { job: job("needs-person") }),
  ];
  assert.deepEqual(ids(onList(all, new Set(), now)), ["today", "your turn"]);
});

test("a refusal stands until the finding has a newer job", () => {
  const refusal = { reason: "Not started", jobId: "job-failed" };
  assert.equal(standing(refusal, finding("a", { job: job("failed") })), "Not started");
  assert.equal(standing(refusal, finding("a", { job: job("failed", { id: "newer" }) })), undefined);
  assert.equal(standing({ ...refusal, jobId: undefined }, finding("a")), "Not started");
  assert.equal(standing(undefined, finding("a")), undefined);
});
