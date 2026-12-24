import assert from "node:assert/strict";
import { test } from "node:test";
import { planHash } from "../core/plan.ts";
import type { Details, Found, Known } from "../core/types.ts";
import { networkFor } from "../openshell/policy.ts";
import { registerCsv, registerWith } from "../testing/register.ts";
import { findingFrom, testWork } from "../testing/work.ts";
import { startWorld, type TestMail } from "../testing/world.ts";
import { createBrokers } from "./brokers.ts";
import { findRegistered, readRegister } from "./register.ts";

const brokers = createBrokers();
const subject = "Request to delete my personal data";
const details: Details = {
  "full name": ["Marisol Tenley"],
  email: ["marisol@example.com"],
  city: ["Springfield"],
  state: ["Illinois"],
};
const nobody = { asked: () => new Map<string, number>(), known: () => [] };
const day = 24 * 60 * 60_000;
const denied = { code: 403, body: { error: "middleware_denied", reason_code: "personal_data" } };
const five = () => {
  const [found] = findRegistered(readRegister(registerCsv(5)).brokers, nobody).found;
  assert.ok(found);
  return found;
};
const sendingOf = ({ plan }: Pick<Found, "plan">) => {
  const opening = plan.openings.find(({ type }) => type === "gmail-send");
  assert.ok(opening?.type === "gmail-send");
  return opening;
};
const knownFrom = (found: Found, more: Partial<Known> = {}): Known => ({
  ...findingFrom(found),
  isTried: false,
  ...more,
});
const addressOf = (number: number) => `privacy@broker${number}.example.com`;
const recipients = (mails: string[]) => mails.map((mail) => /^To: (.*)\r$/m.exec(mail)?.[1]);

const withWorld = async <T>(
  mails: TestMail[],
  use: (world: Awaited<ReturnType<typeof startWorld>>) => Promise<T>,
) => {
  const world = await startWorld(mails);
  try {
    return await use(world);
  } finally {
    world.close();
  }
};
const approve = (found: Found, mail: number, saved = details, asked = new Map<string, number>()) =>
  brokers.remove(testWork({ plan: found.plan, mail, details: saved, asked }).work, findingFrom(found));

test("the register is read with quotes, line breaks, doubled and broken rows, most honored requests first", () => {
  const read = readRegister(
    registerWith(
      '1,"Small, ""Data"" Co, LLC",small.example.com,Privacy@Small.example.com,9,2',
      '2,Large Data Inc.,https://www.large.example.org/privacy,legal@large.example.org; other@example.org,9,"1,200"',
      '3,"Two\nLines",HTTPS://two.example.net,<ask@two.example.net>,9,',
      "4,Large Again,https://again.example.org,LEGAL@large.example.org,9,1",
      "5,No Address,https://none.example.org,see our site,9,900",
      "6,Hidden,https://hidden.example.org,a@example.org%0d%0aBcc:b@example.org,9,900",
      "7,Curly,https://curly.example.org,{{email}}@curly.example.org,9,900",
      "8,Linked, https://linked.example.org,mailto:ask@linked.example.org.,9,3",
      "9,Zed,https://zed.example.net,ask@zed.example.net,9,0",
      "10,Abe,https://abe.example.net,ask@abe.example.net,9,0",
      `11,${"L".repeat(90)},https://long.example.net,ask@long.example.net,9,1`,
    ),
  );
  assert.equal(read.unreachable, 3);
  assert.deepEqual(read.brokers, [
    { name: "Large Data and Large Again", address: "legal@large.example.org", host: "www.large.example.org" },
    { name: "Linked", address: "ask@linked.example.org", host: "linked.example.org" },
    { name: 'Small, "Data" Co', address: "privacy@small.example.com", host: "small.example.com" },
    { name: "L".repeat(80), address: "ask@long.example.net", host: "long.example.net" },
    { name: "Abe", address: "ask@abe.example.net", host: "abe.example.net" },
    { name: "Two Lines", address: "ask@two.example.net", host: "two.example.net" },
    { name: "Zed", address: "ask@zed.example.net", host: "zed.example.net" },
  ]);
});

test("a register with other columns is refused instead of read wrongly", () => {
  assert.throws(() => readRegister("name,mail\r\nBroker,privacy@example.com\r\n"), /unknown form/);
  assert.throws(() => readRegister(""), /unknown form/);
});

