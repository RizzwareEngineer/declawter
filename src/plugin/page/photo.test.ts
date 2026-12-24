import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { mostParts, partSize } from "../split.ts";
import { fitWithin, photoProblem, readPhoto } from "./photo.ts";

const most = partSize * mostParts;

const fakeBrowser = (t: TestContext, { width, height }: { width: number; height: number }) => {
  const known = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap };
  t.after(() => Object.assign(globalThis, known));
  const events: string[] = [];
  const answers: number[] = [];
  const bitmap = { width, height, close: () => events.push("closed") };
  const makeCanvas = () => {
    const canvas = { width: 0, height: 0 };
    const paper = {
      fillStyle: "",
      fillRect: (...area: number[]) => events.push(`${paper.fillStyle} ${area.join(" ")}`),
      drawImage: (from: unknown, ...area: number[]) => {
        assert.equal(from, bitmap);
        events.push(`photo ${area.join(" ")}`);
      },
    };
    return Object.assign(canvas, {
      getContext: () => paper,
      toDataURL: (type: string, quality: number) => {
        events.push(`${type} ${quality}`);
        return `data:${type};base64,${"A".repeat(answers.shift() ?? most + 1)}`;
      },
    });
  };
  Object.assign(globalThis, {
    document: { createElement: makeCanvas },
    createImageBitmap: async () => {
      events.push("opened");
      return bitmap;
    },
  });
  return { events, answers };
};

const photo = new File(["a photo"], "letter.jpg", { type: "image/jpeg" });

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

test("a photo is drawn whole on white paper, and the first copy that fits goes out in parts", async (t) => {
  const { events, answers } = fakeBrowser(t, { width: 3200, height: 1600 });
  answers.push(most + 1, most);
  const { url, parts } = await readPhoto(photo);
  assert.deepEqual(events, [
    "opened",
    "white 0 0 1600 800",
    "photo 0 0 1600 800",
    "image/jpeg 0.8",
    "image/jpeg 0.65",
    "closed",
  ]);
  assert.equal(parts.length, mostParts);
  assert.equal(url, `data:image/jpeg;base64,${parts.join("")}`);
});

test("a photo that stays too large in every size is refused with a way out", async (t) => {
  const { events } = fakeBrowser(t, { width: 1000, height: 4000 });
  await assert.rejects(readPhoto(photo), /Take it again from a little further away/);
  assert.deepEqual(
    events.filter((event) => event.startsWith("photo")),
    ["photo 0 0 400 1600", "photo 0 0 325 1300", "photo 0 0 250 1000"],
  );
  const tries = ["image/jpeg 0.8", "image/jpeg 0.65", "image/jpeg 0.5"];
  assert.deepEqual(
    events.filter((event) => event.startsWith("image/jpeg")),
    [...tries, ...tries, ...tries],
  );
  assert.equal(events.at(-1), "closed");
});

test("a file that is no photo is never opened, and a broken photo is named as one", async (t) => {
  const { events } = fakeBrowser(t, { width: 10, height: 10 });
  const paper = new File(["%PDF"], "letter.pdf", { type: "application/pdf" });
  await assert.rejects(readPhoto(paper), /not a photo/);
  assert.deepEqual(events, []);
  Object.assign(globalThis, { createImageBitmap: async () => Promise.reject(new Error("decode")) });
  await assert.rejects(readPhoto(photo), /not a photo that the browser can read/);
});
