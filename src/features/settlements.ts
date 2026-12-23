import { Type } from "typebox";
import { cover } from "../core/browser.ts";
import type { Feature, Page, Search, Work } from "../core/feature.ts";
import { type Message, readMail, senderOf } from "../core/mail.ts";
import { nameFrom } from "../core/names.ts";
import { canOpen, isOnApprovedSite, isWithin } from "../core/sites.ts";
import type { Result } from "../core/state.ts";
import type { DetailName, Finding, Found, Plan } from "../core/types.ts";
import type { TestPlaces } from "../openshell/policy.ts";

const listSite = "openclassactions.com";
const listPage = `https://${listSite}/llms.txt`;
const listHeading = "## Open Settlements — Claims Currently Open (Directory)";
const fewestEntries = 20;
const mostMessages = 1500;
const mostForOnePair = 3;
const mostEvidence = 3;
const mostCandidates = 60;
const settlementsAtOnce = 40;
const longestAbout = 600;
const longestMessage = 4000;
const longestPage = 12_000;
const longestLastPage = 20_000;
const second = 1000;
const shared: DetailName[] = ["full name", "email", "street address", "city", "state", "zip code"];
const identifying: DetailName[] = ["full name", "email", "street address"];
const neverClaimSites = [
  ...["bit.ly", "bitly.com", "buff.ly", "cutt.ly", "goo.gl", "is.gd", "lnkd.in", "ow.ly", "rb.gy"],
  ...["rebrand.ly", "s.id", "short.io", "shorturl.at", "t.co", "t.ly", "tiny.cc", "tinyurl.com", "v.gd"],
  ...["facebook.com", "instagram.com", "linkedin.com", "pinterest.com", "reddit.com", "threads.net"],
  ...["tiktok.com", "twitter.com", "x.com", "youtube.com", "youtu.be"],
];
const mailWords = [
  ...["order", "receipt", "invoice", "purchase", "payment", "shipped", "delivered", "delivery"],
  ...["account", "welcome", "subscription", "membership", "registration", "warranty"],
  ...["booking", "reservation", "itinerary", "ticket", "confirmation", "confirmed"],
];
const search = `newer_than:3y -in:sent -in:drafts -in:chats {${mailWords.map((word) => `subject:${word}`).join(" ")}}`;

type Settlement = {
  key: string;
  fullName: string;
  name: string;
  payout: string;
  isFund: boolean;
  deadline: number;
  proofNeeded: boolean;
  isClaimable: boolean;
  about: string;
  caseUrl: string;
};
type Sender = { name: string; address: string; messages: Message[] };
type Candidate = { settlement: Settlement; messages: Message[] };
type Evidence = { subject: string; at: number };

const oneLine = (text: string, longest: number) => text.replace(/\s+/g, " ").trim().slice(0, longest);
const subjectOf = ({ headers }: Message) => oneLine(headers.subject ?? "", 200);
const dayOf = (at: number) => new Date(at).toLocaleDateString("sv-SE");

const months = "January February March April May June July August September October November December".split(
  " ",
);

const claimDeadline = (text: string) => {
  const [, month = "", date, year, rest = ""] = /^([A-Z][a-z]+) (\d{1,2}), (\d{4})\b(.*)$/.exec(text) ?? [];
  const index = months.indexOf(month);
  if (index < 0 || /^\W*(?:opt[- ]?out|object|exclu|rollover)/i.test(rest)) return undefined;
  const day = new Date(Number(year), index, Number(date));
  if (day.getMonth() !== index) return undefined;
  return new Date(Number(year), index, Number(date) + 1).getTime() - 1;
};

const money = /\$\d[\d.,]*(?: ?(?:[KMB]|thousand|million|billion)\b)?/i;
const fund = /\d ?(?:[KMB]|thousand|million|billion)$/i;

const payoutOf = (fullName: string) => {
  const split = fullName.lastIndexOf(" — ");
  const [title, tail] =
    split < 0 ? [fullName, ""] : [fullName.slice(0, split), fullName.slice(split + 3).trim()];
  const [amount = ""] = money.exec(title) ?? [];
  const isPayout = /\$\d|\brefund|\bvoucher/i.test(tail);
  return {
    name: nameFrom(title.replace(money, "")),
    payout: isPayout ? tail.slice(0, 100) : amount,
    isFund: !isPayout && fund.test(amount),
  };
};

