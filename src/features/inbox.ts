import { Type } from "typebox";
import { inBatches } from "../core/common.ts";
import type { Feature, Search, Work } from "../core/feature.ts";
import { type Message, readMail, senderOf, signersOf, trashMail } from "../core/mail.ts";
import { nameFrom } from "../core/names.ts";
import { canOpen, isWithin } from "../core/sites.ts";
import type { Result } from "../core/state.ts";
import type { Finding, Opening, Plan } from "../core/types.ts";
import type { TestPlaces } from "../openshell/policy.ts";

const oneClick = "List-Unsubscribe=One-Click";
const mostMessages = 800;
const mostForOneSender = 100;
const sendersAtOnce = 12;
const quietDays = 10;
const notThere = "Gmail answered 404";

type Leave = { opening?: Opening; start?: string };
type Sender = {
  key: string;
  name: string;
  address: string;
  messages: Message[];
  hasMore: boolean;
  leave: Leave;
};

const linksOf = (message: Message) =>
  [...(message.headers["list-unsubscribe"] ?? "").matchAll(/<([^<>]+)>/g)].flatMap(([, link = ""]) => {
    const url = URL.parse(link.trim());
    return url && !url.username && !url.password ? [url] : [];
  });

const recipientOf = (url: URL) => {
  const isPlain =
    url.protocol === "mailto:" && [...url.searchParams.keys()].every((key) => /^(subject|body)$/i.test(key));
  return isPlain && /^[a-z0-9._+=-]+@([a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.pathname)
    ? url.pathname
    : undefined;
};

const wayOut = (message: Message, test: TestPlaces | undefined): Leave | undefined => {
  const links = linksOf(message);
  const isOneClick = message.headers["list-unsubscribe-post"]?.replace(/\s/g, "") === oneClick;
  for (const url of links) {
    const { host: site, pathname: path } = url;
    if (url.protocol !== "https:" && !test?.sites.includes(site)) continue;
    const request: Opening = { type: "one-request", site, path, query: url.search.slice(1), body: oneClick };
    if (isOneClick && canOpen({ openings: [request], details: [] }, test)) return { opening: request };
    const visit: Opening = { type: "use-site", site };
    if (canOpen({ openings: [visit], details: ["email"] }, test)) return { opening: visit, start: url.href };
  }
  const mail = links.find(recipientOf);
  return mail && { start: mail.href };
};

const isSignedBySender = (message: Message) => {
  const domain = senderOf(message).address.split("@").at(-1) ?? "";
  return signersOf(message).some((signer) => isWithin(signer, domain) || isWithin(domain, signer));
};

const safeWayOut = (newestFirst: Message[], test: TestPlaces | undefined): Leave => {
  for (const message of newestFirst.filter(isSignedBySender)) {
    const leave = wayOut(message, test);
    if (leave) return leave;
  }
  return {};
};

const groupBySender = (messages: Message[], test: TestPlaces | undefined): Sender[] => {
  const groups = new Map<string, Message[]>();
  for (const message of messages) {
    const { address } = senderOf(message);
    if (!address || !message.headers["list-unsubscribe"] || message.labels.includes("STARRED")) continue;
    groups.set(address, [...(groups.get(address) ?? []), message]);
  }
  return [...groups].map(([address, all]) => {
    const sorted = all.toSorted((a, b) => b.at - a.at);
    const [newest] = sorted;
    return {
      key: address,
      address,
      name: (newest && nameFrom(senderOf(newest).name)) || address,
      messages: sorted.slice(0, mostForOneSender),
      hasMore: sorted.length > mostForOneSender,
      leave: safeWayOut(sorted, test),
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
In "keep", list the numbers of the subjects that are not promotion or reading: receipts, orders, deliveries, bookings, account, security, legal or personal messages. A subject that only sounds vague, such as "Spring is here", is promotion when its sender is marketing. Keep a subject when it could be one of those messages. Answer for every sender.`;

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
    if (!verdict) return [];
    const messages = sender.messages.filter((_message, number) => !verdict.keep.includes(number));
    return [{ ...sender, messages, kept: sender.messages.length - messages.length, kind: verdict.kind }];
  });
};

const mails = (count: number) => (count === 1 ? "1 email" : `${count} emails`);

const leaveStep = ({ opening, start }: Leave) => {
  if (opening?.type === "one-request") return `Send one unsubscribe request to ${opening.site}`;
  if (opening?.type === "use-site") return `Unsubscribe on ${opening.site}`;
  if (start)
    return `You unsubscribe with an email to ${new URL(start).pathname}. DeClawter gives you the link for it`;
  return "Leave the subscription as it is, because these emails show no safe way to unsubscribe";
};

const keepStep = (name: string, kept: number, leaves: boolean) => {
  const what = `Keeps ${mails(kept)} that ${kept === 1 ? "is" : "are"} not marketing`;
  return leaves ? `${what}. After this, ${name} may stop sending you those too` : what;
};

const planFor = ({ name, leave, messages, kept }: Sender & { kept: number }): Plan => {
  const { opening, start } = leave;
  const amount = mails(messages.length);
  const leaves = opening !== undefined || start !== undefined;
  return {
    title: leaves ? `Unsubscribe from ${name} and trash ${amount}` : `Trash ${amount} from ${name}`,
    steps: [
      leaveStep(leave),
      `Move ${amount} to the trash. Gmail keeps them there for 30 days`,
      ...(kept > 0 ? [keepStep(name, kept, leaves)] : []),
    ],
    openings: [
      ...(opening ? [opening] : []),
      { type: "gmail-trash", messages: messages.map(({ id }) => id) },
    ],
    details: opening?.type === "use-site" ? ["email"] : [],
    ...(start ? { start } : {}),
  };
};

const titleFor = ({ messages, hasMore }: Sender, unread: number) => {
  const least = hasMore ? "at least " : "";
  return `${least}${mails(messages.length)} in 60 days, ${least}${unread} unread`.replace(/^a/, "A");
};

const find = async (work: Work, test: TestPlaces | undefined): Promise<Search> => {
  const { messages, more } = await readMail(work, {
    search: "newer_than:60d -in:sent -in:drafts -in:chats",
    most: mostMessages,
  });
  const senders = groupBySender(messages, test);
  const judged = (
    await Promise.all(inBatches(senders, sendersAtOnce).map((batch) => sort(work, batch)))
  ).flat();
  const isClutter = ({ kind, messages: left }: (typeof judged)[number]) =>
    kind !== "useful" && left.length > 0;
  const offered = judged.filter(isClutter);
  const kept = judged.filter((sender) => !isClutter(sender)).map(({ key }) => key);
  const bulk = new Set(senders.map(({ key }) => key));
  const read = new Set(messages.map((message) => senderOf(message).address).filter(Boolean));
  return {
    found: offered.map((sender) => {
      const unread = sender.messages.filter(({ labels }) => labels.includes("UNREAD")).length;
      return {
        key: sender.key,
        company: sender.name,
        title: titleFor(sender, unread),
        facts: {
          kind: sender.kind,
          address: sender.address,
          emails: sender.messages.length,
          unread,
          subjects: sender.messages.slice(0, 3).map(({ headers }) => headers.subject ?? ""),
        },
        plan: planFor(sender),
        seenAt: sender.messages[0]?.at ?? 0,
      };
    }),
    over: [...[...read].filter((address) => !bulk.has(address)), ...kept],
    ...(more ? { note: `Only the newest ${mostMessages} emails were read, so a sender can be missing` } : {}),
  };
};

const leaveSender = async (
  work: Work,
  { company }: Finding,
  test: TestPlaces | undefined,
): Promise<Result | undefined> => {
  const { openings, start } = work.job.plan;
  const [opening] = openings;
  if (opening?.type === "use-site" && start) {
    const goal = `Unsubscribe the person from all email of "${company}". Stop when the page confirms it.`;
    return work.browse({ goal, start });
  }
  if (opening?.type === "one-request") {
    const scheme = test?.sites.includes(opening.site) ? "http" : "https";
    const link = `${scheme}://${opening.site}${opening.path}${opening.query ? `?${opening.query}` : ""}`;
    const code = await work
      .run([
        "curl",
        ...["--silent", "--globoff", "--output", "/dev/null", "--write-out", "%{http_code}"],
        ...["--max-time", "30", "--data", opening.body],
        link,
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
  if (!start) return undefined;
  return {
    status: "needs-person",
    summary: `${company} takes this only from you`,
    steps: [{ reason: `Unsubscribe from ${company}`, link: start }],
  };
};

const remove = async (work: Work, finding: Finding, test: TestPlaces | undefined): Promise<Result> => {
  const left = await leaveSender(work, finding, test);
  const ids = work.job.plan.openings.flatMap((opening) =>
    opening.type === "gmail-trash" ? opening.messages : [],
  );
  const { trashed, problem } = await trashMail(work, ids);
  const summary = [left?.summary, `${mails(trashed)} moved to the trash`].filter(Boolean).join(". ");
  const others = ids.length - trashed;
  if (others > 0 && problem !== notThere) {
    const why = problem ? ` (${problem})` : "";
    return { ...left, status: "failed", summary: `${summary}, ${others} not${why}` };
  }
  const gone = others > 0 ? `, ${others} gone already` : "";
  return { status: "done", ...left, summary: `${summary}${gone}`, quietDays };
};

export const createInbox = (test?: TestPlaces): Feature<Search> => ({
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
