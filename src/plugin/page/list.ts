import type { Kind } from "../../core/types.ts";
import type { FindingView, SearchView } from "../contract.ts";
import type { Everything } from "./load.ts";

export const kindTitles: Record<Kind, string> = {
  subscription: "Subscriptions",
  settlement: "Class actions",
  broker: "Data brokers",
  inbox: "Marketing mail",
  postal: "Junk mail",
};
const kindOrder = Object.keys(kindTitles) as Kind[];

const noteLabels = {
  why: "Why it fits",
  lasts: "Lasts",
  takes: "Takes",
  limit: "Limit",
  phone: "Phone",
  address: "Address",
  email: "Email",
  number: "Number on the letter",
};

export type Money = { amount: number; currency: string };
export type Facts = {
  price?: number;
  priceBefore?: number;
  yearly?: number;
  currency?: string;
  trialEnds?: number;
  deadline?: number;
  emails?: number;
  complaint?: string;
  caseUrl?: string;
  subjects: string[];
  proof: { subject: string; at: number }[];
  notes: { label: string; text: string }[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const readFacts = (facts: Record<string, unknown>): Facts => {
  const { currency, complaint, caseUrl } = facts;
  const numbers = (["price", "priceBefore", "yearly", "trialEnds", "deadline", "emails"] as const).flatMap(
    (name) => (Number.isFinite(facts[name]) ? [[name, facts[name]]] : []),
  );
  return {
    ...(Object.fromEntries(numbers) as Partial<Facts>),
    ...(isText(currency) && /^[A-Z]{3}$/.test(currency) ? { currency } : {}),
    ...(isText(complaint) ? { complaint } : {}),
    ...(isText(caseUrl) ? { caseUrl } : {}),
    subjects: listOf(facts.subjects).filter(isText),
    proof: listOf(facts.proof ?? facts.evidence).flatMap((item) =>
      isRecord(item) && isText(item.subject) && typeof item.at === "number"
        ? [{ subject: item.subject, at: item.at }]
        : [],
    ),
    notes: Object.entries(noteLabels).flatMap(([name, label]) => {
      const text = facts[name];
      return isText(text) ? [{ label, text }] : [];
    }),
  };
};

export type RowState = "open" | "waiting" | "running" | "needs-person" | "failed" | "gone" | "kept";

export const stateOf = ({ status, job }: FindingView): RowState => {
  if (status === "gone") return "gone";
  if (status === "dismissed") return "kept";
  return job && job.status !== "done" ? job.status : "open";
};

export const canChoose = (finding: FindingView) => ["open", "failed"].includes(stateOf(finding));

export const onList = (findings: FindingView[], seenOpen: ReadonlySet<string>) =>
  findings.filter(({ id, status }) => status === "open" || (status === "gone" && seenOpen.has(id)));

const byValue = (a: FindingView, b: FindingView) => {
  const [one, two] = [readFacts(a.facts), readFacts(b.facts)];
  const value = ({ yearly, price }: Facts) => yearly ?? price ?? 0;
  return (
    Number(two.complaint !== undefined) - Number(one.complaint !== undefined) ||
    value(two) - value(one) ||
    (one.deadline ?? 0) - (two.deadline ?? 0) ||
    (two.emails ?? 0) - (one.emails ?? 0) ||
    b.seenAt - a.seenAt ||
    (a.id < b.id ? -1 : 1)
  );
};

export const arrange = (before: string[], findings: FindingView[]) => {
  const places = new Map(before.map((id, index) => [id, index]));
  const placeOf = ({ id }: FindingView) => places.get(id) ?? -1;
  const arranged = findings.filter(({ id }) => places.has(id)).sort((a, b) => placeOf(a) - placeOf(b));
  for (const fresh of findings.filter(({ id }) => !places.has(id)).sort(byValue)) {
    const place = arranged.findIndex((known) => byValue(fresh, known) < 0);
    arranged.splice(place < 0 ? arranged.length : place, 0, fresh);
  }
  return arranged;
};

export type Section = { kind: Kind; title: string; findings: FindingView[]; search?: SearchView };

export const sectionsOf = (searches: SearchView[], findings: FindingView[]): Section[] =>
  kindOrder.flatMap((kind) => {
    const search = searches.find((candidate) => candidate.kind === kind);
    const own = findings.filter((finding) => finding.kind === kind);
    if (!search && own.length === 0) return [];
    return [{ kind, title: kindTitles[kind], findings: own, ...(search ? { search } : {}) }];
  });

export const yearlyOf = (findings: FindingView[]): { sums: Money[]; without: number } => {
  const cents = new Map<string, number>();
  let without = 0;
  for (const { facts } of findings) {
    const { yearly, currency } = readFacts(facts);
    if (yearly === undefined || !currency) without += 1;
    else cents.set(currency, (cents.get(currency) ?? 0) + Math.round(yearly * 100));
  }
  const sums = [...cents].map(([currency, sum]) => ({ currency, amount: sum / 100 }));
  return { sums: sums.sort((a, b) => b.amount - a.amount), without };
};

export const cancelled = (findings: FindingView[]) =>
  findings.filter(
    ({ kind, status, job }) => kind === "subscription" && status === "gone" && job?.status === "done",
  );

export const isSearching = ({ approved, last }: SearchView) =>
  approved && (last?.status === "waiting" || last?.status === "running");

export const isFirstVisit = ({ searches, findings, jobs }: Everything) =>
  findings.length === 0 && jobs.length === 0 && searches.every(({ approved }) => !approved);
