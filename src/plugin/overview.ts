import type { Feature } from "../core/feature.ts";
import { planHash } from "../core/plan.ts";
import type { State } from "../core/state.ts";
import { type Details, detailNames, type Job, type Kind, type Opening, type Plan } from "../core/types.ts";
import type { JobView, Overview, PlanView } from "./contract.ts";

const viewOpening = (opening: Opening): PlanView["opens"][number] => {
  switch (opening.type) {
    case "gmail-read":
      return { type: opening.type };
    case "gmail-trash":
      return { type: opening.type, messages: opening.messages.length };
    default:
      return { type: opening.type, site: opening.site };
  }
};

export const viewPlan = (plan: Plan): PlanView => ({
  hash: planHash(plan),
  title: plan.title,
  steps: plan.steps,
  opens: plan.openings.map(viewOpening),
  details: plan.details,
  ...(plan.login ? { login: plan.login.site } : {}),
  ...(plan.confirm ? { confirm: plan.confirm } : {}),
});

const viewJob = (job: Job, hasPicture: (jobId: string) => boolean): JobView => ({
  id: job.id,
  kind: job.kind,
  title: job.plan.title,
  status: job.status,
  summary: job.summary,
  createdAt: job.createdAt,
  proven: job.proof.prover === "within_boundary",
  closed: job.proof.closed === true,
  hasPicture: hasPicture(job.id),
  ...(job.findingId ? { findingId: job.findingId } : {}),
  ...(job.startedAt === null ? {} : { startedAt: job.startedAt }),
  ...(job.endedAt === null ? {} : { endedAt: job.endedAt }),
});

const isOpenable = (link: string) => /^(https:\/\/|mailto:)/.test(link);

export const overviewOf = (parts: {
  state: State;
  features: Feature[];
  details: Details;
  hasPicture: (jobId: string) => boolean;
}): Overview => {
  const { state, features, details, hasPicture } = parts;
  const view = (job: Job) => viewJob(job, hasPicture);
  const jobs = state.jobs().map(view);
  const newest = new Map<string, JobView>();
  for (const job of jobs) if (job.findingId && !newest.has(job.findingId)) newest.set(job.findingId, job);
  const findings = state.findings();
  const companies = new Map(findings.map(({ id, company }) => [id, company]));
  const lastSearch = (kind: Kind) => {
    const job = state.lastScan(kind);
    return job ? { last: view(job) } : {};
  };
  return {
    knownDetails: detailNames.filter((name) => details[name]),
    searches: features.flatMap(({ kind, title, scan }) =>
      scan
        ? [
            {
              kind,
              title,
              plan: viewPlan(scan.plan),
              approved: state.isScanApproved(kind, scan.plan),
              ...lastSearch(kind),
            },
          ]
        : [],
    ),
    findings: findings.map(({ plan, ...finding }) => {
      const job = newest.get(finding.id);
      return { ...finding, plan: viewPlan(plan), ...(job ? { job } : {}) };
    }),
    steps: state.steps().map(({ id, jobId, reason, link }) => {
      const { kind, findingId, plan } = state.job(jobId);
      const company = companies.get(findingId ?? "") ?? plan.title;
      return { id, jobId, kind, company, reason, ...(link && isOpenable(link) ? { link } : {}) };
    }),
    jobs,
    activity: state.activity(),
  };
};
