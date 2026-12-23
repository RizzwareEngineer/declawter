import { type Static, Type } from "typebox";
import { coverAll } from "../core/browser.ts";
import type { Feature, Work } from "../core/feature.ts";
import { nameFrom } from "../core/names.ts";
import { canOpen } from "../core/sites.ts";
import type { Result } from "../core/state.ts";
import type { DetailName, Details, Finding, Found, Plan } from "../core/types.ts";
import { judge as judgeRequest, prepare } from "../guard/rules.ts";
import type { TestPlaces } from "../openshell/policy.ts";

const officialSite = "www.optoutprescreen.com";
const officialKind = "credit and insurance offers";
const officialQuietDays = 1700;
const senderQuietDays = 90;
const longestText = 20_000;
const postalDetails: DetailName[] = ["full name", "street address", "city", "state", "zip code"];
const junk = {
  advertising: "Advertising",
  catalog: "Catalog",
  charity: "Charity appeal",
  offer: "Offer",
} as const;
const neededMail = new RegExp(
  `\\b(?:${[
    "please pay|pay by|(?:amount|balance|total|payment|premium|tax(?:es)?) (?:is )?(?:now )?due",
    "due date|past[ -]due|overdue|minimum payment|late (?:fee|payment)|(?:final|second) notice|invoice",
    "(?:this|your|an?|the|\\w+ing|electric|gas|water|phone|medical|hospital) bill|debt|collection agency",
    "statement(?! credit)|account (?:ending|number|summary)|overdraft|new balance|available balance",
    "summons|subpoena|plaintiff|defendant|lawsuit|attorney|jury|legal notice",
    "(?:district|county|superior|circuit|municipal|small claims|supreme|federal|family|housing|traffic|to|in) court",
    "court (?:date|order|case|hearing|clerk|of)",
    "(?:case|claim|policy) (?:no(?=[.:]| ?\\d)|number|#)|your (?:coverage|policy|loan|mortgage)|explanation of benefits|(?<!tax[- ])deductible|copay(?:ment)?",
    "diagnos[ei]s|patient|prescription|(?:test|lab) results|medical record|your appointment|your doctor",
    "internal revenue|irs|department of|social security|tax return|medicare|medicaid|immigration|citation",
  ]
    .join("|")
    .replaceAll(" ", "\\s")})\\b|^\\W*bill\\b(?! \\p{L})`,
  "imu",
);

const Letter = Type.Object({
  senders: Type.Integer(),
  company: Type.String(),
  web: Type.String(),
  email: Type.String(),
  address: Type.String(),
  number: Type.String(),
  kind: Type.Union(
    [...Object.keys(junk), "bill", "bank", "court", "medical", "government", "personal", "unsure"].map(
      (kind) => Type.Literal(kind),
    ),
  ),
  recipient: Type.Object({ name: Type.String(), address: Type.String() }),
});
type Letter = Static<typeof Letter>;

const instructions = `This is the text of one paper letter, read from a photo. Say who sent it and what it is. Copy each value exactly as the text shows it, and use "" for a value that the text does not show.
"senders": the number of different senders whose letters the text shows, 1 for a single letter, also when it names other companies. "company": the sender's name. "web": the sender's own web address. "email": the sender's email address. "address": the sender's postal address. "number": the customer number or list number. "recipient": the name and postal address that the letter was sent to.
"kind" is one of:
- "advertising", "catalog", "charity" or "offer": mail that nobody asked for. Advertising from a bank, insurer or clinic belongs here.
- "bill", "bank", "court", "medical", "government" or "personal": mail that the person may need. "bank" means a statement or notice about an account. "medical" means mail from a doctor, clinic or health insurer about care or payment.
- "unsure": when you can't tell.`;

const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const printed = (value: string, text: string) => {
  const parts = value
    .split(/\{\{(?:city|state|zip code|first name|last name|part of the full name)\}\}/)
    .map(wordsOf);
  if (parts.every((words) => words.length === 0) || value.split("{{").length !== parts.length) return "";
  const gap = "[^\\p{L}\\p{N}]+";
  const pattern = parts
    .map((words) => words.map(escaped).join(gap))
    .join("[^\\p{L}\\p{N}]*[\\p{L}\\p{N} ]{1,40}?[^\\p{L}\\p{N}]*");
  const found = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "iu").exec(text);
  if (!found) return "";
  return (parts.length === 1 ? value : found[0]).replace(/\s+/g, " ").trim();
};

