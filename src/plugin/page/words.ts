import type { DetailName } from "../../core/types.ts";
import type { FindingView, PlanView, SearchView } from "../contract.ts";
import { isSearching, type Money, readFacts, stateOf } from "./list.ts";

const day = 24 * 60 * 60_000;
const mostAtOnce = 200;
const soon = 14;

export const count = (amount: number, one: string, many = `${one}s`) =>
  `${amount.toLocaleString("en-US")} ${amount === 1 ? one : many}`;

export const join = (words: string[]) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

export const money = ({ amount, currency }: Money) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
};
export const moneys = (sums: Money[]) => join(sums.map(money));

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);
const daysBetween = (from: number, to: number) => Math.round((startOfDay(to) - startOfDay(from)) / day);

export const clock = (time: number) =>
  new Date(time).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");

export const when = (time: number, now: number) => {
  const past = daysBetween(time, now);
  if (past === 0) return `today at ${clock(time)}`;
  if (past === 1) return `yesterday at ${clock(time)}`;
  const isThisYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  return `on ${new Date(time).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    ...(isThisYear ? {} : { year: "numeric" }),
  })}`;
};

export const rowText = (finding: FindingView, refusal?: string) => {
  const summary = finding.job?.summary ?? "";
  switch (stateOf(finding)) {
    case "gone":
      return summary || "Gone";
    case "waiting":
      return "Waiting for its turn";
    case "running":
      return "Working on it now";
    case "needs-person":
      return `Your turn. ${summary}`.trim();
    case "failed":
      return refusal ?? `This did not work. ${summary}`.trim();
    default:
      return refusal ?? finding.title;
  }
};

const endMark = (what: string, over: string, ends: number | undefined, now: number) => {
  if (ends === undefined) return [];
  const left = daysBetween(now, ends);
  if (left < 0) return [over];
  if (left === 0) return [`${what} today`];
  return left <= soon ? [`${what} in ${count(left, "day")}`] : [];
};

export const marksOf = ({ facts, cameBack }: FindingView, now: number) => {
  const { complaint, priceBefore, trialEnds, deadline } = readFacts(facts);
  return [
    ...(complaint ? ["Charged after you cancelled"] : []),
    ...(cameBack ? ["Came back"] : []),
    ...(priceBefore === undefined ? [] : ["Price went up"]),
    ...endMark("Trial ends", "Trial is over", trialEnds, now),
    ...endMark("Closes", "Closed", deadline, now),
  ];
};

const openingWords = ({ type, site = "An unnamed site", messages = 0 }: PlanView["opens"][number]) => {
  switch (type) {
    case "gmail-read":
      return "Your Gmail, only to read";
    case "gmail-trash":
      return `Your Gmail, only to move ${count(messages, "email")} to the trash`;
    case "read-site":
      return `${site}, only to read`;
    case "use-site":
      return `${site}, to read it and fill in forms`;
    case "one-request":
      return `${site}, for one single request`;
  }
};

const sitesIn = (opens: PlanView["opens"]) => opens.flatMap(({ site }) => (site ? [site] : []));

export const planWords = ({ opens, details, login }: PlanView, known: DetailName[]) => {
  const visited = sitesIn(opens.filter(({ type }) => type !== "one-request"));
  const takers = join(visited.length > 0 ? visited : sitesIn(opens));
  const missing = details.filter((name) => !known.includes(name));
  return {
    opens: opens.length === 0 ? ["Nothing"] : opens.map(openingWords),
    sends:
      details.length === 0
        ? "None of your details"
        : `Your ${join(details)}${takers && `, only to ${takers}`}`,
    login: login ? `Your saved login, only on ${login}` : "No saved login",
    missing:
      missing.length === 0 ? "" : `You have not filled in your ${join(missing)}, so this may stop halfway`,
  };
};

