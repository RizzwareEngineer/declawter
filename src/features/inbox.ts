import { Type } from "typebox";
import type { Feature, Work } from "../core/feature.ts";
import { type Message, readMail, senderOf, trashMail } from "../core/mail.ts";
import type { Result } from "../core/state.ts";
import type { Finding, Found, Opening, Plan } from "../core/types.ts";
import { networkFor, type TestPlaces } from "../openshell/policy.ts";

const oneClick = "List-Unsubscribe=One-Click";
const mostMessages = 800;
const mostForOneSender = 100;
const sendersAtOnce = 12;
const quietDays = 10;

type Leave = { opening?: Opening; link?: string };
type Sender = { key: string; name: string; address: string; messages: Message[]; leave: Leave };

const linksOf = (message: Message) =>
  [...(message.headers["list-unsubscribe"] ?? "").matchAll(/<([^<>]+)>/g)].flatMap(([, link = ""]) => {
    const url = URL.parse(link.trim());
    return url ? [url] : [];
  });

const canOpen = (opening: Opening, test: TestPlaces | undefined) => {
  try {
    networkFor({ openings: [opening], details: [] }, test);
    return true;
  } catch {
    return false;
  }
};

const wayOut = (message: Message, test: TestPlaces | undefined): Leave => {
  const links = linksOf(message);
  const web = links.find((url) => url.protocol === "https:" || test?.sites.includes(url.host));
  const mail = links.find((url) => url.protocol === "mailto:");
  if (!web) return mail ? { link: mail.href } : {};
  const isOneClick = message.headers["list-unsubscribe-post"]?.replace(/\s/g, "") === oneClick;
  const isSigned = /\bdkim=pass\b/i.test(message.headers["authentication-results"] ?? "");
  const opening: Opening =
    isOneClick && isSigned
      ? {
          type: "one-request",
          site: web.host,
          path: web.pathname,
          query: web.search.slice(1),
          body: oneClick,
        }
      : { type: "use-site", site: web.host };
  return canOpen(opening, test) ? { opening, link: web.href } : { link: web.href };
};

const groupBySender = (messages: Message[], test: TestPlaces | undefined): Sender[] => {
  const groups = new Map<string, Message[]>();
  for (const message of messages) {
    if (!message.headers["list-unsubscribe"] || message.labels.includes("STARRED")) continue;
    const { address } = senderOf(message);
    groups.set(address, [...(groups.get(address) ?? []), message]);
  }
  return [...groups].map(([address, all]) => {
    const sorted = all.toSorted((a, b) => b.at - a.at).slice(0, mostForOneSender);
    const [newest] = sorted;
    return {
      key: address,
      address,
      name: newest ? senderOf(newest).name : address,
      messages: sorted,
      leave: newest ? wayOut(newest, test) : {},
    };
  });
};

const Verdicts = Type.Object({
  senders: Type.Array(
    Type.Object({
      sender: Type.Integer(),
      kind: Type.Union([Type.Literal("marketing"), Type.Literal("newsletter"), Type.Literal("useful")]),
      keep: Type.Array(Type.Integer()),
    }),
  ),
});

const instructions = `Each entry is one sender of bulk mail, with the subjects that it sent. Say what the sender is:
- "marketing": offers, promotions, product news, surveys, social network nudges.
- "newsletter": regular reading that a person signs up for.
- "useful": anything the person may need, such as bills, orders, bookings, banking, security, health, work, school or government. When you are not sure, say "useful".
In "keep", list the numbers of the subjects that are not promotion or reading: receipts, orders, deliveries, bookings, account, security, legal or personal messages. When you are not sure about a subject, keep it. Answer for every sender.`;

const sort = async (work: Work, senders: Sender[]) => {
  const { senders: verdicts } = await work.judge({
    instructions,
    schema: Verdicts,
    data: senders.map((sender, index) => ({
      sender: index,
      name: sender.name,
      address: sender.address,
      subjects: sender.messages.map(
        ({ headers }, number) => `${number}: ${(headers.subject ?? "").slice(0, 120)}`,
      ),
    })),
  });
  return senders.flatMap((sender, index) => {
    const verdict = verdicts.find((candidate) => candidate.sender === index);
    if (!verdict || verdict.kind === "useful") return [];
    const messages = sender.messages.filter((_message, number) => !verdict.keep.includes(number));
    return messages.length > 0 ? [{ ...sender, messages, kind: verdict.kind }] : [];
  });
};

const mails = (count: number) => (count === 1 ? "1 email" : `${count} emails`);

