import assert from "node:assert/strict";
import { test } from "node:test";
import { fitWithin, photoProblem } from "./photo.ts";

test("a photo shrinks to the longest side it may have and never grows", () => {
  assert.deepEqual(fitWithin(4000, 3000, 2000), { width: 2000, height: 1500 });
  assert.deepEqual(fitWithin(1000, 5000, 2000), { width: 400, height: 2000 });
  assert.deepEqual(fitWithin(800, 600, 2000), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(20000, 1, 2000), { width: 2000, height: 1 });
});

test("a file that is no photo or is far too large is refused before it is read", () => {
  assert.equal(photoProblem({ type: "image/jpeg", size: 5_000_000 }), undefined);
  assert.equal(photoProblem({ type: "", size: 5_000_000 }), undefined);
  assert.match(photoProblem({ type: "application/pdf", size: 10 }) ?? "", /not a photo/);
  assert.match(photoProblem({ type: "image/png", size: 80_000_000 }) ?? "", /too large/);
  assert.match(photoProblem({ type: "image/png", size: 0 }) ?? "", /empty/);
});
