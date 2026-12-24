import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { readDetails, watchDetails } from "./details.ts";
import { judge } from "./rules.ts";

const setUp = (t: TestContext) => {
  const folder = mkdtempSync(join(tmpdir(), "declawter-details-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, "details.json");
  const write = (content: unknown, mode = 0o600) => {
    writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
    chmodSync(file, mode);
  };
  return { folder, file, write, current: watchDetails(file) };
};
const mail = (body: string) => ({
  method: "POST",
  host: "a.example.com",
  path: "/",
  query: "",
  headers: [],
  body,
});

test("the details are read, and read again when the file changes or goes away", (t) => {
  const { file, write, current } = setUp(t);
  assert.equal(current(), undefined);
  write({ email: "one@example.com" });
  const first = current();
  assert.ok(first);
  assert.equal(current(), first);
  write({ email: ["two@example.com", "six@example.com"] });
  const second = current();
  assert.ok(second);
  assert.deepEqual(judge(second, [], mail("six@example.com")), ["email"]);
  assert.equal(judge(second, [], mail("one@example.com")), "pass");
  rmSync(file);
  assert.equal(current(), undefined);
});

test("a change that keeps the size and the modified time is seen", (t) => {
  const { file, write, current } = setUp(t);
  const modified = new Date("2026-01-02T03:04:05Z");
  write({ email: "one@example.com" });
  utimesSync(file, modified, modified);
  const first = current();
  write({ email: "two@example.com" });
  utimesSync(file, modified, modified);
  const second = current();
  assert.ok(first && second);
  assert.equal(judge(second, [], mail("one@example.com")), "pass");
  assert.deepEqual(judge(second, [], mail("two@example.com")), ["email"]);
});

test("a file that can't be opened is refused, and a missing one is not", {
  skip: process.platform === "win32",
}, (t) => {
  const { folder, file, write } = setUp(t);
  assert.deepEqual(readDetails(join(folder, "none.json")), {});
  write({ email: "one@example.com" });
  for (const read of [
    watchDetails(join(file, "details.json")),
    () => readDetails(join(file, "details.json")),
  ])
    assert.throws(read, /can't be opened/);
});

test("the details are checked when they are read", (t) => {
  const { file, write } = setUp(t);
  write({ email: "one@example.com" });
  assert.deepEqual(readDetails(file), { email: ["one@example.com"] });
  write({ email: "Marisol" });
  assert.throws(
    () => readDetails(file),
    (error: Error) => /email/.test(error.message) && !/Marisol/.test(error.message),
  );
});

test("a file without any detail counts as missing", (t) => {
  const { write, current } = setUp(t);
  write({});
  assert.equal(current(), undefined);
});

test("a wrong file is refused, and the reason holds no value", (t) => {
  const { write, current } = setUp(t);
  for (const content of [
    { nickname: "Marisol" },
    { email: "" },
    { email: "   " },
    { email: [] },
    { email: ["one@example.com", ""] },
    { email: 5 },
    { email: null },
    ["Marisol"],
    null,
    '{"email": "Marisol',
  ]) {
    write(content);
    assert.throws(current, (error: Error) => !/Marisol/.test(error.message), JSON.stringify(content));
  }
});

if (process.platform !== "win32")
  test("another file with the same size and the same times is seen", (t) => {
    const { folder } = setUp(t);
    const link = join(folder, "link.json");
    const modified = new Date("2026-01-02T03:04:05Z");
    const twoFiles = (attempt: number) =>
      ["one@example.com", "two@example.com"].map((email, at) => {
        const path = join(folder, `${attempt}-${at}.json`);
        writeFileSync(path, JSON.stringify({ email }), { mode: 0o600 });
        utimesSync(path, modified, modified);
        return path;
      });
    const changed = (path: string) => statSync(path, { bigint: true }).ctimeNs;
    const [first, second] = Array.from({ length: 200 }, (_, attempt) => twoFiles(attempt)).find(
      ([one = "", two = ""]) => changed(one) === changed(two),
    ) ?? ["", ""];
    assert.ok(first && second, "two files never got the same times");
    symlinkSync(first, link);
    const current = watchDetails(link);
    const before = current();
    rmSync(link);
    symlinkSync(second, link);
    const after = current();
    assert.ok(before && after);
    assert.deepEqual(judge(before, [], mail("one@example.com")), ["email"]);
    assert.deepEqual(judge(after, [], mail("two@example.com")), ["email"]);
  });

if (process.platform !== "win32")
  test("a file that others can read is refused", (t) => {
    const { file, write, current } = setUp(t);
    for (const mode of [0o644, 0o640, 0o604, 0o700]) {
      write({ email: "one@example.com" }, mode);
      assert.throws(current, /0600/, mode.toString(8));
      assert.throws(() => readDetails(file), /0600/, mode.toString(8));
    }
  });
