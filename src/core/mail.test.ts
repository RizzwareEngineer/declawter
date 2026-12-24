import assert from "node:assert/strict";
import { test } from "node:test";
import { assertFast } from "../testing/speed.ts";
import { testWork } from "../testing/work.ts";
import { startWorld, type TestMail } from "../testing/world.ts";
import { type Message, readMail, senderOf, signersOf, trashMail } from "./mail.ts";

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

test("a message that Gmail leaves in the inbox does not count as trashed", async () => {
  const mails = [mail(1, { staysInInbox: true }), mail(2)];
  const { result } = await withMail(mails, (work) => trashMail(work, [id(1), id(2)]));
  assert.equal(result.trashed, 1);
});

test("a message is read again when Gmail is busy, in each way that Gmail says so", async () => {
  const tooFast = { error: { errors: [{ reason: "rateLimitExceeded" }] } };
  const mails = [
    mail(1, { busyAnswers: [{ code: 429, body: {} }] }),
    mail(2, { busyAnswers: [{ code: 503, body: {} }] }),
    mail(3, { busyAnswers: [{ code: 403, body: tooFast }] }),
  ];
  const { result } = await withMail(mails, (work) => readMail(work, { search: "", most: 10 }));
  assert.deepEqual(
    result.messages.map((message) => message.id),
    [id(1), id(2), id(3)],
  );
});

test("a message that went away during the search is left out", async () => {
  const mails = [mail(1), mail(2, { vanished: true }), mail(3)];
  const { result } = await withMail(mails, (work) => readMail(work, { search: "", most: 10 }));
  assert.deepEqual(
    result.messages.map((message) => message.id),
    [id(1), id(3)],
  );
});

test("a message that Gmail refuses to show ends the search, so that none is missed in silence", async () => {
  const mails = [mail(1), mail(2, { refused: true })];
  const search = withMail(mails, (work) => readMail(work, { search: "", most: 10 }));
  await assert.rejects(search, /Gmail answered 403/);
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
  const [text, cut, open, commented] = await bodies(
    "<html><HEAD><title>x</title></HEAD><style>p{}</style ><p>Total:&nbsp;&#36;4.99</p><script>a<b</script>Paid&amp;done<br>Bye",
    "Hello <style>never closed <p>hidden</p>",
    "<html><head><title>Hi</title><style>p{}</style><body><p>Total $14.99",
    "<!-- <title> a <b>old $9.99</b> --><!--[if mso]><i>96</i><![endif]--><!--[if !mso]><!-->Total<!--<![endif]--><!--> $5.00<template>$7</template>",
  );
  assert.equal(text, "Total: $4.99\nPaid&done\nBye");
  assert.equal(cut, "Hello");
  assert.equal(open, "Total $14.99");
  assert.equal(commented, "Total $5.00");
});

test("encoded characters are read, and a number that is no character stays as it is written", async () => {
  const [text] = await bodies(
    "&euro;1 &pound;2 &yen;3 &#8364;4 &#x20AC;5 &#XA3;6 &#128;7 &amp;euro;8 &#0; &#99999999; &#xD800; &constructor; &#x;",
  );
  assert.equal(text, "€1 £2 ¥3 €4 €5 £6 €7 &euro;8 &#0; &#99999999; &#xD800; &constructor; &#x;");
});

test("only the first signature report counts, so a sender can't add its own", async () => {
  const reports = {
    "Authentication-Results": "mx.google.com; dkim=fail header.i=@example.com",
    "authentication-results": "mx.google.com; dkim=pass header.i=@example.com",
  };
  const { result } = await withMail([mail(1, { headers: reports })], (work) =>
    readMail(work, { search: "", most: 10 }),
  );
  assert.deepEqual(result.messages.map(signersOf), [[]]);
});

