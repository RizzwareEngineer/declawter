import { messageOf } from "../../core/common.ts";
import type { DetailName } from "../../core/types.ts";
import type { FindingView, PlanView, SearchView } from "../contract.ts";
import { isSearching, type Money, readFacts, stateOf } from "./list.ts";

const day = 24 * 60 * 60_000;
const soon = 14;

export const count = (amount: number, one: string, many = `${one}s`) =>
  `${amount.toLocaleString("en-US")} ${amount === 1 ? one : many}`;

export const join = (words: string[]) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

const lostConnection =
  /^(?:Failed to fetch|NetworkError\b|Load failed$|gateway (?:not connected|closed|client stopped|connection retired))/;

export const problemWords = (problem: unknown) => {
  const message = messageOf(problem);
  return lostConnection.test(message)
    ? "DeClawter does not answer. Check that OpenClaw runs, then try again"
    : message;
};

const capital = (text: string) => text.replace(/^./, (letter) => letter.toUpperCase());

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
      return finding.job?.status === "done" ? summary || "Gone" : "Not on offer any more";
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

export const marksOf = ({ kind, facts, cameBack }: FindingView, now: number) => {
  const { complaint, priceBefore, trialEnds, deadline } = readFacts(facts);
  return [
    ...(complaint ? ["Charged after you cancelled"] : []),
    ...(cameBack ? [kind === "broker" ? "Time to ask again" : "Came back"] : []),
    ...(kind === "inbox" && facts.kind === "newsletter" ? ["Newsletter"] : []),
    ...(priceBefore === undefined ? [] : ["Price went up"]),
    ...endMark("Trial ends", "Trial is over", trialEnds, now),
    ...endMark("Closes", "Closed", deadline, now),
  ];
};

const openingWords = ({
  type,
  site = "An unnamed site",
  address = site,
  messages = 0,
  recipients = 0,
}: PlanView["opens"][number]) => {
  switch (type) {
    case "gmail-read":
      return "Your Gmail, only to read";
    case "gmail-trash":
      return `Your Gmail, only to move ${count(messages, "email")} to the trash`;
    case "gmail-send":
      return `Your Gmail, only to send 1 email to each of ${count(recipients, "address", "addresses")}`;
    case "read-site":
      return `${site}, only to read`;
    case "use-site":
      return `${site}, to read it and fill in forms`;
    case "read-file":
      return `${address}, only to read this file`;
    case "one-request":
      return `${address}, for one single request`;
  }
};

const ownLink = "the sender's own link, which can hold your email address";
const hasOwnLink = (opens: PlanView["opens"]) => opens.some(({ type }) => type === "one-request");

const sitesIn = (opens: PlanView["opens"]) => opens.flatMap(({ site }) => (site ? [site] : []));

export const planWords = ({ opens, details, login }: PlanView, known: DetailName[]) => {
  const visited = sitesIn(opens.filter(({ type }) => type !== "one-request"));
  const addresses = opens.reduce((sum, { recipients = 0 }) => sum + recipients, 0);
  const takers =
    addresses > 0
      ? `the ${count(addresses, "address", "addresses")} on this list`
      : join(visited.length > 0 ? visited : sitesIn(opens));
  const missing = details.filter((name) => !known.includes(name));
  const sends = [
    ...(details.length > 0 ? [`your ${join(details)}${takers && `, only to ${takers}`}`] : []),
    ...(hasOwnLink(opens) ? [ownLink] : []),
  ];
  return {
    opens: opens.length === 0 ? ["Nothing"] : opens.map(openingWords),
    sends: sends.length === 0 ? "None of your details" : capital(sends.join(". Also ")),
    login: login ? `Your saved login, only on ${login}` : "No saved login",
    missing:
      missing.length === 0 ? "" : `You have not filled in your ${join(missing)}, so this may stop halfway`,
  };
};

export const startWords = ({ start }: PlanView) => {
  const url = URL.parse(start ?? "");
  if (!start || !url) return start ?? "";
  return url.protocol !== "mailto:" && url.pathname === "/" && !url.search && !url.hash ? "" : start;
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
  const sent = [
    ...(details.length > 0 ? [`your ${join(details)}`] : []),
    ...(hasOwnLink(opens) ? [ownLink] : []),
  ];
  const sends = sent.length > 0 ? `may send ${sent.join(" and ")}` : "sends none of your details";
  return `DeClawter opens ${join(places) || "no site"}${joint} ${sends}.`;
};

export type Shown = { id: string; plan: PlanView };

export const approvalsFor = (shown: Shown[], confirmed: ReadonlySet<string>) =>
  shown.flatMap(({ id, plan }) => {
    const isConfirmed = plan.confirm !== undefined && confirmed.has(id);
    return plan.confirm && !isConfirmed ? [] : [{ id, hash: plan.hash, confirmed: isConfirmed }];
  });

export const linkWords = (link: string) => {
  const url = new URL(link);
  return url.protocol === "mailto:" ? "Open the email" : `Open ${url.host}`;
};

export const keepWords = ({ kind, company }: FindingView) =>
  kind === "settlement"
    ? { short: "Not me", whole: "This is not me", label: `${company} does not fit me` }
    : { short: "Keep", whole: "Keep it", label: `Keep ${company}` };

type Asked = { kind: FindingView["kind"]; company: string; plan: Pick<PlanView, "opens"> };

const verbFor = ({ kind, plan }: Asked) => {
  if (plan.opens.length === 0) return "show";
  return kind === "settlement" ? "claim" : "get rid of";
};

export const askWords = (findings: Asked[]) => {
  const verbs = [...new Set(findings.map(verbFor))];
  const verb = verbs.length === 1 ? verbs[0] : "do";
  const [first] = findings;
  const only = findings.length === 1 ? first : undefined;
  if (verb === "show")
    return {
      title: only ? `Do your part for ${only.company}?` : `Do your part for these ${findings.length}?`,
      one: "Show me what to do",
      yes: () => "Yes, show me what to do",
    };
  if (only)
    return verb === "claim"
      ? { title: `File a claim for ${only.company}?`, one: "File this claim", yes: () => "Yes, file it" }
      : { title: `Get rid of ${only.company}?`, one: "Get rid of this one", yes: () => "Yes, do this" };
  const start = capital(verb ?? "do");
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
  if (open > 0) return `${count(open, "thing")} to decide.`;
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
