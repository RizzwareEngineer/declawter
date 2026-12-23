import { defineFeatureContract } from "openclaw/plugin-sdk/feature-contract";
import { type Static, type TSchema, Type } from "typebox";
import { app } from "../app.ts";
import { commands } from "../core/browser.ts";
import { detailNames, kinds } from "../core/types.ts";
import { mostParts, partSize } from "./split.ts";

const oneOf = <const Values extends readonly string[]>(values: Values) =>
  Type.Unsafe<Values[number]>(Type.String({ enum: [...values] }));
const maybe = Type.Optional;
const id = Type.String({ minLength: 1, maxLength: 64 });
const hash = Type.String({ pattern: "^[0-9a-f]{64}$" });
const time = Type.Integer();
const nothing = Type.Object({});

const Kind = oneOf(kinds);
const DetailName = oneOf(detailNames);
const JobStatus = oneOf(["waiting", "running", "needs-person", "done", "failed"]);

const PlanView = Type.Object({
  hash: Type.String(),
  title: Type.String(),
  steps: Type.Array(Type.String()),
  opens: Type.Array(
    Type.Object({
      type: oneOf([
        "gmail-read",
        "gmail-trash",
        "gmail-send",
        "read-site",
        "read-file",
        "use-site",
        "one-request",
      ]),
      site: maybe(Type.String()),
      address: maybe(Type.String()),
      messages: maybe(Type.Integer()),
      to: maybe(Type.Array(Type.String())),
      letter: maybe(Type.String()),
    }),
  ),
  details: Type.Array(DetailName),
  start: maybe(Type.String()),
  login: maybe(Type.String()),
  confirm: maybe(Type.String()),
});
export type PlanView = Static<typeof PlanView>;

const JobView = Type.Object({
  id: Type.String(),
  kind: Kind,
  findingId: maybe(Type.String()),
  title: Type.String(),
  status: JobStatus,
  summary: Type.String(),
  createdAt: time,
  startedAt: maybe(time),
  endedAt: maybe(time),
  proven: Type.Boolean(),
  closed: Type.Boolean(),
  partRecord: maybe(Type.Boolean()),
  hasPicture: Type.Boolean(),
  allowed: Type.Integer(),
  blocked: Type.Integer(),
});
export type JobView = Static<typeof JobView>;

const FindingView = Type.Object({
  id: Type.String(),
  kind: Kind,
  company: Type.String(),
  title: Type.String(),
  facts: Type.Record(Type.String(), Type.Unknown()),
  plan: PlanView,
  seenAt: time,
  status: oneOf(["open", "dismissed", "gone"]),
  cameBack: Type.Boolean(),
  job: maybe(JobView),
});
export type FindingView = Static<typeof FindingView>;

const SearchView = Type.Object({
  kind: Kind,
  title: Type.String(),
  plan: PlanView,
  approved: Type.Boolean(),
  last: maybe(JobView),
});
export type SearchView = Static<typeof SearchView>;

const StepView = Type.Object({
  id: Type.String(),
  jobId: Type.String(),
  kind: Kind,
  company: Type.String(),
  reason: Type.String(),
  link: maybe(Type.String()),
});
export type StepView = Static<typeof StepView>;

const ActivityView = Type.Object({
  at: time,
  verdict: oneOf(["allowed", "blocked"]),
  method: Type.String(),
  target: Type.String(),
  reason: Type.String(),
});
export type ActivityView = Static<typeof ActivityView>;

const Overview = Type.Object({
  knownDetails: Type.Array(DetailName),
  searches: Type.Array(SearchView),
});
export type Overview = Static<typeof Overview>;

const from = Type.Integer({ minimum: 0 });
const pageOf = <Item extends TSchema>(item: Item) =>
  Type.Object({ items: Type.Array(item), version: Type.String(), next: maybe(Type.Integer()) });

const refusals = Type.Object({ refused: Type.Array(Type.Object({ id, reason: Type.String() })) });

