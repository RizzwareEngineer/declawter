import assert from "node:assert/strict";
import { test } from "node:test";
import { testWork } from "../testing/work.ts";
import { startWorld, type TestMail } from "../testing/world.ts";
import { readMail, senderOf, trashMail } from "./mail.ts";

const id = (number: number) => `aaaa0000000000${10 + number}`;
const mail = (number: number, more: Partial<TestMail> = {}): TestMail => ({
  id: id(number),
  from: "Lamps <deals@lamps.example.com>",
  subject: `Receipt ${number}`,
  at: number,
  ...more,
});
const plan = { title: "", steps: [], openings: [], details: [] };
const withMail = async <T>(
  mails: TestMail[],
  use: (work: ReturnType<typeof testWork>["work"]) => Promise<T>,
) => {
  const world = await startWorld(mails);
  try {
    return { result: await use(testWork({ plan, mail: world.port }).work), trashed: world.trashed };
  } finally {
    world.close();
  }
};
const bodies = async (...html: string[]) => {
  const mails = html.map((content, index) => mail(index, { html: content }));
  const { result } = await withMail(mails, (work) => readMail(work, { search: "", most: 10, body: true }));
  return result.messages.map(({ text }) => text);
};

test("a message that can't be moved does not hide the ones that were", async () => {
  const ids = Array.from({ length: 30 }, (_, index) => id(index));
  const mails = ids.map((_, index) => mail(index)).filter((_, index) => index !== 3);
  const { result, trashed } = await withMail(mails, (work) => trashMail(work, ids));
  assert.deepEqual(result, { trashed: 29, problem: "Gmail answered 404" });
  assert.equal(trashed.size, 29);
});

test("a message that went away during the search is left out", async () => {
  const mails = [mail(1), mail(2, { vanished: true }), mail(3)];
  const { result } = await withMail(mails, (work) => readMail(work, { search: "", most: 10 }));
  assert.deepEqual(
    result.messages.map((message) => message.id),
    [id(1), id(3)],
  );
});

test("no more messages are read than asked for, and the answer says when some were left out", async () => {
  const mails = Array.from({ length: 9 }, (_, index) => mail(index));
  for (const [most, count, more] of [
    [5, 5, true],
    [9, 9, false],
  ] as const) {
    const { result } = await withMail(mails, (work) => readMail(work, { search: "", most }));
    assert.deepEqual([result.messages.length, result.more], [count, more]);
  }
});

test("the text of an HTML mail is what a person sees", async () => {
  const [text, cut] = await bodies(
    "<html><HEAD><title>x</title></HEAD><style>p{}</style ><p>Total:&nbsp;&#36;4.99</p><script>a<b</script>Paid&amp;done<br>Bye",
    "Hello <style>never closed <p>hidden</p>",
  );
  assert.equal(text, "Total: $4.99\nPaid&done\nBye");
  assert.equal(cut, "Hello");
});

test("a mail that is built to be slow to read is read at once", { timeout: 15_000 }, async () => {
  const size = 1_000_000;
  const started = Date.now();
  await bodies(
    "<style ".repeat(size / 7),
    "<".repeat(size),
    "<br ".repeat(size / 4),
    "<style></style".repeat(size / 14),
  );
  assert.ok(Date.now() - started < 5000);
});

test("a stranger's mail can't make a finding too large: long subjects, names and headers are cut", async () => {
  const [name, subject] = ["N".repeat(70_000), "s".repeat(70_000)];
  const headers = { From: `${name} <deals@example.com>`, Subject: subject, "List-Unsubscribe": subject };
  const { result } = await withMail([mail(1, { headers })], (work) =>
    readMail(work, { search: "", most: 10 }),
  );
  const [message] = result.messages;
  assert.ok(message);
  assert.equal(message.headers.subject, "s".repeat(200));
  assert.equal(message.headers["list-unsubscribe"], undefined);
  assert.ok(senderOf(message).name.length <= 100);
});
