import { nameFrom } from "../../core/names.ts";
import { canOpen, isWithin } from "../../core/sites.ts";
import type { DetailName } from "../../core/types.ts";
import type { TestPlaces } from "../../openshell/policy.ts";

export const directory = {
  site: "openclassactions.com",
  page: "https://openclassactions.com/llms.txt",
  fewest: 20,
};
export const claimList = {
  site: "www.classaction.org",
  page: "https://www.classaction.org/settlements",
  fewest: 20,
  linksTo: "claim site",
} as const;
export const caseList = {
  site: "www.claimdepot.com",
  page: "https://www.claimdepot.com/settlements",
  fewest: 10,
  linksTo: "case page",
} as const;
export const listSites = [directory.site, claimList.site, caseList.site];
export const shared: DetailName[] = ["full name", "email", "street address", "city", "state", "zip code"];

const neverClaimSites = [
  ...["openclassactions.com", "classaction.org", "claimdepot.com"],
  ...["bit.ly", "bitly.com", "buff.ly", "cutt.ly", "goo.gl", "is.gd", "lnkd.in", "ow.ly", "rb.gy"],
  ...["rebrand.ly", "s.id", "short.io", "shorturl.at", "t.co", "t.ly", "tiny.cc", "tinyurl.com", "v.gd"],
  ...["amzn.to", "dub.sh", "linktr.ee", "t.me", "trib.al", "wa.me"],
  ...["docs.google.com", "forms.gle", "jotform.com", "sites.google.com"],
  ...["facebook.com", "instagram.com", "linkedin.com", "pinterest.com", "reddit.com", "threads.net"],
  ...["tiktok.com", "twitter.com", "x.com", "youtube.com", "youtu.be"],
];

export type Rule = { question: string; statement: string; reach: "wide" | "narrow" };
export type Candidate = {
  source: string;
  key?: string;
  fullName: string;
  name: string;
  payout: string;
  isFund: boolean;
  deadline: number;
  proofNeeded?: boolean;
  isClaimable: boolean;
  about: string;
  caseUrl: string;
  claim?: URL;
  rule?: Rule;
  isUnchecked?: boolean;
};
export type Listed = { candidates: Candidate[]; refused: string[]; isPartial?: boolean };

export const oneLine = (text: string, longest = Number.POSITIVE_INFINITY) =>
  text.replace(/\s+/g, " ").trim().slice(0, longest);

const months = "January February March April May June July August September October November December".split(
  " ",
);

const endOfDay = (year: number, month: number, date: number) =>
  new Date(year, month, date).getMonth() === month
    ? new Date(year, month, date + 1).getTime() - 1
    : undefined;

export const claimDeadline = (text: string) => {
  const [, month = "", date, year, rest = ""] = /^([A-Z][a-z]+) (\d{1,2}), (\d{4})\b(.*)$/.exec(text) ?? [];
  const index = months.indexOf(month);
  if (index < 0 || /^\W*(?:opt[- ]?out|object|exclu|rollover)/i.test(rest)) return undefined;
  return endOfDay(Number(year), index, Number(date));
};

export const shortDeadline = (text: string) => {
  const [, month, date, year = ""] = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(text) ?? [];
  return month ? endOfDay(Number(year.padStart(4, "20")), Number(month) - 1, Number(date)) : undefined;
};

export const datesIn = (text: string) =>
  text.match(
    new RegExp(`\\b(?:\\d{1,2}/\\d{1,2}/\\d{2,4}|(?:${months.join("|")}) \\d{1,2}, \\d{4})\\b`, "g"),
  ) ?? [];

export const money = /\$\d[\d.,]*(?: ?(?:[KMB]|thousand|million|billion)\b)?/i;
export const isFundAmount = (amount: string) =>
  /\d ?(?:[KMB]|thousand|million|billion)$|\d(?:,\d{3}){2}/i.test(amount);
export const plainName = (title: string) =>
  nameFrom(
    title.replace(money, "").replace(/ [-–] .*$|(?: Class Action)?(?: Settlements?| Lawsuit)?$/i, ""),
    10,
  );

const numbersIn = (text: string): string[] => text.match(/\d+/g) ?? [];
const isOneSentence = (text: string) => !/[\p{Cc}\p{Cf}]|\p{Ll}{4}[.!?]\s/u.test(text);
const holds = (all: string[], some: string[]) => some.every((number) => all.includes(number));

export const checkedRule = ({ question, statement, reach }: Rule, source: string): Rule | undefined => {
  const asked = oneLine(question);
  const said = oneLine(statement).replace(/[\s.]+$/, "");
  if (!/^(?:Did|Do|Have|Had|Were|Was|Are|Is) you[^{}<>"]{5,400}\?$/.test(asked)) return undefined;
  if (!/^I [^{}<>"]{5,400}$/.test(said)) return undefined;
  if (!isOneSentence(asked) || !isOneSentence(said)) return undefined;
  const [inQuestion, inStatement] = [numbersIn(asked), numbersIn(said)];
  const isSame = holds(inQuestion, inStatement) && holds(inStatement, inQuestion);
  return isSame && holds(numbersIn(source), inStatement)
    ? { question: asked, statement: said, reach }
    : undefined;
};

export const casePage = (link: string, site: string) => {
  const url = URL.parse(link);
  if (url?.protocol !== "https:" || url.host !== site || url.pathname === "/") return undefined;
  return url.username || url.password ? undefined : url;
};

export const claimLink = (link: string, test: TestPlaces | undefined) => {
  const url = URL.parse(link);
  if (!url || url.username || url.password) return undefined;
  if (url.protocol !== "https:" && !test?.sites.includes(url.host)) return undefined;
  if (neverClaimSites.some((site) => isWithin(url.host, site))) return undefined;
  return canOpen({ openings: [{ type: "use-site", site: url.host }], details: shared }, test)
    ? url
    : undefined;
};
