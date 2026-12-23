import { ownDomain } from "../../core/sites.ts";
import type { Known } from "../../core/types.ts";
import { type Candidate, money } from "./candidate.ts";

export type Trace = { source: string; key?: string; title: string; deadline: number; link?: string };
export type Group = { known?: Known; traces: Trace[]; members: Candidate[] };

const hostOf = ({ host }: URL) => host.replace(/^www\./, "");

const pathOf = ({ pathname, searchParams }: URL) => {
  const query = [...searchParams].filter(([name]) => !name.startsWith("utm_")).map((pair) => pair.join("="));
  return `${pathname.replace(/\/+$/, "")}${query.length > 0 ? `?${query.join("&")}` : ""}`;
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

const sharesWord = (one: Trace, two: Trace) =>
  ownWordsOf(one).some((word) =>
    ownWordsOf(two).some(
      (other) =>
        word === other ||
        (Math.min(word.length, other.length) > 3 && (word.startsWith(other) || other.startsWith(word))),
    ),
  );

const isSame = (one: Trace, two: Trace) => {
  if (one.key && one.key === two.key) return true;
  const isSameDay = one.deadline === two.deadline;
  const [first, second] = [URL.parse(one.link ?? ""), URL.parse(two.link ?? "")];
  if (!first || !second) return isSameDay && isSameName(one, two);
  if (hostOf(first) !== hostOf(second)) {
    const domain = ownDomain(first.host);
    return !!domain && domain === ownDomain(second.host) && isSameDay && isSameName(one, two);
  }
  const [path, other] = [pathOf(first), pathOf(second)];
  if (path && other) return path === other || (isSameDay && sharesWord(one, two));
  return isSameDay || sharesWord(one, two);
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

export const groupSame = (candidates: Candidate[], known: Known[]): Group[] => {
  const groups: Group[] = known.map((one) => ({ known: one, traces: tracesOf(one), members: [] }));
  for (const candidate of candidates) {
    const group = groups.find(({ traces }) => holdsSame(traces, candidate));
    if (group) {
      group.members.push(candidate);
      group.traces = [...group.traces, traceOf(candidate)];
    } else {
      groups.push({ traces: [traceOf(candidate)], members: [candidate] });
    }
  }
  return groups.filter(({ members }) => members.length > 0);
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
