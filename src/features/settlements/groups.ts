import type { Work } from "../../core/feature.ts";
import { ownDomain } from "../../core/sites.ts";
import { type Candidate, money } from "./candidate.ts";

export type Group = Candidate[];

const hostOf = ({ host }: URL) => host.replace(/^www\./, "");

const pathOf = ({ pathname, searchParams }: URL) => {
  const query = [...searchParams].filter(([name]) => !name.startsWith("utm_")).map((pair) => pair.join("="));
  return `${pathname.replace(/\/+$/, "")}${query.length > 0 ? `?${query.join("&")}` : ""}`;
};

const addressOf = (url: URL) => `${hostOf(url)}${pathOf(url)}`;

const isSameAddress = (one: URL, two: URL) =>
  hostOf(one) === hostOf(two) && (pathOf(one) === pathOf(two) || !pathOf(one) || !pathOf(two));

const ordinary = new Set(
  "a an and class action of for in lawsuit on settlement settlements the to".split(" "),
);
const wordsOf = ({ fullName }: Candidate) => {
  const [title = ""] = fullName.split(" — ");
  const words =
    title
      .replace(money, "")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((word) => !ordinary.has(word)));
};

const isSameName = (one: Candidate, two: Candidate) => {
  const [first, second] = [wordsOf(one), wordsOf(two)].toSorted((a, b) => a.size - b.size);
  return !!first?.size && [...first].every((word) => second?.has(word));
};

const isSame = (one: Candidate, two: Candidate) => {
  if (one.key && one.key === two.key) return true;
  const sameDay = one.deadline === two.deadline;
  if (!one.claim || !two.claim) return sameDay && isSameName(one, two);
  if (hostOf(one.claim) === hostOf(two.claim)) return sameDay || isSameAddress(one.claim, two.claim);
  const domain = ownDomain(one.claim.host);
  return !!domain && domain === ownDomain(two.claim.host) && sameDay && isSameName(one, two);
};

export const groupSame = (candidates: Candidate[]): Group[] => {
  const groups: Group[] = [];
  for (const candidate of candidates) {
    const group = groups.find((members) => members.some((member) => isSame(member, candidate)));
    if (group) group.push(candidate);
    else groups.push([candidate]);
  }
  return groups;
};

export const askable = (group: Group) => {
  const ready = group.filter(({ rule }) => rule);
  return ready.find(({ claim }) => claim) ?? ready[0];
};

export const inOrder = (groups: Group[]) => {
  const first = (group: Group) => askable(group) ?? group[0];
  return groups.toSorted((a, b) => {
    const [one, two] = [first(a), first(b)];
    return (
      Number(one?.rule?.reach === "narrow") - Number(two?.rule?.reach === "narrow") ||
      Number(one?.proofNeeded ?? false) - Number(two?.proofNeeded ?? false) ||
      (one?.deadline ?? 0) - (two?.deadline ?? 0)
    );
  });
};

export const keysOf = (group: Group) =>
  group.flatMap(({ key, claim }) => [
    ...(key ? [key] : []),
    ...(claim ? [hostOf(claim), addressOf(claim)] : []),
  ]);

export const isClaimed = (work: Work, group: Group) =>
  group.some(({ key, claim }) => {
    if (key && work.lastDone(key)) return true;
    if (!claim) return false;
    if (work.lastDone(addressOf(claim))) return true;
    const before = work.lastDone(hostOf(claim));
    const start = URL.parse(before?.plan.start ?? "");
    return !!before && (!start || isSameAddress(start, claim));
  });

export const keyFor = (work: Work, { key = "", claim }: Candidate, groups: Group[]) => {
  if (!claim) return key;
  const host = hostOf(claim);
  const neighbours = groups.filter((group) =>
    group.some((each) => each.claim && hostOf(each.claim) === host),
  );
  return neighbours.length > 1 || work.lastDone(host) ? addressOf(claim) : host;
};