const isAutomatic = /automatic payment/i;
const withoutId = /\b(?:no|without(?: an?| the)?) (?:\w+ )?(?:ID|code|PIN)\b/gi;
const needsId =
  /\b(?:ID|code|PIN|number)\b.*\bfrom (?:\w+ ){0,3}(?:notice|postcard|letter)|\b(?:ID|PIN)s?\b.*\brequired/i;

const casePage = (link: string) => {
  const url = URL.parse(link);
  if (url?.protocol !== "https:" || url.host !== listSite || url.pathname === "/") return undefined;
  return url.username || url.password ? undefined : url;
};

const readEntry = (line: string): Settlement[] => {
  const [, fullName = "", link = "", notes = ""] =
    /^- \[(.+)\]\((\S+)\): Deadline: (.+)$/.exec(line.trim()) ?? [];
  const url = casePage(link);
  const [when = "", ...rest] = notes.split(" · ");
  const deadline = claimDeadline(when);
  const { name, payout, isFund } = payoutOf(fullName);
  if (!url || !name || deadline === undefined) return [];
  const proof = rest.find((note) => /\b(?:proof|documentation|required)\b/i.test(note)) ?? "";
  const automatic =
    isAutomatic.test(fullName) ||
    isAutomatic.test(when) ||
    rest.some((note) => /^automatic payment/i.test(note));
  return [
    {
      key: url.pathname,
      fullName,
      name,
      payout,
      isFund,
      deadline,
      proofNeeded: !/^no proof (?:required|needed)/i.test(proof),
      isClaimable: !automatic && !needsId.test(proof.replace(withoutId, "")),
      about: rest.join(" · ").slice(0, longestAbout),
      caseUrl: `${url.origin}${url.pathname}`,
    },
  ];
};

const readList = ({ text }: Page): Settlement[] => {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === listHeading);
  const rest = start < 0 ? [] : lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  const entries = new Map<string, Settlement>();
  for (const entry of rest.slice(0, end < 0 ? undefined : end).flatMap(readEntry)) {
    if (
      ![...entries.values()].some(({ key, fullName }) => key === entry.key || fullName === entry.fullName)
    ) {
      entries.set(entry.key, entry);
    }
  }
  if (entries.size < fewestEntries) {
    throw new Error(
      `DeClawter could read only ${entries.size} settlements from the list on ${listSite}. The page may have changed`,
    );
  }
  return [...entries.values()];
};

const groupBySender = (messages: Message[]): Sender[] => {
  const groups = new Map<string, Sender>();
  for (const message of messages) {
    const { name, address } = senderOf(message);
    const sender = groups.get(address) ?? { name, address, messages: [] };
    sender.messages.push(message);
    groups.set(address, sender);
  }
  return [...groups.values()];
};

const Pairs = Type.Object({
  pairs: Type.Array(
    Type.Object({
      settlement: Type.Integer(),
      sender: Type.Integer(),
      messages: Type.Array(Type.Integer()),
    }),
  ),
});

const pairInstructions = `"settlements" are open class action settlements. "senders" are companies that wrote to one person, with the date and subject of each message. Pair a settlement with a sender when the messages suggest that the person bought the product, used the service or had the account that the settlement is about. The sender can be the company itself or a shop that sells the product. In "messages", list the numbers of the subjects that fit best, at most ${mostForOnePair}, the best first. Leave out a settlement that no sender fits. A pair is only a reason to look closer.`;

const pair = async (work: Work, settlements: Settlement[], senders: Sender[]): Promise<Candidate[]> => {
  const { pairs } = await work.judge({
    instructions: pairInstructions,
    schema: Pairs,
    data: {
      settlements: settlements.map(({ fullName, about }, settlement) => ({
        settlement,
        name: fullName,
        about,
      })),
      senders: senders.map(({ name, address, messages }, sender) => ({
        sender,
        name,
        address,
        subjects: messages.map((message, number) => `${number}: ${dayOf(message.at)} ${subjectOf(message)}`),
      })),
    },
  });
  return settlements.flatMap((settlement, index) => {
    const messages = pairs
      .filter((candidate) => candidate.settlement === index)
      .flatMap(({ sender, messages: numbers }) =>
        [...new Set(numbers)]
          .flatMap((number) => senders[sender]?.messages[number] ?? [])
          .slice(0, mostForOnePair),
      );
    return messages.length > 0 ? [{ settlement, messages: [...new Set(messages)] }] : [];
  });
};

