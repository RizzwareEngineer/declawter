import { safeLink } from "../core/common.ts";
import type { Feature } from "../core/feature.ts";
import { planHash } from "../core/plan.ts";
import type { State } from "../core/state.ts";
import { type Details, detailNames, type Job, type Opening, type Plan } from "../core/types.ts";
import type { ActivityView, FindingView, JobView, Overview, PlanView, StepView } from "./contract.ts";

const plain = (value: unknown): unknown => {
  if (typeof value === "string")
    return value.replace(/\{\{\s*([a-z ]+?)\s*\}\}/gi, (_all, name: string) => `your ${name.toLowerCase()}`);
  if (Array.isArray(value)) return value.map(plain);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, plain(item)]));
};
const forPeople = <Value>(value: Value) => plain(value) as Value;

const viewOpening = (opening: Opening): PlanView["opens"][number] => {
  switch (opening.type) {
    case "gmail-read":
      return { type: opening.type };
    case "gmail-trash":
      return { type: opening.type, messages: opening.messages.length };
    case "gmail-send":
      return {
        type: opening.type,
        to: opening.to.map(({ name, address }) => `${name} (${address})`),
        letter: `Subject: ${opening.subject}\n\n${opening.text}`,
      };
    case "read-file":
      return { type: opening.type, site: opening.site, address: `https://${opening.site}${opening.path}` };
    case "one-request": {
      const { type, site, path, query } = opening;
      return { type, site, address: `https://${site}${path}${query ? `?${query}` : ""}` };
    }
    default:
      return { type: opening.type, site: opening.site };
  }
};

const planTexts = (plan: Plan): Omit<PlanView, "hash"> => ({
  title: plan.title,
  steps: plan.steps,
  opens: plan.openings.map(viewOpening),
  details: plan.details,
  ...(plan.start ? { start: plan.start } : {}),
  ...(plan.login ? { login: plan.login.site } : {}),
  ...(plan.confirm ? { confirm: plan.confirm } : {}),
});

export const viewPlan = (plan: Plan): PlanView => ({ hash: planHash(plan), ...forPeople(planTexts(plan)) });

type Counts = { allowed: number; blocked: number };

const viewJob = (job: Job, hasPicture: boolean, { allowed, blocked }: Counts): JobView => ({
  id: job.id,
  kind: job.kind,
  title: forPeople(job.plan.title),
  status: job.status,
  summary: forPeople(job.summary),
  createdAt: job.createdAt,
  proven: job.proof.prover === "within_boundary",
  closed: job.proof.closed === true,
  hasPicture,
  allowed,
  blocked,
  ...(job.proof.partRecord === true ? { partRecord: true } : {}),
  ...(job.findingId ? { findingId: job.findingId } : {}),
  ...(job.startedAt === null ? {} : { startedAt: job.startedAt }),
  ...(job.endedAt === null ? {} : { endedAt: job.endedAt }),
});

export const createViews = (parts: {
  state: State;
  features: Feature[];
  details: () => Details;
  hasPicture: (jobId: string) => boolean;
}) => {
  const { state, features, details, hasPicture } = parts;

  const viewer = () => {
    const counts = state.activityCounts();
    return (job: Job) => viewJob(job, hasPicture(job.id), counts.get(job.id) ?? { allowed: 0, blocked: 0 });
  };

  return {
    overview: (): Overview => {
      const view = viewer();
      const known = details();
      return {
        knownDetails: detailNames.filter((name) => known[name]),
        searches: features.flatMap(({ kind, title, scan }) => {
          if (!scan) return [];
          const last = state.lastScan(kind);
          return [
            {
              kind,
              title,
              plan: viewPlan(scan.plan),
              approved: state.isScanApproved(kind, scan.plan),
              ...(last ? { last: view(last) } : {}),
            },
          ];
        }),
      };
    },
    findings: (): FindingView[] => {
      const view = viewer();
      const newest = new Map<string, Job>();
      for (const job of state.jobs())
        if (job.findingId && !newest.has(job.findingId)) newest.set(job.findingId, job);
      return state.findings().map(({ plan, ...finding }) => {
        const job = newest.get(finding.id);
        return { ...forPeople(finding), plan: viewPlan(plan), ...(job ? { job: view(job) } : {}) };
      });
    },
    steps: (): StepView[] => {
      const companies = new Map(state.findings().map(({ id, company }) => [id, company]));
      return state.steps().map(({ id, jobId, reason, link }) => {
        const { kind, findingId, plan } = state.job(jobId);
        const company = companies.get(findingId ?? "") ?? plan.title;
        return {
          id,
          jobId,
          kind,
          company: forPeople(company),
          reason: forPeople(reason),
          ...(link && safeLink(link) ? { link } : {}),
        };
      });
    },
    jobs: (): JobView[] => state.jobs().map(viewer()),
    activity: (jobId: string): ActivityView[] =>
      state.activity(jobId).map(({ jobId: _, ...entry }) => forPeople(entry)),
  };
};