test("a mail without an HTML part is read as plain text, however short it is", async () => {
  const mails = ["Paid $14.99", "", "a < b > c"].map((body, index) => mail(index, { body }));
  const { result } = await withMail(mails, (work) => readMail(work, { search: "", most: 10, body: true }));
  assert.deepEqual(
    result.messages.map(({ text }) => text),
    ["Paid $14.99", "", "a < b > c"],
  );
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

test("long subjects, names and headers of a stranger are cut, and an unsubscribe link stays whole", async () => {
  const [name, subject] = ["N".repeat(70_000), "s".repeat(70_000)];
  const headers = { From: `${name} <deals@example.com>`, Subject: subject, "List-Unsubscribe": subject };
  const link = `<https://www.example.com/leave?key=${"k".repeat(900)}>`;
  const mails = [mail(1, { headers }), mail(2, { headers: { "List-Unsubscribe": link } })];
  const { result } = await withMail(mails, (work) => readMail(work, { search: "", most: 10 }));
  const [message, other] = result.messages;
  assert.ok(message);
  assert.equal(other?.headers["list-unsubscribe"], link);
  assert.equal(message.headers.subject, "s".repeat(200));
  assert.equal(message.headers["list-unsubscribe"], undefined);
  assert.ok(senderOf(message).name.length <= 100);
});

const withHeaders = (headers: Record<string, string>): Message => ({
  id: "a",
  thread: "a",
  at: 1,
  labels: [],
  headers,
});

test("the sender is the address after the name, and never one that the name holds", () => {
  const cases: [string, string, string][] = [
    ['"Example Bank <info@bank.example.com>" <x@evil.example.net>', "Example Bank", "x@evil.example.net"],
    ["Example Bank <info@bank.example.com> <x@evil.example.net>", "Example Bank", "x@evil.example.net"],
    ["info@bank.example.com <x@evil.example.net>", "info@bank.example.com", "x@evil.example.net"],
    ['"Tenley, Marisol" <MARISOL@example.com>', "Tenley, Marisol", "marisol@example.com"],
    ["Tenley, Marisol <marisol@example.com>", "Tenley, Marisol", "marisol@example.com"],
    ['"The \\"Lamp\\" <Shop>" <a@example.com>', 'The "Lamp"', "a@example.com"],
    ['Marisol "Mari" Tenley <a@example.com>', "Marisol Mari Tenley", "a@example.com"],
    [
      "=?UTF-8?B?PGluZm9AYmFuay5leGFtcGxlLmNvbT4=?= <a@example.com>",
      "=?UTF-8?B?PGluZm9AYmFuay5leGFtcGxlLmNvbT4=?=",
      "a@example.com",
    ],
    ["<a@example.com>", "a@example.com", "a@example.com"],
    [" A@example.com ", "a@example.com", "a@example.com"],
  ];
  for (const [from, name, address] of cases) {
    assert.deepEqual(senderOf(withHeaders({ from })), { name, address }, from);
  }
});

test("a header that can't be read clearly gives no sender", () => {
  for (const from of [
    "",
    "Lamps",
    "Lamps <>",
    "Lamps <a b@example.com>",
    '"Lamps <a@example.com>',
    "A <a@example.com>, B <b@example.net>",
    "a@example.com, b@example.net",
    "Friends: a@example.com, B <b@example.net>;",
    "Undisclosed recipients:;",
    "Lamps <a@example.com> and more",
    "Lamps <a@b@example.com>",
  ]) {
    assert.deepEqual(senderOf(withHeaders({ from })), { name: "", address: "" }, from);
  }
});

test("a sender that is built to be slow to read is read at once", async () => {
  for (const part of ['"', "<", '"a" ', "<a@b> ", '"\\', "<a@b>,"]) {
    const from = part.repeat(20_000 / part.length);
    await assertFast(part, () => senderOf(withHeaders({ from })));
  }
});

test("only a passed signature that Gmail itself reports counts", () => {
  const signers = (results: string) => signersOf(withHeaders({ "authentication-results": results }));
  const google = "mx.google.com;";
  assert.deepEqual(
    signers(
      `${google} dkim=pass header.i=@Example.org header.s=a; dkim=pass (2048-bit key) header.d=example.com`,
    ),
    ["example.org", "example.com"],
  );
  assert.deepEqual(
    signers(
      `${google} dkim=pass header.i=@example.com header.s=a header.b="Ab/1+c=="; spf=pass (google.com: domain of "a=b"@mail.example.com designates 192.0.2.1) smtp.mailfrom="a=b"@mail.example.com; dkim=pass header.i=@example.org`,
    ),
    ["example.com"],
  );
  assert.deepEqual(signersOf(withHeaders({})), []);
  for (const results of [
    `${google} dkim=pass header.i="a; dkim=pass header.i=@example.com"@example.org`,
    `${google} dkim=pass header.i=@example.com"@example.org`,
    `${google} dkim=pass header.i="a header.b="x"; dkim=pass header.i=@example.com"@example.org`,
    `${google} spf=pass (domain of "a\\" ; dkim=pass header.i=@example.com "@example.org) smtp.mailfrom=example.org`,
    `${google} dkim=fail header.i=@example.com`,
    "mx.example.org; dkim=pass header.i=@example.com",
    `${google} spf=pass smtp.mailfrom="a; dkim=pass header.i=@example.com"@example.org`,
    `${google} spf=pass (a (b) ; dkim=pass header.i=@example.com ) smtp.mailfrom=example.org`,
  ]) {
    assert.deepEqual(signers(results), [], results);
  }
});