const withText = async (work: Work, { id, at }: Message) => {
  const start = Math.floor(at / second);
  const { messages } = await readMail(work, {
    search: `after:${start - 1} before:${start + 2}`,
    most: 20,
    body: true,
  });
  return messages.filter((message) => message.id === id);
};

const claimLinks = ({ links }: Page, test: TestPlaces | undefined) => {
  const usable = new Map<string, { text: string; url: URL }>();
  for (const { text, url: link } of links) {
    const url = URL.parse(link);
    if (!url || !text.trim() || url.username || url.password) continue;
    if (url.protocol !== "https:" && !test?.sites.includes(url.host)) continue;
    if ([listSite, ...neverClaimSites].some((site) => isWithin(url.host, site))) continue;
    if (!canOpen({ openings: [{ type: "use-site", site: url.host }], details: shared }, test)) continue;
    usable.set(url.href, { text: oneLine(text, 200), url });
  }
  return [...usable.values()];
};

const Coverage = Type.Object({
  match: Type.Union([Type.Literal("yes"), Type.Literal("maybe"), Type.Literal("no")]),
  messages: Type.Array(Type.Integer()),
  why: Type.String({ minLength: 1, maxLength: 300 }),
  condition: Type.String({ pattern: '^I [^\\n\\r{}<>"]{5,300}$' }),
  link: Type.Union([Type.Integer(), Type.Null()]),
});

const coverageInstructions = `"settlement" is one class action settlement, "page" is the text of its page, "links" are the links of that page, and "messages" are emails that one person received. A name in double braces, such as {{state}}, stands for a detail of this person, so {{state}} on the page means the state where the person lives. It can also hide a short word such as "or". Say whether the messages show that the person is covered: the right product or service, the right place and the right time.
- "yes": the messages show all three.
- "maybe": the messages show the product or service, and nothing speaks against the place or the time.
- "no": anything else.
In "messages", list the numbers of the messages that show it.
In "why", write one short sentence to the person ("you") that says what the messages show, and what they don't show.
In "condition", write everything that the person must have done or been to be covered, as the page says it, with the product, the place and the dates. Write it as the person, in one sentence that starts with "I", without quotation marks and without double braces, such as: I bought a Shark vacuum between 2019 and 2023
In "link", write the number of the link that leads to the claim form of this settlement, or else to its official site. Write null when no link clearly does.`;

const inFull = (time: number) =>
  new Date(time).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const inWords = (time: number) =>
  new Date(time).getFullYear() === new Date().getFullYear()
    ? new Date(time).toLocaleDateString("en-US", { month: "long", day: "numeric" })
    : inFull(time);

const titleFor = ({ payout, isFund, deadline }: Settlement) => {
  const when = inWords(deadline);
  if (!payout) return `Claim by ${when}`;
  return `${isFund ? `A share of ${payout}` : payout}, claim by ${when}`;
};

const numbersIn = (text: string) => text.match(/\d+/g) ?? [];

const checkedCondition = (said: string, source: string) => {
  const known = new Set(numbersIn(source));
  if (numbersIn(said).some((number) => !known.has(number))) {
    throw new Error("The condition holds a number that the page does not show");
  }
  return oneLine(said, 300).replace(/[\s.]+$/, "");
};

const statementsFor = (condition: string, evidence: Evidence[]) => {
  const days = [...new Set(evidence.map(({ at }) => inFull(at)))];
  const mails = evidence.length === 1 ? "an email" : `${evidence.length} emails`;
  return [
    condition,
    `I got ${mails} about this, on ${days.join(" and on ")}`,
    "The name, email and postal address that I saved in DeClawter are mine",
  ].join(". ");
};

const planFor = (
  { name, proofNeeded, caseUrl }: Settlement,
  statements: string,
  claim: URL | undefined,
): Plan => {
  if (!claim) {
    return {
      title: `Claim it yourself: ${name}`,
      steps: ["DeClawter found no safe link to the claim form. It gives you the page about this settlement"],
      openings: [],
      details: [],
      start: caseUrl,
    };
  }
  return {
    title: `File a claim: ${name}`,
    steps: [
      `Fill in the claim form on ${claim.host} with your name, email and postal address`,
      `State only this in the claim: ${statements}`,
      "Hand every question that this does not answer to you",
      "Choose the payout without proof when there is a choice. Upload no file",
      ...(proofNeeded ? ["This claim may ask for proof. Then you get the page and add it yourself"] : []),
      "Send the claim. This can't be undone",
    ],
    openings: [{ type: "use-site", site: claim.host }],
    details: shared,
    start: claim.href,
    confirm: statements,
  };
};

