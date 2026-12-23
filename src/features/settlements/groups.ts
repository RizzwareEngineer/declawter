import { ownDomain } from "../../core/sites.ts";
import type { Known } from "../../core/types.ts";
import { type Candidate, money } from "./candidate.ts";

export type Trace = { source: string; key?: string; title: string; deadline: number; link?: string };
export type Group = { known?: Known; traces: Trace[]; members: Candidate[]; isAlike?: boolean; twin?: Known };

const hostOf = ({ host }: URL) => host.replace(/^www\./, "");

const pathOf = ({ pathname, searchParams, hash }: URL) => {
  const query = [...searchParams].filter(([name]) => !name.startsWith("utm_")).map((pair) => pair.join("="));
  return `${pathname.replace(/\/+$/, "")}${query.length > 0 ? `?${query.join("&")}` : ""}${hash}`;
};

const ordinary = new Set(
  "a an and class action of for in lawsuit on settlement settlements the to".split(" "),
);
const common = new Set(
  "advertising antitrust breach consumer data false fees incident overcharge privacy recall security video".split(
    " ",
  ),
);
const wordsOf = ({ title }: Trace) => {
  const [name = ""] = title.split(" — ");
  const words =
    name
      .replace(money, "")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.filter((word) => !ordinary.has(word));
};
const ownWordsOf = (trace: Trace) => wordsOf(trace).filter((word) => !common.has(word));

const isSameName = (one: Trace, two: Trace) => {
  const [short, long] = [one, two].toSorted((a, b) => wordsOf(a).length - wordsOf(b).length);
  if (!short || !long || ownWordsOf(short).length === 0) return false;
  return wordsOf(short).every((word) => wordsOf(long).includes(word));
};

const hasSameWords = (one: Trace, two: Trace) =>
  isSameName(one, two) &&
  wordsOf(one).every((word) => wordsOf(two).includes(word)) &&
  wordsOf(two).every((word) => wordsOf(one).includes(word));

const sharesWord = (one: Trace, two: Trace, site = "") => {
  const [words, others] = [one, two].map((trace) =>
    ownWordsOf(trace).filter((word) => !site || (word.length > 3 && site.includes(word))),
  );
  return !!words?.some((word) =>
    others?.some(
      (other) =>
        word === other ||
        (Math.min(word.length, other.length) > 3 && (word.startsWith(other) || other.startsWith(word))),
    ),
  );
};

const linksOf = (one: Trace, two: Trace) => {
  const [first, second] = [URL.parse(one.link ?? ""), URL.parse(two.link ?? "")];
  return first && second ? { first, second, isSameHost: hostOf(first) === hostOf(second) } : undefined;
};

const isSame = (one: Trace, two: Trace) => {
  if (one.key && one.key === two.key) return true;
  const isSameDay = one.deadline === two.deadline;
  const links = linksOf(one, two);
  if (isSameName(one, two) && isSameDay) {
    const domain = links && ownDomain(links.first.host);
    return !links || links.isSameHost || (!!domain && domain === ownDomain(links.second.host));
  }
  if (!links?.isSameHost) return false;
  const [path, other] = [pathOf(links.first), pathOf(links.second)];
  if (path && path === other) return true;
  if (path && other && !isSameDay) return false;
  return sharesWord(one, two, links.first.host);
};

const isAlike = (one: Trace, two: Trace) => {
  const isSameDay = one.deadline === two.deadline;
  if (hasSameWords(one, two) || (isSameDay && isSameName(one, two))) return true;
  const links = linksOf(one, two);
  if (!links?.isSameHost) return false;
  const isSameLink = pathOf(links.first) === pathOf(links.second);
  return isSameLink || one.source !== two.source || (isSameDay && sharesWord(one, two));
};

export const traceOf = ({ source, key, fullName: title, deadline, claim }: Candidate): Trace => ({
  source,
  title,
  deadline,
  ...(key ? { key } : {}),
  ...(claim ? { link: claim.href } : {}),
});

