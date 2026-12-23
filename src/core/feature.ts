import type { Static, TSchema } from "typebox";
import type { Result } from "./state.ts";
import type { DetailName, Finding, Found, Job, Kind, Known, NewFacts, Plan } from "./types.ts";

export type Report = {
  outcome: "done" | "needs-person" | "needs-site" | "failed";
  summary: string;
  reason?: string;
  link?: string;
  site?: string;
};

export type Page = { text: string; links: { text: string; url: string }[] };

export type Search = { found: Found[]; over?: string[]; facts?: NewFacts[]; note?: string };

export type Work = {
  job: Job;
  signal: AbortSignal;
  detail: (name: DetailName) => string;
  lastDone: (key: string) => Job | undefined;
  known: () => Known[];
  asked: () => ReadonlyMap<string, number>;
  noteAsked: (address: string, at?: number) => void;
  run: (argv: string[], options?: { input?: string; timeoutMs?: number }) => Promise<string>;
  read: (url: string) => Promise<Page>;
  lastPage: () => Promise<Page>;
  judge: <Schema extends TSchema>(question: {
    instructions: string;
    data: unknown;
    schema: Schema;
  }) => Promise<Static<Schema>>;
  browse: (task: { goal: string; start: string }) => Promise<Result>;
};

export type Feature<Answer extends Found[] | Search = Found[] | Search> = {
  kind: Kind;
  title: string;
  scan?: { plan: Plan; find: (work: Work) => Promise<Answer> };
  remove: (work: Work, finding: Finding) => Promise<Result>;
};