const isRecipient = (value: string, { name, address }: Letter["recipient"]) => {
  const names = wordsOf(name).filter((word) => word.length > 1);
  const words = new Set(wordsOf(value));
  const streets = address.split(/[\n,]/).filter((part) => /\d/.test(part) && /\p{L}{3}/u.test(part));
  return (
    (names.length > 0 && names.every((word) => words.has(word))) ||
    [name, ...streets].some((own) => squash(own).length > 3 && squash(value).includes(squash(own)))
  );
};

const personalCheck = (details: Details) => {
  const known = prepare(details);
  return (body: string) =>
    judgeRequest(known, [], { method: "", host: "", path: "", query: "", headers: [], body }) !== "pass";
};

const emailPattern = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]*[\p{L}\p{N}]/gu;
const webPattern = /(?:https?:\/\/)?([\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+(?::\d+)?)(?:[/?#]\S*)?/giu;
const bare = (host: string) => host.replace(/^www\./, "");

const printedSite = (web: string, text: string, test: TestPlaces | undefined) => {
  const wanted = web
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split(/[/?#]/)[0];
  if (!wanted) return "";
  const site = [...text.replace(emailPattern, " ").matchAll(webPattern)]
    .map(([, host = ""]) => host.toLowerCase())
    .find((host) => bare(host) === bare(wanted));
  if (!site || bare(site) === bare(officialSite)) return "";
  return canOpen({ openings: [{ type: "use-site", site }], details: [] }, test) ? site : "";
};

const printedEmail = (email: string, text: string) => {
  const wanted = email.trim().toLowerCase();
  const stands = (text.match(emailPattern) ?? []).some((found) => found.toLowerCase() === wanted);
  return stands && /^[a-z0-9._+-]+@([a-z0-9-]+\.)+[a-z]{2,}$/.test(wanted) ? wanted : "";
};

const readable = async (describe: () => Promise<string>) => {
  const all = await describe();
  const text = all.length > longestText ? all.slice(0, longestText).replace(/\S*$/, "") : all;
  if (!/\p{L}{3}/u.test(text)) {
    throw new Error("DeClawter could not read any text in this photo. Take the photo again");
  }
  return text;
};

const sendStep = (details: DetailName[]) =>
  `Send your ${details.slice(0, -1).join(", ")} and ${details.at(-1)}`;

const sitePlan = (name: string, site: string, number: string): Plan => {
  const details: DetailName[] = [...postalDetails, "email"];
  return {
    title: `Stop paper mail from ${name}`,
    steps: [
      `Open ${site} and find how to stop mail to your postal address`,
      sendStep(details),
      ...(number ? [`Give the number ${number} from the letter if the form asks`] : []),
    ],
    openings: [{ type: "use-site", site }],
    details,
  };
};

const ownPlan = (name: string, email: string): Plan => ({
  title: `Stop paper mail from ${name}`,
  steps: [
    email
      ? `DeClawter gives you a finished email to ${email}. You send it yourself`
      : "DeClawter tells you what to write. You send it yourself",
  ],
  openings: [],
  details: [],
});

const isNumber = (value: string) =>
  value.length <= 40 && value.split(" ").every((word) => /^[\p{L}-]*\p{N}[\p{L}\p{N}-]*$/u.test(word));

const refuseNeeded = (isNeeded: boolean) => {
  if (!isNeeded) return;
  throw new Error(
    "DeClawter leaves this letter alone. It may be a bill or mail from a bank, court, doctor, government office or person",
  );
};

type Picture = { describe: () => Promise<string>; judge: Work["judge"]; at: number; details?: Details };

const fromPicture = async (
  { describe, judge, at, details = {} }: Picture,
  test: TestPlaces | undefined,
): Promise<Found> => {
  const text = await readable(describe);
  refuseNeeded(neededMail.test(text.replace(/\s*\n\s*/g, "\n").replace(/[^\S\n]+/g, " ")));
  const letter = await judge({ instructions, data: coverAll({ text }, details), schema: Letter });
  const { kind, recipient } = letter;
  refuseNeeded(!Object.hasOwn(junk, kind));
  if ([recipient.name, recipient.address].some((value) => wordsOf(value).length === 0)) {
    throw new Error(
      "DeClawter could not tell who this letter was sent to. Take a photo of the whole letter, with your name and address",
    );
  }
  if (letter.senders > 1) {
    throw new Error("This photo shows mail from more than one sender. Take a photo of one letter at a time");
  }
  const isPersonal = personalCheck(details);
  const own = (value: string) => (isRecipient(value, recipient) || isPersonal(value) ? "" : value);
  const site = own(printedSite(letter.web, text, test));
  const email = own(printedEmail(letter.email, text));
  const address = own(printed(letter.address, text)).slice(0, 200);
  const number = own(printed(letter.number, text));
  const listNumber = isNumber(number) ? number : "";
  const name = nameFrom(own(printed(letter.company, text))) || bare(site);
  if (!name)
    throw new Error("DeClawter could not tell who sent this letter. Take a photo of the whole letter");
  return {
    key: bare(site) || name.toLowerCase(),
    company: name,
    title: `${junk[kind as keyof typeof junk]} by post from ${name}`,
    facts: {
      kind,
      ...(site ? { site, link: `https://${site}/` } : {}),
      ...(email ? { email } : {}),
      ...(address ? { address } : {}),
      ...(listNumber ? { number: listNumber } : {}),
    },
    plan: site ? sitePlan(name, site, listNumber) : ownPlan(name, email),
    seenAt: at,
  };
};

const officialFinding = (): Found => ({
  key: officialSite,
  company: "Credit and insurance offers",
  title: "Stop prescreened credit and insurance offers for 5 years",
  facts: {
    kind: officialKind,
    link: `https://${officialSite}/`,
    lasts: "5 years. A permanent opt-out needs a signed form that you send by post",
    takes: "Requests are processed within 5 days. Offers can keep coming for several weeks",
    limit: "It only stops offers that come from the lists of the credit bureaus",
    phone: "1-888-567-8688",
  },
  plan: {
    title: "Opt out of prescreened credit and insurance offers for 5 years",
    steps: [
      `${officialSite} lets only a person in, so you fill in one form yourself`,
      "DeClawter gives you the link and tells you what to choose and what to leave empty",
    ],
    openings: [],
    details: [],
  },
  seenAt: Date.now(),
});

const senderGoal = `Stop this sender's advertising mail to the person's postal address. Find the form or the setting for it. Look under privacy requests, "do not sell or share" and "remove me from your mailing list" too. Send it. Do not close an account and do not change how bills, statements or notices arrive. Stop when the page confirms it. If there is no such way, report "needs-person"`;

const useSite = async (work: Work, { facts }: Finding, site: string): Promise<Result> => {
  const start = `https://${site}/`;
  const number = typeof facts.number === "string" ? ` The letter shows this number: "${facts.number}"` : "";
  const result = await work.browse({ goal: `${senderGoal}.${number}`, start });
  return {
    ...result,
    ...(result.steps ? { steps: result.steps.map((step) => ({ ...step, link: start })) } : {}),
    quietDays: senderQuietDays,
  };
};

const request = "Please remove me from your mailing list and stop sending mail to my postal address.";

const mailtoFor = (company: string, email: string, number: string) => {
  const subject = `Stop sending me mail (${company})`;
  const body = [
    "Hello,",
    "",
    request,
    ...(number ? [`The number on your letter: ${number}`] : []),
    "",
    "Thank you.",
    "My name and address are the ones printed on your letter.",
  ].join("\r\n");
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
};

const handOver = ({ company, facts }: Finding): Result => {
  const value = (name: string) => (typeof facts[name] === "string" ? facts[name] : "");
  const email = value("email");
  const number = value("number");
  const to = value("address") || "the postal address printed on the letter";
  const reference = number ? ` The number on your letter: ${number}.` : "";
  const step = email
    ? {
        reason: `Send this email to ask ${company} to stop the mail`,
        link: mailtoFor(company, email, number),
      }
    : {
        reason: `If the letter came by first class mail and is unopened, write "Refused, return to sender" on it and put it back in the mail. Or write to ${to}: "${request}${reference}" Add your name and address`,
      };
  return {
    status: "needs-person",
    summary: `${company} takes this only from you`,
    steps: [step],
    quietDays: senderQuietDays,
  };
};

const officialStep = (): Result => ({
  status: "needs-person",
  summary: "The official site takes this only from you",
  steps: [
    {
      reason:
        "Choose the electronic opt-out for 5 years. Leave the Social Security number and birth date empty: they are optional",
      link: `https://${officialSite}/`,
    },
  ],
  quietDays: officialQuietDays,
});

const remove = async (work: Work, finding: Finding): Promise<Result> => {
  const [opening] = work.job.plan.openings;
  if (opening?.type === "use-site") return useSite(work, finding, opening.site);
  return finding.facts.kind === officialKind ? officialStep() : handOver(finding);
};

export const createPostal = (
  test?: TestPlaces,
): Feature<Found[]> & { fromPicture: (parts: Picture) => Promise<Found> } => ({
  kind: "postal",
  title: "Junk mail",
  scan: {
    plan: {
      title: "Look for ways to stop junk mail each day",
      steps: [
        "DeClawter opens no site and reads no mail for this",
        "It lists the official way to stop credit and insurance offers",
      ],
      openings: [],
      details: [],
    },
    find: async () => [officialFinding()],
  },
  remove,
  fromPicture: (parts) => fromPicture(parts, test),
});
