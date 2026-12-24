import assert from "node:assert/strict";
import { test } from "node:test";
import type { FindingView, PlanView } from "../contract.ts";
import {
  approvalsFor,
  askWords,
  emptyWords,
  headline,
  linkWords,
  marksOf,
  money,
  planWords,
  problemWords,
  reachWords,
  rowText,
  searchWords,
  startWords,
  when,
} from "./words.ts";

const now = new Date(2026, 11, 23, 15, 0).getTime();
const day = 24 * 60 * 60_000;
const plan = (more: Partial<PlanView> = {}): PlanView => ({
  hash: "a".repeat(64),
  title: "Cancel Acme on acme.example.com",
  steps: ["Sign in", "Cancel"],
  opens: [{ type: "use-site", site: "acme.example.com" }],
  details: ["email"],
  ...more,
});
const finding = (more: Partial<FindingView> = {}): FindingView => ({
  id: "a",
  kind: "subscription",
  company: "Acme",
  title: "$14.99 a month",
  facts: {},
  plan: plan(),
  seenAt: 0,
  status: "open",
  cameBack: false,
  ...more,
});
const job = {
  id: "j",
  kind: "subscription" as const,
  title: "Job",
  summary: "The page did not load",
  createdAt: now,
  proven: true,
  closed: true,
  hasPicture: false,
  allowed: 0,
  blocked: 0,
};

test("an amount shows its currency, and an unknown currency never breaks the page", () => {
  assert.equal(money({ amount: 1284.7, currency: "USD" }), "$1,284.70");
  assert.equal(money({ amount: 95.88, currency: "EUR" }), "€95.88");
  assert.equal(money({ amount: 1200, currency: "JPY" }), "¥1,200");
  assert.equal(money({ amount: 5, currency: "??" }), "5.00 ??");
});

test("a time reads as today, yesterday or a date", () => {
  assert.equal(when(new Date(2026, 11, 23, 9, 5).getTime(), now), "today at 9:05 AM");
  assert.equal(when(new Date(2026, 11, 22, 23, 59).getTime(), now), "yesterday at 11:59 PM");
  assert.equal(when(new Date(2026, 11, 3, 9, 0).getTime(), now), "on December 3");
  assert.equal(when(new Date(2025, 11, 3, 9, 0).getTime(), now), "on December 3, 2025");
});

test("a row says what happens to it, with the reason of a failure and a refusal", () => {
  assert.equal(rowText(finding()), "$14.99 a month");
  assert.equal(rowText(finding({ job: { ...job, status: "waiting" } })), "Waiting for its turn");
  assert.equal(rowText(finding({ job: { ...job, status: "running" } })), "Working on it now");
  assert.equal(
    rowText(finding({ job: { ...job, status: "failed" } })),
    "This did not work. The page did not load",
  );
  assert.equal(
    rowText(finding({ job: { ...job, status: "needs-person" } })),
    "Your turn. The page did not load",
  );
  assert.equal(
    rowText(finding({ job: { ...job, status: "failed" } }), "The plan changed"),
    "The plan changed",
  );
  assert.equal(
    rowText(finding({ status: "gone", job: { ...job, status: "done", summary: "Cancelled" } }), "Old"),
    "Cancelled",
  );
});

test("marks name the facts that call for a decision", () => {
  const facts = { complaint: "Hello", price: 15, priceBefore: 12, trialEnds: now + 2 * day, currency: "USD" };
  assert.deepEqual(marksOf(finding({ cameBack: true, facts }), now), [
    "Charged after you cancelled",
    "Came back",
    "Price went up",
    "Trial ends in 2 days",
  ]);
  assert.deepEqual(marksOf(finding({ facts: { trialEnds: now + 40 * day } }), now), []);
  assert.deepEqual(marksOf(finding({ facts: { trialEnds: now - 2 * day } }), now), ["Trial is over"]);
  assert.deepEqual(marksOf(finding({ facts: { trialEnds: new Date(2026, 11, 23).getTime() } }), now), [
    "Trial ends today",
  ]);
});

test("a plan names every opening, each detail with the sites that get it, and the login", () => {
  const words = planWords(
    plan({
      opens: [
        { type: "use-site", site: "acme.example.com" },
        { type: "read-site", site: "help.example.com" },
        { type: "one-request", site: "mail.example.com" },
        { type: "gmail-read" },
        { type: "gmail-trash", messages: 1 },
      ],
      details: ["full name", "email", "zip code"],
      login: "acme.example.com",
    }),
    ["email"],
  );
  assert.deepEqual(words, {
    opens: [
      "acme.example.com, to read it and fill in forms",
      "help.example.com, only to read",
      "mail.example.com, for one single request",
      "Your Gmail, only to read",
      "Your Gmail, only to move 1 email to the trash",
    ],
    sends:
      "Your full name, email and zip code, only to acme.example.com and help.example.com. Also the sender's own link, which can hold your email address",
    login: "Your saved login, only on acme.example.com",
    missing: "You have not filled in your full name and zip code, so this may stop halfway",
  });
});

