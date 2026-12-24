import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { readDetails } from "../guard/details.ts";
import { createPictures, photoFrom, recoverDetails, saveDetails } from "./files.ts";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const jobId = "0b6a1c1e-8c35-4d7f-9d59-0f4f0f2f6a11";
let folder = "";
const isPrivate = (file: string) => process.platform === "win32" || (statSync(file).mode & 0o077) === 0;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "declawter-files-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

test("a picture of a job is kept for the person alone and comes back unchanged", async () => {
  const place = join(folder, "pictures");
  const pictures = createPictures(place);
  assert.equal(pictures.has(jobId), false);
  await pictures.keep(jobId, png);
  assert.equal(pictures.has(jobId), true);
  assert.equal(pictures.read(jobId), png.toString("base64"));
  assert.ok(isPrivate(place) && isPrivate(join(place, `${jobId}.png`)));
});

test("a picture that is no PNG is refused, and a job id can't lead out of the folder", async () => {
  const pictures = createPictures(join(folder, "pictures"));
  await assert.rejects(pictures.keep(jobId, Buffer.from("<html>")), /not a PNG/);
  for (const id of ["../../details", "", `../${jobId}`, `${jobId}/x`]) {
    assert.throws(() => pictures.read(id), /does not exist/);
    assert.throws(() => pictures.has(id), /does not exist/);
  }
});

test("saved details are private, keep what was known before and lose outer spaces", () => {
  const file = join(folder, "new", "details.json");
  saveDetails(file, {}, { email: [" marisol@example.com "], city: ["Millbrook"] });
  saveDetails(file, readDetails(file), { city: ["Tenley Falls"] });
  assert.deepEqual(readDetails(file), { email: ["marisol@example.com"], city: ["Tenley Falls"] });
  assert.ok(isPrivate(file));
  assert.equal(existsSync(`${file}.new`), false);
});

test("details that the guard can't use are refused and leave the file as it was", () => {
  const file = join(folder, "details.json");
  saveDetails(file, {}, { email: ["marisol@example.com"] });
  const before = readFileSync(file, "utf8");
  assert.throws(() => saveDetails(file, readDetails(file), { "birth date": ["soon"] }));
  assert.equal(readFileSync(file, "utf8"), before);
});

test("one bad value in the file does not cost the others", () => {
  const file = join(folder, "details.json");
  const good = { email: ["marisol@example.com", "second@example.com"], phone: ["5550104477"] };
  writeFileSync(file, JSON.stringify({ ...good, "birth date": "not a date", city: [7], nickname: "Mari" }));
  assert.deepEqual(recoverDetails(file), good);
  saveDetails(file, recoverDetails(file), { city: ["Millbrook"] });
  assert.deepEqual(readDetails(file), { ...good, city: ["Millbrook"] });
  for (const content of ["{", "null", "[]", "7"]) {
    writeFileSync(file, content);
    assert.deepEqual(recoverDetails(file), {}, content);
  }
});

test("a photo is taken only when it arrived whole and is of the type that it says", () => {
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff]),
    Buffer.alloc(60, 7),
    Buffer.from([0xff, 0xd9]),
  ]);
  const text = jpeg.toString("base64");
  const [first, second, third] = [text.slice(0, 24), text.slice(24, 48), text.slice(48)];
  assert.equal(photoFrom("image/jpeg", [first, second, third]), text);
  for (const parts of [
    [first, second],
    [second, third],
    [first, `${second.slice(1)}`, third],
    ["####"],
    [third, first, second],
  ]) {
    assert.throws(() => photoFrom("image/jpeg", parts), /did not arrive whole/);
  }
  assert.throws(() => photoFrom("image/png", [text]), /did not arrive whole/);
  const wholePng = Buffer.concat([png, Buffer.from("IEND"), Buffer.from([0xae, 0x42, 0x60, 0x82])]);
  assert.equal(photoFrom("image/png", [wholePng.toString("base64")]), wholePng.toString("base64"));
  assert.throws(() => photoFrom("image/png", [png.toString("base64")]), /did not arrive whole/);
});

test("each email has its own place, and an empty one keeps what is saved", () => {
  const file = join(folder, "details.json");
  const saved = (email: string[]) => {
    saveDetails(file, readDetails(file), { email });
    return readDetails(file).email;
  };
  saveDetails(file, {}, { email: ["one@example.com", ""] });
  assert.deepEqual(saved(["", "two@example.com"]), ["one@example.com", "two@example.com"]);
  assert.deepEqual(saved(["three@example.com", ""]), ["three@example.com", "two@example.com"]);
  assert.deepEqual(saved(["four@example.com"]), ["four@example.com", "two@example.com"]);
  assert.deepEqual(saved([" ", ""]), ["four@example.com", "two@example.com"]);
  saveDetails(file, readDetails(file), { city: [""] });
  assert.deepEqual(readDetails(file), { email: ["four@example.com", "two@example.com"] });
});
