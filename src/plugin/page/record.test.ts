import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActivityView, JobView } from "../contract.ts";
import { countWords, recordOf, sealsOf } from "./record.ts";

const job = (more: Partial<JobView> = {}): JobView => ({
  id: "a",
  kind: "inbox",
  title: "Job",
  status: "done",
  summary: "",
  createdAt: 1,
  endedAt: 2,
  proven: true,
  closed: true,
  hasPicture: false,
  allowed: 0,
  blocked: 0,
  ...more,
});
const entry = (more: Partial<ActivityView> = {}): ActivityView => ({
  at: 1,
  verdict: "allowed",
  method: "GET",
  target: "acme.example.com/one",
  reason: "",
  ...more,
});

test("the places of a job stand once each, the blocked ones last", () => {
  const blocked = {
    verdict: "blocked" as const,
    target: "ads.example.net/x",
    reason: "The site is not approved",
  };
  const { places, requests } = recordOf(job(), [
    entry({ at: 4, ...blocked }),
    entry({ at: 5 }),
    entry({ at: 3, target: "acme.example.com/two", method: "POST" }),
    entry({ at: 6, ...blocked }),
  ]);
  assert.deepEqual(places, [
    { host: "acme.example.com", verdict: "allowed", reason: "", count: 2 },
    { host: "ads.example.net", verdict: "blocked", reason: "The site is not approved", count: 2 },
  ]);
  assert.deepEqual(
    requests.map(({ at }) => at),
    [3, 4, 5, 6],
  );
});

test("the same site can be allowed and blocked, each with its own line", () => {
  const { places } = recordOf(job(), [
    entry({ verdict: "blocked", reason: "The site is approved, but not this request" }),
    entry(),
  ]);
  assert.deepEqual(
    places.map(({ verdict }) => verdict),
    ["allowed", "blocked"],
  );
});

test("the count covers all jobs", () => {
  const jobs = [job({ allowed: 1200, blocked: 2 }), job(), job({ allowed: 34, blocked: 1 })];
  assert.equal(countWords(jobs), "1,234 allowed, 3 blocked");
});

test("a seal shows only for what is proven, and a missing one is said", () => {
  const sent = { allowed: 1 };
  assert.deepEqual(sealsOf(job(sent)), [
    { good: true, text: "OpenShell checked that only this was open" },
    { good: true, text: "Closed again" },
  ]);
  const unproven = { proven: false, closed: false };
  assert.deepEqual(sealsOf(job({ ...sent, ...unproven })), [
    { good: false, text: "OpenShell did not check what was open" },
    { good: false, text: "Not confirmed closed" },
  ]);
  assert.deepEqual(sealsOf(job({ ...unproven, status: "running" })), []);
  assert.deepEqual(sealsOf(job(unproven)), []);
});
