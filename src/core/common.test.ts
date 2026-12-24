import assert from "node:assert/strict";
import { test } from "node:test";
import { inBatches, safeLink } from "./common.ts";

test("a long list goes in batches, and nothing is lost", () => {
  const items = Array.from({ length: 450 }, (_, index) => index);
  const batches = inBatches(items, 200);
  assert.deepEqual(
    batches.map(({ length }) => length),
    [200, 200, 50],
  );
  assert.deepEqual(batches.flat(), items);
  assert.deepEqual(inBatches([], 200), []);
});

test("only a plain web or mail link opens", () => {
  assert.equal(safeLink("https://acme.example.com/a?b=c"), "https://acme.example.com/a?b=c");
  assert.equal(safeLink("mailto:leave@example.com?subject=Hi"), "mailto:leave@example.com?subject=Hi");
  for (const link of [
    undefined,
    "",
    "http://acme.example.com/",
    "javascript:alert(1)",
    " JavaScript:alert(1)",
    "data:text/html,x",
    "//acme.example.com",
    "https://user:pass@example.net/",
    "https://acme.example.com@example.net/",
    "https://:pass@example.net/",
  ])
    assert.equal(safeLink(link), undefined, link);
});