test("each approval holds up to 100 brokers, and shows every one of them and the whole email", () => {
  const { found, over } = findRegistered(readRegister(registerCsv(201)).brokers, nobody);
  assert.deepEqual(over, []);
  assert.deepEqual(
    found.map((group) => [group.key, group.company, sendingOf(group).to.length]),
    [
      ["register-1", "Data brokers, part 1", 100],
      ["register-2", "Data brokers, part 2", 100],
      ["register-3", "Data brokers, part 3", 1],
    ],
  );
  const [first] = found;
  assert.ok(first);
  assert.equal(first.title, "Ask Broker 1, Broker 2, Broker 3 and 97 more to delete your data");
  assert.deepEqual(first.plan.openings[0], { type: "gmail-read" });
  const send = sendingOf(first);
  assert.deepEqual(send.to[99], { name: "Broker 100", address: addressOf(100) });
  assert.equal(send.subject, subject);
  assert.match(send.text, /^Hello,\n/);
  assert.deepEqual(first.plan.details, ["full name", "email"]);
  assert.ok(networkFor(first.plan));
});

test("a small group is described with its own number", () => {
  const [one] = findRegistered(readRegister(registerCsv(1)).brokers, nobody).found;
  const [four] = findRegistered(readRegister(registerCsv(4)).brokers, nobody).found;
  assert.ok(one && four);
  assert.equal(one.title, "Ask Broker 1 to delete your data");
  assert.equal(one.plan.title, "Ask 1 data broker to delete your data");
  assert.match(one.plan.steps[1] ?? "", /from your Gmail to the address shown here\./);
  assert.equal(four.title, "Ask Broker 1, Broker 2, Broker 3 and 1 more to delete your data");
  assert.match(four.plan.steps[1] ?? "", /to each of the 4 addresses shown here\./);
});

