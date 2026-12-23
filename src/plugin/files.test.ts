import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { readDetails } from "../guard/details.ts";
import { createPictures, saveDetails } from "./files.ts";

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
  assert.throws(() => saveDetails(file, readDetails(file), { email: [""] }));
  assert.throws(() => saveDetails(file, readDetails(file), { "birth date": ["soon"] }));
  assert.equal(readFileSync(file, "utf8"), before);
});
