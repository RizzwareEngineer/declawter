import assert from "node:assert/strict";
import { test } from "node:test";
import { allOf } from "./load.ts";

test("all pages are read in order", async () => {
  const pages = new Map([
    [0, { items: ["a", "b"], version: "1", next: 2 }],
    [2, { items: ["c"], version: "1", next: 3 }],
    [3, { items: ["d"], version: "1" }],
  ]);
  const ask = async (from: number) => pages.get(from) ?? assert.fail(`no page from ${from}`);
  assert.deepEqual(await allOf(ask), ["a", "b", "c", "d"]);
});

test("a list that changes on the way is read again from the start", async () => {
  const asked: number[] = [];
  const answers = [
    { items: ["old"], version: "1", next: 1 },
    { items: ["new second"], version: "2" },
    { items: ["new first"], version: "2", next: 1 },
    { items: ["new second"], version: "2" },
  ];
  const ask = async (from: number) => {
    asked.push(from);
    return answers.shift() ?? assert.fail("asked too often");
  };
  assert.deepEqual(await allOf(ask), ["new first", "new second"]);
  assert.deepEqual(asked, [0, 1, 0, 1]);
});

test("a list that never stands still ends in an error", async () => {
  let version = 0;
  const ask = async () => ({ items: ["a"], version: `${version++}`, next: 1 });
  await assert.rejects(allOf(ask), /changes too fast/);
});