test("a plan that sends mail counts the addresses, and says who gets the details", () => {
  const words = planWords(
    plan({
      opens: [{ type: "gmail-read" }, { type: "gmail-send", to: Array(100).fill("Ledger (a@example.com)") }],
      details: ["full name", "email"],
    }),
    ["full name", "email"],
  );
  assert.deepEqual(words.opens, [
    "Your Gmail, only to read",
    "Your Gmail, only to send 1 email to each of 100 addresses",
  ]);
  assert.equal(words.sends, "Your full name and email, only to the 100 addresses on this list");
  const one = planWords(plan({ opens: [{ type: "gmail-send", to: ["Ledger (a@example.com)"] }] }), ["email"]);
  assert.equal(one.sends, "Your email, only to the 1 address on this list");
});

test("a plan that reads one file shows its whole address", () => {
  const address = "https://register.example.org/list.csv";
  const opens = [{ type: "read-file" as const, site: "register.example.org", address }];
  const words = planWords(plan({ opens, details: [] }), []);
  assert.deepEqual(words.opens, [`${address}, only to read this file`]);
  assert.equal(words.sends, "None of your details");
});

test("a plan that opens nothing says so", () => {
  assert.deepEqual(planWords(plan({ opens: [], details: [] }), []), {
    opens: ["Nothing"],
    sends: "None of your details",
    login: "No saved login",
    missing: "",
  });
});

test("the summary counts each site once and keeps mail apart", () => {
  const plans = [
    plan(),
    plan({
      opens: [
        { type: "use-site", site: "acme.example.com" },
        { type: "gmail-trash", messages: 3 },
      ],
    }),
    plan({ opens: [{ type: "one-request", site: "b.example.com" }], details: [] }),
  ];
  assert.equal(
    reachWords(plans),
    "DeClawter opens 2 sites and your Gmail, and may send your email and the sender's own link, which can hold your email address.",
  );
  assert.equal(
    reachWords([plan({ opens: [], details: [] })]),
    "DeClawter opens no site and sends none of your details.",
  );
});

test("the shown hash is sent, and a plan with an open statement stays behind", () => {
  const shown = [
    { id: "a", plan: plan({ hash: "1".repeat(64) }) },
    { id: "b", plan: plan({ hash: "2".repeat(64), confirm: "I bought this" }) },
    { id: "c", plan: plan({ hash: "3".repeat(64), confirm: "I live there" }) },
  ];
  assert.deepEqual(approvalsFor(shown, new Set(["c"])), [
    { id: "a", hash: "1".repeat(64), confirmed: false },
    { id: "c", hash: "3".repeat(64), confirmed: true },
  ]);
});

test("a link says where it goes", () => {
  assert.equal(linkWords("https://acme.example.com/a"), "Open acme.example.com");
  assert.equal(linkWords("mailto:leave@example.com"), "Open the email");
});

test("the headline tells the truth about an empty list", () => {
  const none = { open: 0, underWay: 0, steps: 0, gone: 0, searching: false, searches: 1 };
  assert.equal(headline({ ...none, open: 1 }), "1 thing to decide.");
  assert.equal(headline({ ...none, open: 23, underWay: 2 }), "23 things to decide.");
  assert.equal(headline({ ...none, underWay: 2, steps: 1 }), "Working on the last 2.");
  assert.equal(headline({ ...none, steps: 1 }), "Only your part is left.");
  assert.equal(headline({ ...none, searching: true }), "Searching.");
  assert.equal(headline({ ...none, gone: 4 }), "Nothing left on the list.");
  assert.equal(headline(none), "Nothing on the list.");
  assert.equal(headline({ ...none, searches: 0 }), "No search is on yet.");
});

test("a search says when it ran and what came of it, also when nothing is open", () => {
  const search = { kind: "inbox" as const, title: "Marketing mail", plan: plan(), approved: true };
  const last = { ...job, createdAt: now, endedAt: now, summary: "Found 8", status: "done" as const };
  const cases: [Parameters<typeof searchWords>[0], string, string][] = [
    [
      { ...search, approved: false, last },
      "The daily search is off.",
      "DeClawter does not look for these yet.",
    ],
    [search, "The search starts in a moment.", "The search starts in a moment."],
    [
      { ...search, last: { ...last, status: "running" } },
      "Searching now.",
      "Searching now. What it finds shows up here.",
    ],
    [
      { ...search, last },
      "Searched today at 3:00 PM. Found 8.",
      "Nothing open. Searched today at 3:00 PM, and again every day.",
    ],
    [
      { ...search, last: { ...last, status: "failed", summary: "Gmail answered 500" } },
      "The search failed today at 3:00 PM. Gmail answered 500.",
      "The search failed today at 3:00 PM. Gmail answered 500.",
    ],
  ];
  for (const [subject, words, empty] of cases) {
    assert.equal(searchWords(subject, now), words);
    assert.equal(emptyWords(subject, now), empty);
  }
});