export const contract = defineFeatureContract({
  pluginId: app.id,
  operations: {
    overview: {
      kind: "query",
      description: "What is set up: the searches and the names of the known details",
      input: nothing,
      output: Overview,
    },
    findings: {
      kind: "query",
      description:
        "The list, in pages. Ask again from `next` until an answer has none, and from 0 when `version` changed on the way",
      input: Type.Object({ from }),
      output: pageOf(FindingView),
    },
    steps: {
      kind: "query",
      description: "What only the person can do, in pages",
      input: Type.Object({ from }),
      output: pageOf(StepView),
    },
    jobs: {
      kind: "query",
      description: "The jobs, newest first, in pages",
      input: Type.Object({ from }),
      output: pageOf(JobView),
    },
    activity: {
      kind: "query",
      description: "What OpenShell allowed and blocked in one job, in pages",
      input: Type.Object({ jobId: id, from }),
      output: pageOf(ActivityView),
    },
    picture: {
      kind: "query",
      description: "One part of the last page that a job saw. All parts joined are a PNG in base64",
      input: Type.Object({ jobId: id, part: from }),
      output: Type.Object({ png: Type.String(), parts: Type.Integer() }),
    },
    approve: {
      kind: "action",
      description: "Approve the plans that the page showed. Each hash names one exact plan",
      input: Type.Object({
        items: Type.Array(Type.Object({ id, hash, confirmed: Type.Boolean() }), {
          minItems: 1,
          maxItems: 200,
        }),
      }),
      output: refusals,
    },
    "approve-search": {
      kind: "action",
      description: "Approve one daily search and start it",
      input: Type.Object({ kind: Kind, hash, confirmed: Type.Boolean() }),
      output: nothing,
    },
    search: {
      kind: "action",
      description: "Start an approved search now",
      input: Type.Object({ kind: Kind }),
      output: nothing,
    },
    dismiss: {
      kind: "action",
      description: "Take a finding off the list",
      input: Type.Object({ id }),
      output: nothing,
    },
    restore: {
      kind: "action",
      description: "Put a dismissed finding back on the list",
      input: Type.Object({ id }),
      output: nothing,
    },
    "finish-step": {
      kind: "action",
      description: "The person did this step",
      input: Type.Object({ id }),
      output: nothing,
    },
    "save-details": {
      kind: "action",
      description:
        "Save the person's details in a file that only they can read. An empty text keeps what is saved in its place. No operation shows them again",
      input: Type.Object({
        details: Type.Partial(
          Type.Object(
            Object.fromEntries(
              detailNames.map((name) => [
                name,
                Type.Array(Type.String({ maxLength: 200 }), { minItems: 1, maxItems: 5 }),
              ]),
            ) as Record<
              (typeof detailNames)[number],
              ReturnType<typeof Type.Array<ReturnType<typeof Type.String>>>
            >,
          ),
        ),
      }),
      output: nothing,
    },
    "read-letter": {
      kind: "action",
      description:
        "Read a photo of a paper letter and put its sender on the list. The parts joined are the photo in base64",
      input: Type.Object({
        type: oneOf(["image/jpeg", "image/png"]),
        parts: Type.Array(Type.String({ minLength: 1, maxLength: partSize }), {
          minItems: 1,
          maxItems: mostParts,
        }),
      }),
      output: Type.Object({ id: Type.String() }),
    },
    browser: {
      kind: "action",
      description: `Use the browser of your task. Each answer shows the page with a [ref=e12] on each part. Commands: "goto" with target = an address, or {{start}} for the start page; "click", "check", "uncheck" and "hover" with target = a ref such as e12; "fill" and "select" with target = a ref and text = the value; "press" with text = a key such as Enter; "find" with text = words to look for on the page; "snapshot", "go-back", "reload", "dialog-accept", "dialog-dismiss" and "tab-list" alone; "tab-select" with target = the number of a tab.`,
      input: Type.Object({
        command: oneOf(commands),
        target: maybe(Type.String({ maxLength: 2000 })),
        text: maybe(Type.String({ maxLength: 2000 })),
      }),
      output: Type.Object({ page: Type.String() }),
      tool: { name: `${app.id}_browser`, label: "Browser" },
    },
    report: {
      kind: "action",
      description: `End the task with its result. "done": a page confirms it. "needs-person": only the person can do the rest, such as a code, a CAPTCHA, a phone call or a password; give the reason and the link of the exact page. "needs-site": the browser was refused on another site that the task can't do without; give that site's host name. "failed": anything else.`,
      input: Type.Object({
        outcome: oneOf(["done", "needs-person", "needs-site", "failed"]),
        summary: Type.String({ minLength: 1, maxLength: 300 }),
        reason: maybe(Type.String({ maxLength: 300 })),
        link: maybe(Type.String({ maxLength: 2000 })),
        site: maybe(Type.String({ maxLength: 253 })),
      }),
      output: nothing,
      tool: { name: `${app.id}_report`, label: "Report" },
    },
  },
  events: { changed: nothing },
});
