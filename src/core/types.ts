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

export type Opening =
  | { type: "gmail-read" }
  | { type: "gmail-trash"; messages: string[] }
  | { type: "read-site"; site: string }
  | { type: "use-site"; site: string }
  | { type: "one-request"; site: string; path: string; query: Record<string, string> };

export type Plan = {
  title: string;
  steps: string[];
  openings: Opening[];
  details: DetailName[];
  login?: string;
  confirm?: string;
};

export type Finding = {
  id: string;
  kind: Kind;
  company: string;
  title: string;
  facts: Record<string, unknown>;
  plan: Plan;
  status: "open" | "dismissed" | "gone";
  foundAt: number;
};

export type JobType = "scan" | "remove" | "recheck";

export type Job = {
  id: string;
  approvalId: string;
  kind: Kind;
  findingId: string | null;
  type: JobType;
  status: "waiting" | "running" | "needs-person" | "done" | "failed";
  sandbox: string | null;
  summary: string;
  proof: Record<string, unknown>;
  createdAt: number;
  endedAt: number | null;
};

export type HumanStep = {
  id: string;
  jobId: string;
  reason: string;
  link: string | null;
  doneAt: number | null;
};

export type Activity = {
  jobId: string;
  at: number;
  verdict: "allowed" | "blocked";
  method: string;
  target: string;
  reason: string;
};
