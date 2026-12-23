import type { Page } from "../../core/feature.ts";
import {
  type Candidate,
  casePage,
  claimDeadline,
  directory,
  isFundAmount,
  type Listed,
  money,
  plainName,
} from "./candidate.ts";

const listHeading = "## Open Settlements — Claims Currently Open (Directory)";
const longestAbout = 600;

const payoutOf = (fullName: string) => {
  const split = fullName.lastIndexOf(" — ");
  const [title, tail] =
    split < 0 ? [fullName, ""] : [fullName.slice(0, split), fullName.slice(split + 3).trim()];
  const [amount = ""] = money.exec(title) ?? [];
  const isPayout = /\$\d|\brefund|\bvoucher/i.test(tail);
  return {
    name: plainName(title),
    payout: isPayout ? tail.slice(0, 100) : amount,
    isFund: !isPayout && isFundAmount(amount),
  };
};

const isAutomatic = /automatic payment/i;
const nothingToClaim =
  /Deadline: [^·]*\b(?:opt[- ]?out|object|automatic|no claim|none|pending|not (?:set|open)|approv)/i;
const withoutId = /\b(?:no|without(?: an?| the)?) (?:\w+ )?(?:ID|code|PIN)\b/gi;
const needsId =
  /\b(?:ID|code|PIN|number)\b.*\bfrom (?:\w+ ){0,3}(?:notice|postcard|letter)|\b(?:ID|PIN)s?\b.*\brequired/i;

const readEntry = (line: string): Candidate[] => {
  const [, fullName = "", link = "", notes = ""] =
    /^- \[(.+)\]\((\S+)\): Deadline: (.+)$/.exec(line.trim()) ?? [];
  const url = casePage(link, directory.site);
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
      source: directory.site,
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

export const tooFew = (count: number, site: string) =>
  new Error(
    `DeClawter could read only ${count} settlements from the list on ${site}. The page may have changed`,
  );

export const openPart = (text: string) => {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === listHeading);
  const rest = start < 0 ? [] : lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return rest.slice(0, end < 0 ? undefined : end);
};

export const readDirectory = async ({ text }: Page): Promise<Listed> => {
  const listed = openPart(text).filter((line) => line.trim().startsWith("- ["));
  const entries: Candidate[] = [];
  for (const entry of listed.flatMap(readEntry)) {
    if (!entries.some(({ key, fullName }) => key === entry.key || fullName === entry.fullName)) {
      entries.push(entry);
    }
  }
  if (entries.length < directory.fewest) throw tooFew(entries.length, directory.site);
  return {
    candidates: entries,
    refused: listed.filter((line) => readEntry(line).length === 0 && !nothingToClaim.test(line)),
  };
};