const look = async (work: Work, { settlement, messages: paired }: Candidate, test?: TestPlaces) => {
  const [page, ...texts] = await Promise.all([
    work.read(settlement.caseUrl),
    ...paired.map((message) => withText(work, message)),
  ]);
  const messages = texts.flat();
  if (messages.length === 0) throw new Error("The paired emails could not be read");
  return { settlement, page, links: claimLinks(page, test), messages };
};

type Verdict = { found: Found } | { over: string };

const judgeCoverage = async (
  work: Work,
  { settlement, page, links, messages }: Awaited<ReturnType<typeof look>>,
): Promise<Verdict> => {
  const { key, name, fullName, payout, deadline, proofNeeded, about, caseUrl } = settlement;
  const text = page.text.slice(0, longestPage);
  const answer = await work.judge({
    instructions: coverageInstructions,
    schema: Coverage,
    data: {
      settlement: { name: fullName, about },
      page: text,
      links: links.map(({ text, url }, number) => ({ number, text, url: url.href })),
      messages: messages.map((message, number) => ({
        number,
        from: message.headers.from ?? "",
        date: dayOf(message.at),
        subject: subjectOf(message),
        text: (message.text ?? "").slice(0, longestMessage),
      })),
    },
  });
  const evidence: Evidence[] = messages
    .filter((_message, number) => answer.messages.includes(number))
    .toSorted((a, b) => b.at - a.at)
    .slice(0, mostEvidence)
    .map((message) => ({ subject: subjectOf(message), at: message.at }));
  const [newest] = evidence;
  if (answer.match === "no" || !newest) return { over: key };
  const claim = links[answer.link ?? -1]?.url;
  const condition = checkedCondition(answer.condition, `${fullName} ${about} ${text}`);
  return {
    found: {
      key,
      company: name,
      title: titleFor(settlement),
      facts: {
        payout,
        deadline,
        proofNeeded,
        match: answer.match,
        why: oneLine(answer.why, 300),
        evidence,
        caseUrl,
      },
      plan: planFor(settlement, statementsFor(condition, evidence), claim),
      seenAt: newest.at,
    },
  };
};

const check = async (work: Work, candidates: Candidate[], test?: TestPlaces) => {
  const answers: Promise<Verdict | undefined>[] = [];
  for (const candidate of candidates) {
    work.signal.throwIfAborted();
    const looked = await look(work, candidate, test).catch(() => undefined);
    answers.push(looked ? judgeCoverage(work, looked).catch(() => undefined) : Promise.resolve(undefined));
  }
  const verdicts = (await Promise.all(answers)).flatMap((verdict) => verdict ?? []);
  work.signal.throwIfAborted();
  if (candidates.length > 0 && verdicts.length === 0) {
    throw new Error("DeClawter could not check any of the settlements that may fit you");
  }
  return verdicts;
};

const pairAll = async (work: Work, settlements: Settlement[], messages: Message[]) => {
  if (messages.length === 0) return [];
  const senders = groupBySender(messages);
  const batches = Array.from({ length: Math.ceil(settlements.length / settlementsAtOnce) }, (_, index) =>
    settlements.slice(index * settlementsAtOnce, (index + 1) * settlementsAtOnce),
  );
  const pairs = await Promise.all(batches.map((batch) => pair(work, batch, senders)));
  return pairs.flat().toSorted((a, b) => a.settlement.deadline - b.settlement.deadline);
};

const find = async (work: Work, test?: TestPlaces): Promise<Search> => {
  const listed = readList(await work.read(listPage));
  const isOpen = ({ isClaimable, deadline }: Settlement) => isClaimable && deadline >= Date.now();
  const open = listed.filter((settlement) => isOpen(settlement) && !work.lastDone(settlement.key));
  const { messages, more } = await readMail(work, { search, most: mostMessages });
  const paired = await pairAll(work, open, messages);
  const candidates = paired.slice(0, mostCandidates);
  const verdicts = await check(work, candidates, test);
  const unchecked = paired.length - verdicts.length;
  const notes = [
    ...(more ? [`Only the newest ${mostMessages} of these emails were read, so a match can be missing`] : []),
    ...(unchecked > 0 ? [`Settlements that may fit but could not be checked: ${unchecked}`] : []),
  ];
  return {
    found: verdicts.flatMap((verdict) => ("found" in verdict ? [verdict.found] : [])),
    over: [
      ...listed.filter((settlement) => !isOpen(settlement)).map(({ key }) => key),
      ...verdicts.flatMap((verdict) => ("over" in verdict ? [verdict.over] : [])),
    ],
    ...(notes.length > 0 ? { note: notes.join(". ") } : {}),
  };
};