test("every broker gets the shown email once, alone, with only the approved details", async () => {
  await withWorld([], async (world) => {
    const found = five();
    const result = await approve(found, world.port);
    assert.deepEqual(result, {
      status: "done",
      summary: "The request went to 5 data brokers",
    });
    assert.deepEqual(recipients(world.sent), [1, 2, 3, 4, 5].map(addressOf));
    const [mail = ""] = world.sent;
    const [head = "", body = ""] = mail.split("\r\n\r\nHello,");
    assert.doesNotMatch(head, /^(?:cc|bcc):/im);
    assert.match(head, new RegExp(`^Subject: ${subject}\r$`, "m"));
    const filled = sendingOf(found)
      .text.replace("Hello,", "")
      .replace("{{full name}}", "Marisol Tenley")
      .replace("{{email}}", "marisol@example.com");
    assert.equal(body.replaceAll("\r\n", "\n"), filled);
    assert.doesNotMatch(mail, /Springfield|Illinois|\{\{/);
  });
});

test("Gmail's daily limit stops the job, and the next approval sends only the rest", async () => {
  await withWorld([], async (world) => {
    const limit = { code: 429, body: { error: { message: "User-rate limit exceeded (Mail sending)" } } };
    world.sendAnswers.push(undefined, undefined, undefined, limit);
    const first = await approve(five(), world.port);
    assert.equal(first.status, "failed");
    assert.match(
      first.summary,
      /went to 3 data brokers\. Still to ask: 2 \(Gmail takes no more email today\)/,
    );
    assert.equal(world.received.filter(({ url }) => url.endsWith("/send")).length, 4);
    const second = await approve(five(), world.port);
    assert.deepEqual(
      [second.status, second.summary],
      ["done", "The request went to 2 data brokers. 3 had it already"],
    );
    assert.deepEqual(recipients(world.sent), [1, 2, 3, 4, 5].map(addressOf));
  });
});

test("a single broker that is still to ask keeps the job from being done", async () => {
  await withWorld([], async (world) => {
    const limit = { code: 429, body: { error: { message: "User-rate limit exceeded (Mail sending)" } } };
    world.sendAnswers.push(undefined, undefined, undefined, undefined, limit);
    const { status, summary } = await approve(five(), world.port);
    assert.equal(status, "failed");
    assert.match(summary, /went to 4 data brokers\. Still to ask: 1 /);
  });
});

test("one refused or unconfirmed mail does not stop the others and is never reported as sent", async () => {
  await withWorld([], async (world) => {
    world.sendAnswers.push(
      { code: 400, body: {} },
      undefined,
      { code: 500, body: {} },
      { code: 200, body: {} },
      { code: 0, body: {} },
    );
    const result = await approve(five(), world.port);
    assert.equal(result.status, "failed");
    assert.match(result.summary, /went to 1 data broker\. Still to ask: 4 /);
    assert.match(
      result.summary,
      /Gmail answered 400, Gmail answered 500, Gmail did not confirm an email, Gmail did not answer/,
    );
    assert.equal(world.received.filter(({ url }) => url.endsWith("/send")).length, 5);
  });
});

test("a mailbox that refuses to send is asked once", async () => {
  for (const code of [401, 403])
    await withWorld([], async (world) => {
      world.sendAnswers.push({ code, body: { error: { code } } });
      const { summary } = await approve(five(), world.port);
      assert.match(summary, /^The request went to 0 data brokers\. Still to ask: 5 /);
      assert.ok(summary.includes(`(Gmail answered ${code})`), summary);
      assert.equal(world.received.filter(({ url }) => url.endsWith("/send")).length, 1);
    });
});

test("nothing is sent when the sent mail is too much to read whole", async () => {
  const mails = Array.from({ length: 2001 }, (_, at) => ({
    id: `aaaa${String(at).padStart(12, "0")}`,
    from: "",
    subject,
    at: Date.now(),
    labels: ["SENT"],
  }));
  await withWorld(mails, async (world) => {
    await assert.rejects(approve(five(), world.port), /too much sent mail/);
    assert.deepEqual(world.sent, []);
  });
});

test("only a sent mail of the last 365 days with this exact subject counts as asked", async () => {
  const mail = (id: string, more: Partial<TestMail>): TestMail => ({
    id,
    from: "",
    subject,
    at: Date.now(),
    ...more,
  });
  const mails = [
    mail("aaaa000000000001", { labels: ["SENT"], headers: { To: addressOf(1).toUpperCase() } }),
    mail("aaaa000000000002", { labels: ["INBOX"], headers: { To: addressOf(2) } }),
    mail("aaaa000000000003", { labels: ["SENT"], subject: `Re: ${subject}`, headers: { To: addressOf(3) } }),
    mail("aaaa000000000004", { labels: ["SENT"], at: Date.now() - 366 * day, headers: { To: addressOf(4) } }),
    mail("aaaa000000000005", { labels: ["SENT"], at: Date.now() - 364 * day, headers: { To: addressOf(5) } }),
  ];
  await withWorld(mails, async (world) => {
    const result = await approve(five(), world.port);
    assert.equal(result.summary, "The request went to 3 data brokers. 2 had it already");
    assert.deepEqual(recipients(world.sent), [2, 3, 4].map(addressOf));
  });
});

test("a name can hold any character without adding a line or a recipient to the head", async () => {
  const name = 'Zoë "Zo" Ñandú-Østergård, Jr.\r\nBcc: other@example.com';
  await withWorld([], async (world) => {
    await approve(five(), world.port, { ...details, "full name": [name] });
    const [head = ""] = world.sent[0]?.split("\r\n\r\n") ?? [];
    assert.doesNotMatch(head, /^bcc/im);
    assert.equal(head.split("\r\n").length, 6);
    const words = [...head.matchAll(/=\?utf-8\?B\?([A-Za-z0-9+/=]+)\?=/g)];
    assert.equal(words.map(([, word = ""]) => Buffer.from(word, "base64").toString("utf8")).join(""), name);
    for (const [word] of words) assert.ok(word.length <= 75);
  });
});

test("nothing is sent when a detail is missing or the saved email has an unexpected form", async () => {
  await withWorld([], async (world) => {
    const { "full name": _, ...noName } = details;
    await assert.rejects(approve(five(), world.port, noName), /not filled in their full name/);
    const two = { ...details, email: ["a@example.com, b@example.com"] };
    await assert.rejects(approve(five(), world.port, two), /unexpected form/);
    assert.deepEqual(world.received, []);
  });
});

test("the search reads the register and leaves its people-search sites out of the person's own part", async (context) => {
  let clock = Date.now();
  context.mock.method(Date, "now", () => {
    clock += 5;
    return clock;
  });
  const csv = registerWith(
    "1,Spokeo,https://www.spokeo.com/,privacy@example.com,9,9",
    "2,Radaris,http://radaris.com,privacy@example.org,9,8",
  );
  const plan = brokers.scan?.plan;
  assert.ok(plan);
  const made = testWork({ plan, details, run: () => csv });
  const answer = await brokers.scan?.find(made.work);
  assert.ok(answer && !Array.isArray(answer));
  const link = "https://cppa.ca.gov/data_broker_registry/registry.csv";
  assert.deepEqual(
    made.commands.map((argv) => [argv[0], argv.includes("--fail"), argv.at(-1)]),
    [["curl", true, link]],
  );
  assert.equal(
    answer.note,
    "The register gives 2 email addresses of data brokers. Brokers without a usable one: 0",
  );
  const newestFirst = [...answer.found].sort((a, b) => b.seenAt - a.seenAt).map(({ key }) => key);
  assert.deepEqual(newestFirst, ["register-1", "peopleconnect", "people-search"]);
  assert.deepEqual(answer.over, []);
  const people = answer.found.find(({ key }) => key === "people-search");
  assert.ok(people);
  assert.equal(people.title, "7 sites that only a person can open");
  const { steps = [] } = await brokers.remove(testWork({ plan: people.plan }).work, findingFrom(people));
  assert.equal(steps.length, 7);
  assert.doesNotMatch(JSON.stringify([people, steps]), /spokeo|radaris/i);
});

test("a yes covers the text of the email and each address", () => {
  const { plan } = five();
  const send = sendingOf({ plan });
  const changed = [
    { ...send, text: `${send.text}!` },
    { ...send, subject: "Hello" },
    { ...send, to: send.to.slice(1) },
  ];
  const hashes = changed.map((opening) => planHash({ ...plan, openings: [{ type: "gmail-read" }, opening] }));
  assert.equal(new Set([planHash(plan), ...hashes]).size, 4);
});

test("an address at another domain than the broker's site is shown with that site", () => {
  const read = readRegister(
    registerWith(
      "1,Parent Owned,https://www.owned.example.com,privacy@parent.example.org,9,3",
      "2,Mailer,https://www.example.net,privacy@mail.example.net,9,2",
      "3,No Site,,privacy@nosite.example.org,9,1",
      "4,Bare,https://www.example.org,privacy@example.org,9,0",
    ),
  );
  const [found] = findRegistered(read.brokers, nobody).found;
  assert.ok(found);
  assert.deepEqual(
    sendingOf(found).to.map(({ name }) => name),
    ["Parent Owned, www.owned.example.com", "Mailer", "No Site", "Bare"],
  );
});

test("only brokers that were not asked in the last 365 days are offered, whatever group they were in", () => {
  const asked = new Map([
    [addressOf(1), Date.now() - 364 * day],
    [addressOf(2), Date.now() - 366 * day],
  ]);
  const { found } = findRegistered(readRegister(registerCsv(103)).brokers, {
    asked: () => asked,
    known: () => [],
  });
  const all = found.flatMap((group) => sendingOf(group).to.map(({ address }) => address));
  assert.deepEqual(
    all,
    Array.from({ length: 102 }, (_, at) => addressOf(at + 2)),
  );
  assert.deepEqual(
    found.map((group) => sendingOf(group).to.length),
    [100, 2],
  );
});

test("a group that was turned down or tried keeps its brokers and its number", () => {
  const all = readRegister(registerCsv(350)).brokers;
  const [one, two, three, four] = findRegistered(all, nobody).found;
  assert.ok(one && two && three && four);
  const known = () => [
    knownFrom(one, { status: "dismissed" }),
    knownFrom(two),
    knownFrom(three, { isTried: true }),
    knownFrom(four),
  ];
  const { found, over } = findRegistered(all, { asked: nobody.asked, known });
  assert.deepEqual(
    found.map((group) => [group.key, sendingOf(group).to[0]?.name, sendingOf(group).to.length]),
    [
      ["register-2", "Broker 101", 100],
      ["register-4", "Broker 301", 50],
    ],
  );
  assert.deepEqual(over, []);
});

test("a group that is done does not hold back the brokers that it left out", () => {
  const all = readRegister(registerCsv(5)).brokers;
  const [one] = findRegistered(readRegister(registerCsv(3)).brokers, nobody).found;
  assert.ok(one);
  const asked = new Map([1, 2, 3].map((number) => [addressOf(number), Date.now()]));
  const known = () => [knownFrom(one, { status: "gone" })];
  const { found } = findRegistered(all, { asked: () => asked, known });
  assert.deepEqual(
    found.map((group) => [group.key, sendingOf(group).to.map(({ name }) => name)]),
    [["register-2", ["Broker 4", "Broker 5"]]],
  );
});

test("a group that no longer exists leaves the list when the register gets shorter", () => {
  const known = () =>
    findRegistered(readRegister(registerCsv(201)).brokers, nobody).found.map((one) => knownFrom(one));
  const { found, over } = findRegistered(readRegister(registerCsv(90)).brokers, {
    asked: nobody.asked,
    known,
  });
  assert.equal(found.length, 1);
  assert.deepEqual(over, ["register-2", "register-3"]);
});

test("a broker gets no second email when the sent one was deleted", async () => {
  await withWorld([], async (world) => {
    const asked = new Map<string, number>();
    await approve(five(), world.port, details, asked);
    assert.deepEqual([...asked.keys()], [1, 2, 3, 4, 5].map(addressOf));
    for (const id of world.sent.keys()) world.trashed.add(`bbbb${String(id).padStart(12, "0")}`);
    const again = await approve(five(), world.port, details, asked);
    assert.equal(again.summary, "The request went to 0 data brokers. 5 had it already");
    assert.equal(world.sent.length, 5);
  });
});

test("an email that the guard stops holds back no other broker, and the person gets it as a step", async () => {
  await withWorld([], async (world) => {
    world.sendAnswers.push(undefined, denied);
    const asked = new Map<string, number>();
    const result = await approve(five(), world.port, details, asked);
    assert.ok(!asked.has(addressOf(2)));
    assert.equal(result.status, "needs-person");
    assert.equal(result.summary, "The request went to 4 data brokers. The guard stopped 1");
    assert.deepEqual(recipients(world.sent), [1, 3, 4, 5].map(addressOf));
    assert.equal(result.steps?.length, 1);
    assert.match(result.steps?.[0]?.reason ?? "", /^Ask Broker 2 yourself\. /);
    assert.equal(
      result.steps?.[0]?.link,
      `mailto:${addressOf(2)}?subject=Request%20to%20delete%20my%20personal%20data`,
    );
    assert.deepEqual(result.asked, [addressOf(2)]);
  });
});

test("a guard that fails to check an email leaves its broker and the others still to ask", async () => {
  const failures = [
    { error: "middleware_failed" },
    { error: "middleware_denied", reason_code: "cannot_inspect" },
  ];
  for (const body of failures)
    await withWorld([], async (world) => {
      world.sendAnswers.push(undefined, { code: 403, body });
      const result = await approve(five(), world.port);
      assert.equal(result.status, "failed");
      assert.match(
        result.summary,
        /went to 1 data broker\. Still to ask: 4 \(OpenShell answered middleware_\w+\)/,
      );
      assert.equal(result.asked, undefined);
      assert.equal(world.received.filter(({ url }) => url.endsWith("/send")).length, 2);
    });
});

test("a small group in which the guard stops every email becomes steps with links that keep the address", async () => {
  await withWorld([], async (world) => {
    world.sendAnswers.push(denied);
    const csv = registerWith("1,Odd,https://odd.example.org,a&b?c%40d@odd.example.org,9,1");
    const [found] = findRegistered(readRegister(csv).brokers, nobody).found;
    assert.ok(found);
    const { steps } = await approve(found, world.port);
    assert.equal(steps?.length, 1);
    assert.equal(decodeURIComponent(new URL(steps?.[0]?.link ?? "").pathname), "a&b?c%40d@odd.example.org");
  });
});

test("many stopped emails at the head of a group hold back nobody behind them", async () => {
  await withWorld([], async (world) => {
    world.sendAnswers.push(...Array.from({ length: 12 }, () => denied));
    const [found] = findRegistered(readRegister(registerCsv(15)).brokers, nobody).found;
    assert.ok(found);
    const result = await approve(found, world.port);
    assert.equal(result.summary, "The request went to 3 data brokers. The guard stopped 12");
    assert.equal(result.steps?.length, 12);
  });
});

test("when the guard stops every email, the email is named as the cause and nobody counts as asked", async () => {
  await withWorld([], async (world) => {
    world.sendAnswers.push(...Array.from({ length: 11 }, () => denied));
    const [found] = findRegistered(readRegister(registerCsv(11)).brokers, nobody).found;
    assert.ok(found);
    const result = await approve(found, world.port);
    assert.equal(result.status, "failed");
    assert.match(result.summary, /stopped every email, so nothing was sent\. The email itself holds a word/);
    assert.deepEqual([result.asked, result.steps], [undefined, undefined]);
  });
});

test("the subject and the text come from the approved plan", async () => {
  await withWorld([], async (world) => {
    const found = five();
    const openings = [{ ...sendingOf(found), subject: "Approved subject", text: "Approved text, {{email}}" }];
    await approve({ ...found, plan: { ...found.plan, openings } }, world.port);
    assert.match(world.sent[0] ?? "", /\nSubject: Approved subject\r\n/);
    assert.ok(world.sent[0]?.endsWith("\r\n\r\nApproved text, marisol@example.com"));
  });
});

test("a sent email that is found in the mailbox counts from its own date", async () => {
  const at = Date.now() - 300 * day;
  const old: TestMail = {
    id: "aaaa000000000001",
    from: "",
    subject,
    at,
    labels: ["SENT"],
    headers: { To: addressOf(1) },
  };
  await withWorld([old], async (world) => {
    const asked = new Map<string, number>();
    await approve(five(), world.port, details, asked);
    assert.equal(asked.get(addressOf(1)), at);
  });
});

test("nothing more is sent after the mail program stopped", async () => {
  await withWorld([], async (world) => {
    const found = five();
    const { work } = testWork({ plan: found.plan, mail: world.port, details });
    let letters = 0;
    const run: typeof work.run = (argv, options) => {
      if (!options?.input?.startsWith('{"send"')) return work.run(argv, options);
      letters += 1;
      return Promise.reject(new Error("killed"));
    };
    const result = await brokers.remove({ ...work, run }, findingFrom(found));
    assert.match(result.summary, /went to 0 data brokers\. Still to ask: 5 \(the mail program stopped\)/);
    assert.equal(letters, 1);
  });
});

test("sending ends by itself after ten minutes and says how many are left", async (context) => {
  await withWorld([], async (world) => {
    const start = Date.now();
    const asked = new Map<string, number>();
    context.mock.method(Date, "now", () => start + (asked.size > 1 ? 10 * 60_000 + 1 : 0));
    const result = await approve(five(), world.port, details, asked);
    assert.equal(result.status, "failed");
    assert.match(result.summary, /went to 2 data brokers\. Still to ask: 3 \(this took too long\)/);
  });
});

test("nothing is sent from a Gmail account that is not the saved address", async () => {
  await withWorld([], async (world) => {
    world.profile.emailAddress = "someone@example.org";
    await assert.rejects(approve(five(), world.port), /not the one of the connected Gmail/);
    assert.deepEqual(world.sent, []);
  });
});

test("signs that mean something in a replacement stay as they are in the email", async () => {
  await withWorld([], async (world) => {
    await approve(five(), world.port, { ...details, "full name": ["Mari $& $' {{email}}"] });
    assert.match(world.sent[0] ?? "", /\nName: Mari \$& \$' \{\{email\}\}\r\n/);
  });
});

test("the people-search row leaves the list when every one of its sites is in the register", async () => {
  const plan = brokers.scan?.plan;
  assert.ok(plan);
  const first = await brokers.scan?.find(testWork({ plan, details, run: () => registerCsv(1) }).work);
  assert.ok(first && !Array.isArray(first));
  const people = first.found.find(({ key }) => key === "people-search");
  assert.ok(people);
  const { steps = [] } = await brokers.remove(testWork({ plan: people.plan }).work, findingFrom(people));
  const rows = steps.map(({ link = "" }, at) => `${at},Site ${at},${link},privacy@site${at}.example.com,9,1`);
  const run = () => registerWith(...rows);
  const answer = await brokers.scan?.find(testWork({ plan, details, run }).work);
  assert.ok(answer && !Array.isArray(answer));
  assert.deepEqual(
    answer.found.map(({ key }) => key),
    ["register-1", "peopleconnect"],
  );
  assert.deepEqual(answer.over, ["people-search"]);
});