test("the question says whether the yes removes things or files claims", () => {
  const gym = { kind: "subscription" as const, company: "Gym", plan: plan() };
  const filter = { kind: "settlement" as const, company: "Filters", plan: plan() };
  const byHand = { ...filter, plan: plan({ opens: [] }) };
  const said = (...findings: (typeof gym | typeof filter)[]) => {
    const { title, one, yes } = askWords(findings);
    return [title, one, yes(1)];
  };
  assert.deepEqual(said(gym), ["Get rid of Gym?", "Get rid of this one", "Yes, do this"]);
  assert.deepEqual(said(filter), ["File a claim for Filters?", "File this claim", "Yes, file it"]);
  assert.deepEqual(said(gym, gym), ["Get rid of these 2?", "Get rid of these 2", "Yes, get rid of 1"]);
  assert.deepEqual(said(filter, filter), ["Claim these 2?", "Claim these 2", "Yes, claim 1"]);
  assert.deepEqual(said(gym, filter), ["Do these 2?", "Do these 2", "Yes, do 1"]);
  const show = ["Show me what to do", "Yes, show me what to do"];
  assert.deepEqual(said(byHand), ["Do your part for Filters?", ...show]);
  assert.deepEqual(said(byHand, byHand), ["Do your part for these 2?", ...show]);
  assert.deepEqual(said(filter, byHand), ["Do these 2?", "Do these 2", "Yes, do 1"]);
});

test("a class action says when it closes only near the end", () => {
  const marks = (days: number) => marksOf(finding({ facts: { deadline: now + days * day } }), now);
  assert.deepEqual([marks(3), marks(30), marks(0)], [["Closes in 3 days"], [], ["Closes today"]]);
});

test("a request with the sender's own link shows the whole address and what it can hold", () => {
  const address = "https://mail.example.com/out?email=me%40example.com";
  const request = plan({
    opens: [{ type: "one-request", site: "mail.example.com", address }],
    details: [],
  });
  const words = planWords(request, []);
  assert.deepEqual(words.opens, [`${address}, for one single request`]);
  assert.equal(words.sends, "The sender's own link, which can hold your email address");
  assert.equal(
    reachWords([request]),
    "DeClawter opens 1 site, and may send the sender's own link, which can hold your email address.",
  );
});

test("the start of the work shows when it is more than the site", () => {
  for (const start of [undefined, "https://acme.example.com/", "https://acme.example.com"])
    assert.equal(startWords(plan(start ? { start } : {})), "", start);
  for (const start of [
    "https://acme.example.com/delete-account",
    "https://acme.example.com/?u=1",
    "https://acme.example.com/#leave",
    "mailto:out@example.com",
  ])
    assert.equal(startWords(plan({ start })), start);
});

test("a newsletter is marked, and a broker that is due again does not claim that it came back", () => {
  assert.deepEqual(marksOf(finding({ kind: "inbox", facts: { kind: "newsletter" } }), now), ["Newsletter"]);
  assert.deepEqual(marksOf(finding({ kind: "inbox", facts: { kind: "marketing" } }), now), []);
  assert.deepEqual(marksOf(finding({ kind: "broker", cameBack: true }), now), ["Time to ask again"]);
});

test("a lost connection is told in plain words, and any other problem as it is", () => {
  const lost = "DeClawter does not answer. Check that OpenClaw runs, then try again";
  for (const message of [
    "Failed to fetch",
    "NetworkError when attempting to fetch resource.",
    "Load failed",
    "gateway not connected",
    "gateway closed (1006): ",
    "gateway client stopped",
  ])
    assert.equal(problemWords(new TypeError(message)), lost, message);
  assert.equal(problemWords(new Error("The picture failed to load")), "The picture failed to load");
  assert.equal(problemWords("odd"), "odd");
});

test("a finding that left without a finished job is not called done", () => {
  const failed = finding({ status: "gone", job: { ...job, status: "failed" } });
  assert.equal(rowText(finding({ status: "gone" })), "Not on offer any more");
  assert.equal(rowText(failed), "Not on offer any more");
});
