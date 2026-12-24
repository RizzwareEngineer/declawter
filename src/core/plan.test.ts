import assert from "node:assert/strict";
import { test } from "node:test";
import { findingId, planHash } from "./plan.ts";
import type { Plan } from "./types.ts";

const plan: Plan = {
  title: "Cancel Lamps",
  steps: ["Open the page", "Cancel"],
  openings: [{ type: "use-site", site: "www.example.com" }],
  details: ["email"],
  login: { name: "lamps", site: "www.example.com" },
  confirm: "I want this",
};

test("any change to a plan needs a new approval", () => {
  const changes: Plan[] = [
    { ...plan, title: "Cancel Lamps now" },
    { ...plan, steps: ["Cancel", "Open the page"] },
    { ...plan, openings: [{ type: "read-site", site: "www.example.com" }] },
    { ...plan, openings: [{ type: "use-site", site: "www.example.org" }] },
    { ...plan, openings: [...plan.openings, { type: "gmail-read" }] },
    { ...plan, details: ["email", "phone"] },
    { ...plan, login: { name: "other", site: "www.example.com" } },
    { ...plan, login: undefined },
    { ...plan, start: "https://www.example.com/a" },
    { ...plan, start: "https://www.example.com/delete-account" },
    { ...plan, confirm: "I want that" },
    { ...plan, confirm: undefined },
  ];
  assert.equal(new Set([plan, ...changes].map(planHash)).size, changes.length + 1);
});

test("the same plan keeps its approval, whatever the order of its fields", () => {
  const { title, confirm, ...rest } = plan;
  assert.equal(planHash({ confirm, ...rest, title }), planHash(plan));
  assert.equal(
    planHash({ ...plan, login: undefined }),
    planHash({ ...rest, title, confirm, login: undefined }),
  );
  const { login: _login, ...without } = plan;
  assert.equal(planHash({ ...plan, login: undefined }), planHash(without));
});

test("a finding keeps its id only within its own list", () => {
  assert.equal(findingId("inbox", "a"), findingId("inbox", "a"));
  assert.notEqual(findingId("inbox", "a"), findingId("broker", "a"));
  assert.notEqual(findingId("inbox", "a"), findingId("inbox", "b"));
});
