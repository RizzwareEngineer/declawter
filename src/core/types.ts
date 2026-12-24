export const kinds = ["inbox", "subscription", "settlement", "broker", "postal"] as const;
export type Kind = (typeof kinds)[number];

export const detailNames = [
  "full name",
  "email",
  "phone",
  "street address",
  "city",
  "state",
  "zip code",
  "birth date",
] as const;
export type DetailName = (typeof detailNames)[number];

export type Details = Partial<Record<DetailName, string[]>>;

export type Login = { name: string; site: string };

export type Recipient = { name: string; address: string };

export type Opening =
  | { type: "gmail-read" }
  | { type: "gmail-trash"; messages: string[] }
  | { type: "gmail-send"; to: Recipient[]; subject: string; text: string }
  | { type: "read-site"; site: string }
  | { type: "read-file"; site: string; path: string }
  | { type: "use-site"; site: string }
  | { type: "one-request"; site: string; path: string; query: string; body: string };

export const needsDetails = (openings: { type: Opening["type"] }[]) =>
  openings.some(({ type }) => type === "read-site" || type === "read-file" || type === "use-site");

export type Plan = {
  title: string;
  steps: string[];
  openings: Opening[];
  details: DetailName[];
  start?: string;
  login?: Login;
  confirm?: string;
};

export type Found = {
  key: string;
  company: string;
  title: string;
  facts: Record<string, unknown>;
  plan: Plan;
  seenAt: number;
};

export type Finding = Omit<Found, "key"> & {
  id: string;
  kind: Kind;
  status: "open" | "dismissed" | "gone";
  cameBack: boolean;
};

export type NewFacts = Pick<Found, "key" | "facts">;
export type Known = Finding & { isTried: boolean };

export type JobStatus = "waiting" | "running" | "needs-person" | "done" | "failed";
export type Job = {
  id: string;
  kind: Kind;
  findingId: string | null;
  plan: Plan;
  status: JobStatus;
  summary: string;
  proof: Record<string, unknown>;
  createdAt: number;
  endedAt: number | null;
};

export type Step = { id: string; jobId: string; reason: string; link: string | null; doneAt: number | null };

export type Activity = {
  jobId: string;
  at: number;
  verdict: "allowed" | "blocked";
  method: string;
  target: string;
  reason: string;
};
