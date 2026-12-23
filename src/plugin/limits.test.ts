import assert from "node:assert/strict";
import { test } from "node:test";
import { mostParts, pageFrom, partOf, partSize } from "./limits.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const measure = (value: Json): { values: number; longest: number } => {
  const inner = value !== null && typeof value === "object" ? Object.values(value).map(measure) : [];
  return {
    values: inner.reduce((sum, { values }) => sum + values, 1),
    longest: Math.max(typeof value === "string" ? value.length : 0, ...inner.map(({ longest }) => longest)),
  };
};

const assertFits = (value: Json) => {
  const { values, longest } = measure(value);
  assert.ok(values <= 4096, `${values} values`);
  assert.ok(longest <= 65_536, `${longest} characters`);
  assert.ok(Buffer.byteLength(JSON.stringify(value)) <= 262_144);
};

const walk = <Item>(all: Item[]) => {
  const pages = [];
  for (let from: number | undefined = 0; from !== undefined; ) {
    const page: { items: Item[]; next?: number } = pageFrom(all, from);
    pages.push(page);
    from = page.next;
  }
  return pages;
};

test("a list of any size comes in pages that OpenClaw accepts, with every item once", () => {
  const manyValues = Array.from({ length: 900 }, (_, id) => ({
    id,
    facts: Array.from({ length: 40 }, () => 0),
  }));
  const manyBytes = Array.from({ length: 90 }, (_, id) => ({ id, text: "é".repeat(20_000) }));
  for (const all of [manyValues, manyBytes]) {
    const pages = walk<Json>(all);
    assert.ok(pages.length > 1);
    for (const page of pages) assertFits(page);
    assert.deepEqual(
      pages.flatMap(({ items }) => items),
      all,
    );
  }
});

test("a short list is one page, an empty one too, and a start past the end gives nothing", () => {
  assert.deepEqual(pageFrom(["a", "b"], 0), { items: ["a", "b"] });
  assert.deepEqual(pageFrom([], 0), { items: [] });
  assert.deepEqual(pageFrom(["a"], 5), { items: [] });
});

test("one item above the page size still comes, so that the list never stops", () => {
  const wide = Array.from({ length: 3500 }, () => 0);
  assert.deepEqual(pageFrom([wide, 1], 0), { items: [wide], next: 1 });
});

test("the parts of a long text join to the same text, and each fits", () => {
  const text = Array.from({ length: 13_000 }, (_, number) => String(number)).join("-");
  const { parts } = partOf(text, 0);
  assert.equal(parts, 2);
  const all = Array.from({ length: parts }, (_, part) => partOf(text, part).text);
  assert.equal(all.join(""), text);
  for (const part of all) assertFits({ png: part, parts });
});

test("the largest photo that the page may send fits", () => {
  assertFits({ type: "image/jpeg", parts: Array.from({ length: mostParts }, () => "a".repeat(partSize)) });
});