const claimGoal = (work: Work, { company, facts }: Finding, confirmed: string) => {
  const own = Object.fromEntries(identifying.map((name) => [name, [work.detail(name)]]));
  const evidence = (facts.evidence as Evidence[]).map(
    ({ subject, at }) => `- An email of ${dayOf(at)} with the subject ${JSON.stringify(cover(subject, own))}`,
  );
  return [
    `File the person's claim in the class action settlement "${company}".`,
    `The person confirmed these statements: "${confirmed}"`,
    "The evidence:",
    ...evidence,
    "Rules:",
    "- Fill in only what the evidence and the confirmed statements show, and the personal words you may type.",
    "- Never guess an answer.",
    "- Never claim more than the evidence shows: no other product, number, amount, date or place.",
    "- Never upload a file.",
    "- Choose the payout without proof when there is a choice.",
    `- Stop and report "needs-person" with the link of the page when a question can't be answered from the plan and the evidence.`,
    `- Stop and report "needs-person" with the link of the page when a signature under penalty of perjury needs more than the person confirmed.`,
    `- Report "done" only when the page confirms that it received the claim. Put the claim number in the summary when the page shows one.`,
  ].join("\n");
};

const LastPage = Type.Object({ received: Type.Boolean() });
const lastPageInstructions = `This is the text of the last page that was open after a try to file one claim in a class action settlement. Say in "received" whether the page confirms that the claim was sent or received. A form that is still open, an error or a page to check the answers does not confirm it. When you are not sure, say false.`;

const confirmReceived = async (work: Work, result: Result, link: string): Promise<Result> => {
  const read = async () => {
    const { text } = await work.lastPage();
    const data = { text: text.slice(0, longestLastPage) };
    return (await work.judge({ instructions: lastPageInstructions, schema: LastPage, data })).received;
  };
  if (await read().catch(() => false)) return result;
  return {
    status: "needs-person",
    summary: "DeClawter could not see on the last page that the claim was received",
    steps: [{ reason: "Check on the site whether your claim was received, before you file it again", link }],
  };
};

const remove = async (work: Work, finding: Finding, test?: TestPlaces): Promise<Result> => {
  const { openings, confirm, start } = work.job.plan;
  if (Number(finding.facts.deadline) < Date.now()) {
    return { status: "failed", summary: "The deadline for this claim has passed" };
  }
  if (openings.length === 0) {
    return {
      status: "needs-person",
      summary: "DeClawter found no safe link to the claim form",
      steps: [
        {
          reason: `Read the page about ${finding.company} and claim it yourself`,
          ...(start ? { link: start } : {}),
        },
      ],
    };
  }
  if (!start || !confirm || !isOnApprovedSite(start, openings, test)) {
    return { status: "failed", summary: "The claim form changed. Look at the plan again before you approve" };
  }
  const result = await work.browse({ goal: claimGoal(work, finding, confirm), start });
  return result.status === "done" ? confirmReceived(work, result, start) : result;
};

export const createSettlements = (test?: TestPlaces): Feature<Search> => ({
  kind: "settlement",
  title: "Class actions",
  scan: {
    plan: {
      title: "Look for class action settlements that you can claim each day",
      steps: [
        `Read the public list of open settlements on ${listSite}, and the pages of those that may fit you`,
        "Read who sent your mail of the last 3 years that looks like an order, a receipt, an account or a booking, and the subjects",
        "Read the text of up to 3 of these emails for each sender that fits a settlement",
        "Claude compares them. It has no tools and can't change anything",
        `Share none of your details with ${listSite}`,
      ],
      openings: [{ type: "gmail-read" }, { type: "read-site", site: listSite }],
      details: [],
    },
    find: (work) => find(work, test),
  },
  remove: (work, finding) => remove(work, finding, test),
});
