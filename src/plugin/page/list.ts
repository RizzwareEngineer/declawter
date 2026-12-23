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
  question?: string;
  letter?: string;
  brokers: string[];
  sources: string[];
  subjects: string[];
  proof: { subject: string; at: number }[];
  notes: { label: string; text: string }[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const readFacts = (facts: Record<string, unknown>): Facts => {
  const { currency, complaint, caseUrl, question, letter } = facts;
  const numbers = (["price", "priceBefore", "yearly", "trialEnds", "deadline", "emails"] as const).flatMap(
    (name) => (Number.isFinite(facts[name]) ? [[name, facts[name]]] : []),
  );
  return {
    ...(Object.fromEntries(numbers) as Partial<Facts>),
    ...(isText(currency) && /^[A-Z]{3}$/.test(currency) ? { currency } : {}),
    ...(isText(complaint) ? { complaint } : {}),
    ...(isText(caseUrl) ? { caseUrl } : {}),
    ...(isText(question) ? { question } : {}),
    ...(isText(letter) ? { letter } : {}),
    brokers: listOf(facts.brokers).filter(isText),
    sources: listOf(facts.sources).filter(isText),
    subjects: listOf(facts.subjects).filter(isText),
    proof: listOf(facts.proof).flatMap((item) =>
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

const isClosed = (finding: FindingView, now: number) => {
  const { deadline } = readFacts(finding.facts);
  return deadline !== undefined && deadline < new Date(now).setHours(0, 0, 0, 0) && canChoose(finding);
};

export const onList = (findings: FindingView[], seenOpen: ReadonlySet<string>, now: number) =>
  findings.filter(
    (finding) =>
      (finding.status === "open" && !isClosed(finding, now)) ||
      (finding.status === "gone" && seenOpen.has(finding.id)),
  );

export type Refusal = { reason: string; jobId: string | undefined };

export const standing = (refusal: Refusal | undefined, { job }: FindingView) =>
  refusal && refusal.jobId === job?.id ? refusal.reason : undefined;

const byValue = (a: FindingView, b: FindingView) => {
  const [one, two] = [readFacts(a.facts), readFacts(b.facts)];
  const value = ({ yearly, price }: Facts) => yearly ?? price ?? 0;
  return (
    Number(two.complaint !== undefined) - Number(one.complaint !== undefined) ||
    value(two) - value(one) ||
    Number(a.facts.reach === "narrow") - Number(b.facts.reach === "narrow") ||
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

const isTrial = ({ title, facts }: FindingView) =>
  title.startsWith("Trial") || (Number.isFinite(facts.trialEnds) && !Number.isFinite(facts.lastCharge));

export const yearlyOf = (findings: FindingView[]): { sums: Money[]; without: number } => {
  const cents = new Map<string, number>();
  let without = 0;
  for (const finding of findings) {
    if (isTrial(finding)) continue;
    const { yearly, currency } = readFacts(finding.facts);
    if (yearly === undefined || !currency) without += 1;
    else cents.set(currency, (cents.get(currency) ?? 0) + Math.round(yearly * 100));
  }
  const sums = [...cents].map(([currency, sum]) => ({ currency, amount: sum / 100 }));
  return { sums: sums.sort((a, b) => b.amount - a.amount), without };
};

export const removed = (findings: FindingView[]) =>
  findings.filter(({ status, job }) => status === "gone" && job?.status === "done");

export const cancelled = (findings: FindingView[]) =>
  removed(findings).filter(({ kind }) => kind === "subscription");

export const isSearching = ({ approved, last }: SearchView) =>
  approved && (last?.status === "waiting" || last?.status === "running");

export const isFirstVisit = ({ searches, findings, jobs }: Everything) =>
  findings.length === 0 && jobs.length === 0 && searches.every(({ approved }) => !approved);