export const tracesOf = ({ facts }: Known) => (facts.listed ?? []) as Trace[];

export const holdsSame = (traces: Trace[], candidate: Candidate) =>
  traces.some((trace) => isSame(trace, traceOf(candidate)));

export const holdsAlike = (traces: Trace[], candidate: Candidate) =>
  traces.some((trace) => isAlike(trace, traceOf(candidate)));

const isOnSameSite = (one: Trace, two: Trace) =>
  one.source !== two.source && one.deadline === two.deadline && !!linksOf(one, two)?.isSameHost;

export const isDecided = ({ isTried, status }: Known) => isTried || status === "dismissed";

const joined = (groups: Group[]): Group => {
  const known = groups.flatMap((group) => group.known ?? []);
  const first = known.find(isDecided) ?? known[0];
  return {
    ...(first ? { known: first } : {}),
    traces: groups.flatMap(({ traces }) => traces),
    members: groups.flatMap(({ members }) => members),
  };
};

const isOnOneList = (one: Group, two: Group) =>
  one.members.some(({ source }) => two.members.some((other) => other.source === source));

const isGroupDecided = ({ known }: Group) => !!known && isDecided(known);

const areOneCase = (one: Group, two: Group) =>
  !isGroupDecided(one) &&
  !isGroupDecided(two) &&
  !isOnOneList(one, two) &&
  one.traces.some((trace) => two.traces.some((other) => isOnSameSite(trace, other)));

export const groupSame = (candidates: Candidate[], known: Known[]): Group[] => {
  let groups: Group[] = known.map((one) => ({ known: one, traces: tracesOf(one), members: [] }));
  for (const candidate of candidates) {
    const same = new Set(groups.filter(({ traces }) => holdsSame(traces, candidate)));
    const own = { traces: [traceOf(candidate)], members: [candidate] };
    groups = [...groups.filter((group) => !same.has(group)), joined([...same, own])];
  }
  for (const group of [...groups]) {
    const other = groups.includes(group) && groups.find((one) => one !== group && areOneCase(one, group));
    if (other) groups = [...groups.filter((one) => one !== group && one !== other), joined([other, group])];
  }
  const decided = groups.filter(isGroupDecided);
  return groups
    .filter(({ members }) => members.length > 0)
    .map((group) => {
      if (isGroupDecided(group)) return group;
      const alike = decided.filter(({ traces }) =>
        group.members.some((member) => holdsAlike(traces, member)),
      );
      const twin = alike[0]?.known;
      return {
        ...group,
        isAlike: alike.some((other) => !isOnOneList(group, other)),
        ...(twin ? { twin } : {}),
      };
    });
};

export const askable = ({ members }: Group) => {
  const ready = members.filter(({ rule }) => rule);
  return ready.find(({ claim }) => claim) ?? ready[0];
};

export const inOrder = (groups: Group[]) => {
  const first = (group: Group) => askable(group) ?? group.members[0];
  return groups.toSorted((a, b) => {
    const [one, two] = [first(a), first(b)];
    return (
      Number(one?.rule?.reach === "narrow") - Number(two?.rule?.reach === "narrow") ||
      Number(one?.proofNeeded ?? false) - Number(two?.proofNeeded ?? false) ||
      (one?.deadline ?? 0) - (two?.deadline ?? 0)
    );
  });
};

export const keyOf = ({ facts }: Known) => String(facts.key);

export const keyFor = (
  { known, traces }: Group,
  { key, claim, deadline, name }: Candidate,
  used: Set<string>,
) => {
  if (known) return keyOf(known);
  const address = claim && `${hostOf(claim)}${pathOf(claim)}`;
  const keys = [address, key, ...traces.map((trace) => trace.key)].filter((one) => one !== undefined);
  return keys.find((one) => !used.has(one)) ?? `${keys[0]} ${name} ${deadline}`;
};