export const reachWords = (plans: PlanView[]) => {
  const opens = plans.flatMap((plan) => plan.opens);
  const sites = new Set(sitesIn(opens)).size;
  const places = [
    ...(sites > 0 ? [count(sites, "site")] : []),
    ...(opens.some(({ type }) => type.startsWith("gmail-")) ? ["your Gmail"] : []),
  ];
  const details = [...new Set(plans.flatMap((plan) => plan.details))];
  const joint = places.length > 0 ? ", and" : " and";
  const sends = details.length > 0 ? `may send your ${join(details)}` : "sends none of your details";
  return `DeClawter opens ${join(places) || "no site"}${joint} ${sends}.`;
};

export type Shown = { id: string; plan: PlanView };

export const approvalsFor = (shown: Shown[], confirmed: ReadonlySet<string>) =>
  shown.flatMap(({ id, plan }) => {
    const isConfirmed = plan.confirm !== undefined && confirmed.has(id);
    return plan.confirm && !isConfirmed ? [] : [{ id, hash: plan.hash, confirmed: isConfirmed }];
  });

export const inBatches = <Item>(items: Item[]) =>
  Array.from({ length: Math.ceil(items.length / mostAtOnce) }, (_, index) =>
    items.slice(index * mostAtOnce, (index + 1) * mostAtOnce),
  );

export const safeLink = (link: string | undefined) => {
  const url = URL.parse(link ?? "");
  if (!url || url.username || url.password) return undefined;
  return url.protocol === "https:" || url.protocol === "mailto:" ? url.href : undefined;
};

export const linkWords = (link: string) => {
  const url = new URL(link);
  return url.protocol === "mailto:" ? "Open the email" : `Open ${url.host}`;
};

export const askWords = (findings: Pick<FindingView, "kind" | "company">[]) => {
  const [first] = findings;
  const claims = findings.filter(({ kind }) => kind === "settlement").length;
  if (findings.length === 1 && first)
    return claims
      ? { title: `File a claim for ${first.company}?`, one: "File this claim", yes: () => "Yes, file it" }
      : { title: `Get rid of ${first.company}?`, one: "Get rid of this one", yes: () => "Yes, do this" };
  const verb = claims === 0 ? "get rid of" : claims === findings.length ? "claim" : "do";
  const start = verb.replace(/^./, (letter) => letter.toUpperCase());
  return {
    title: `${start} these ${findings.length}?`,
    one: `${start} these ${findings.length}`,
    yes: (ready: number) => `Yes, ${verb} ${ready}`,
  };
};

export const headline = (counts: {
  open: number;
  underWay: number;
  steps: number;
  gone: number;
  searching: boolean;
  searches: number;
}) => {
  const { open, underWay, steps, gone, searching, searches } = counts;
  if (open > 0) return `${count(open, "thing")} to get rid of.`;
  if (underWay > 0) return `Working on the last ${underWay}.`;
  if (steps > 0) return "Only your part is left.";
  if (searching) return "Searching.";
  if (gone > 0) return "Nothing left on the list.";
  return searches > 0 ? "Nothing on the list." : "No search is on yet.";
};

const endOf = ({ endedAt, createdAt }: { endedAt?: number; createdAt: number }) => endedAt ?? createdAt;

export const searchWords = (search: SearchView, now: number) => {
  const { approved, last } = search;
  if (!approved) return "The daily search is off.";
  if (!last) return "The search starts in a moment.";
  if (isSearching(search)) return "Searching now.";
  const time = when(endOf(last), now);
  return last.status === "done"
    ? `Searched ${time}. ${last.summary}.`
    : `The search failed ${time}. ${last.summary}.`;
};

export const emptyWords = (search: SearchView, now: number) => {
  const { approved, last } = search;
  if (!approved) return "DeClawter does not look for these yet.";
  if (isSearching(search)) return "Searching now. What it finds shows up here.";
  return last?.status === "done"
    ? `Nothing open. Searched ${when(endOf(last), now)}, and again every day.`
    : searchWords(search, now);
};
