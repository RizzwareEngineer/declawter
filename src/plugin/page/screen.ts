import type { Details, Kind } from "../../core/types.ts";
import type { ActivityView, FindingView, PlanView } from "../contract.ts";
import type { Refusal } from "./list.ts";
import type { Everything } from "./load.ts";

export type Letter = { status: "idle" | "reading" | "failed"; message: string; url?: string };
export type Picture = { status: "loading" | "shown" | "failed"; text: string };

export type Requests = { count: number; entries: ActivityView[] };

export type Screen = {
  overview: Everything | undefined;
  readAt: number;
  online: boolean;
  problem: string;
  view: "list" | "record";
  skippedStart: boolean;
  order: string[];
  chosen: ReadonlySet<string>;
  seenOpen: ReadonlySet<string>;
  goneBefore: number;
  opened: ReadonlySet<string>;
  refusals: ReadonlyMap<string, Refusal>;
  busy: ReadonlySet<string>;
  letter: Letter;
  requests: ReadonlyMap<string, Requests>;
  pictures: ReadonlyMap<string, Picture>;
  spoken: string;
};

export type Acts = {
  show: (view: Screen["view"]) => void;
  choose: (ids: string[], chosen: boolean) => void;
  toggle: (key: string) => void;
  review: (findings: FindingView[]) => void;
  reviewSearch: (kind: Kind, title: string, plan: PlanView) => void;
  search: (kind: Kind) => void;
  dismiss: (finding: FindingView) => void;
  restore: (finding: FindingView) => void;
  finishStep: (id: string, company: string) => void;
  copy: (text: string) => void;
  addLetter: (file: File | undefined) => void;
  editDetails: () => void;
  start: (details: Details, kinds: Kind[], confirmed: ReadonlySet<Kind>) => void;
  skipStart: () => void;
  showPicture: (jobId: string) => void;
  retry: () => void;
  goTo: (id: string) => void;
};

export type Parts = { screen: Screen; overview: Everything; act: Acts; now: number };