const leaveStep = ({ opening, link }: Leave) => {
  if (opening?.type === "one-request") return `Send one unsubscribe request to ${opening.site}`;
  if (opening?.type === "use-site") return `Unsubscribe on ${opening.site}`;
  if (link) return "You unsubscribe with a link that DeClawter gives you";
  return undefined;
};

const planFor = ({ name, leave, messages }: Sender): Plan => {
  const step = leaveStep(leave);
  return {
    title: `Unsubscribe from ${name} and trash ${mails(messages.length)}`,
    steps: [
      ...(step ? [step] : []),
      `Move ${mails(messages.length)} to the trash. Gmail keeps them there for 30 days`,
    ],
    openings: [
      ...(leave.opening ? [leave.opening] : []),
      { type: "gmail-trash", messages: messages.map(({ id }) => id) },
    ],
    details: leave.opening?.type === "use-site" ? ["email"] : [],
  };
};

const find = async (work: Work, test: TestPlaces | undefined): Promise<Found[]> => {
  const messages = await readMail(work, {
    search: "newer_than:60d -in:sent -in:drafts -in:chats",
    most: mostMessages,
  });
  const senders = groupBySender(messages, test);
  const batches = Array.from({ length: Math.ceil(senders.length / sendersAtOnce) }, (_, index) =>
    senders.slice(index * sendersAtOnce, (index + 1) * sendersAtOnce),
  );
  const sorted = await Promise.all(batches.map((batch) => sort(work, batch)));
  return sorted.flat().map((sender) => {
    const unread = sender.messages.filter(({ labels }) => labels.includes("UNREAD")).length;
    return {
      key: sender.key,
      company: sender.name,
      title: `${mails(sender.messages.length)} in 60 days, ${unread} unread`,
      facts: {
        kind: sender.kind,
        address: sender.address,
        emails: sender.messages.length,
        unread,
        subjects: sender.messages.slice(0, 3).map(({ headers }) => headers.subject ?? ""),
        ...(sender.leave.link ? { link: sender.leave.link } : {}),
      },
      plan: planFor(sender),
      seenAt: sender.messages[0]?.at ?? 0,
    };
  });
};

const leaveSender = async (
  work: Work,
  { company, facts }: Finding,
  test: TestPlaces | undefined,
): Promise<Result> => {
  const [opening] = work.job.plan.openings;
  const link = typeof facts.link === "string" ? facts.link : undefined;
  if (opening?.type === "use-site" && link) {
    const goal = `Unsubscribe the person from all email of ${company}. Stop when the page confirms it.`;
    return work.browse({ goal, start: link });
  }
  if (opening?.type === "one-request" && link) {
    const code = await work
      .run([
        "curl",
        ...["--silent", "--globoff", "--output", "/dev/null", "--write-out", "%{http_code}"],
        ...["--max-time", "30", "--data", opening.body],
        `${test?.sites.includes(opening.site) ? "http" : "https"}://${opening.site}${opening.path}${opening.query ? `?${opening.query}` : ""}`,
      ])
      .catch(() => "no answer");
    if (/^2\d\d$/.test(code))
      return { status: "done", summary: `${company} accepted the unsubscribe request` };
    return {
      status: "needs-person",
      summary: `${company} did not accept the unsubscribe request (${code})`,
      steps: [{ reason: `Unsubscribe from ${company} on its page`, link }],
    };
  }
  if (!link) return { status: "done", summary: `${company} gives no way to unsubscribe` };
  return {
    status: "needs-person",
    summary: `${company} takes this only from you`,
    steps: [{ reason: `Unsubscribe from ${company}`, link }],
  };
};

const remove = async (work: Work, finding: Finding, test: TestPlaces | undefined): Promise<Result> => {
  const left = await leaveSender(work, finding, test);
  const ids = work.job.plan.openings.flatMap((opening) =>
    opening.type === "gmail-trash" ? opening.messages : [],
  );
  const { trashed, problem } = await trashMail(work, ids);
  const summary = `${left.summary}. ${mails(trashed)} moved to the trash`;
  if (trashed < ids.length) {
    const why = problem ? ` (${problem})` : "";
    return { ...left, status: "failed", summary: `${summary}, ${ids.length - trashed} not${why}` };
  }
  return { ...left, summary, quietDays };
};

export const createInbox = (test?: TestPlaces): Feature => ({
  kind: "inbox",
  title: "Marketing mail",
  scan: {
    plan: {
      title: "Look for marketing mail in your inbox each day",
      steps: [
        "Read who sent your mail of the last 60 days, and the subjects",
        "Claude sorts the senders. It has no tools and can't change anything",
      ],
      openings: [{ type: "gmail-read" }],
      details: [],
    },
    find: (work) => find(work, test),
  },
  remove: (work, finding) => remove(work, finding, test),
});
