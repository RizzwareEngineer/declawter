import type { TestPlaces } from "../openshell/policy.ts";
import type { Report } from "./feature.ts";
import { canOpen, isOnApprovedSite, ownDomain, whyClosed } from "./sites.ts";
import type { Result } from "./state.ts";
import type { Job, Plan } from "./types.ts";

const mostRelated = 5;

type ResultParts = {
  closedSites: (job: Job, sandbox: string) => Promise<string[]>;
  coverFor: (job: Job, text: string) => string;
  logProblem: (problem: unknown) => void;
  test: TestPlaces | undefined;
};

export const createResults = ({ closedSites, coverFor, logProblem, test }: ResultParts) => {
  const offer = ({ plan }: Job, site: string, closed: string[], need: string): Result => {
    const withSites = (sites: string[]): Plan => ({
      ...plan,
      steps: [...plan.steps, `Also open ${sites.join(", ")}`],
      openings: [...plan.openings, ...sites.map((name) => ({ type: "use-site" as const, site: name }))],
    });
    const reason = whyClosed(withSites([site]), test);
    if (reason) return { status: "failed", summary: `${need}. ${reason}` };
    const domains = plan.openings.flatMap((opening) =>
      "site" in opening ? (ownDomain(opening.site) ?? []) : [],
    );
    const related = [...new Set(closed)]
      .filter(
        (name) =>
          name !== site && domains.includes(ownDomain(name) ?? "") && canOpen(withSites([site, name]), test),
      )
      .slice(0, mostRelated);
    const sites = [site, ...related];
    return {
      status: "failed",
      summary: `${need}. Approve it again to open ${sites.length === 1 ? "that site" : sites.join(", ")}`,
      nextPlan: withSites(sites),
    };
  };

  const toResult = async (
    job: Job,
    sandbox: string,
    start: string,
    report: Report | undefined,
  ): Promise<Result> => {
    if (!report) return { status: "failed", summary: "The agent stopped without a result" };
    const summary = report.summary.trim().replace(/\.+$/, "");
    if (report.outcome === "done") return { status: "done", summary };
    if (report.outcome === "needs-person") {
      return {
        status: "needs-person",
        summary,
        steps: [
          {
            reason: report.reason ?? summary,
            link: report.link && isOnApprovedSite(report.link, job.plan.openings, test) ? report.link : start,
          },
        ],
      };
    }
    const { site } = report;
    if (report.outcome === "needs-site" && site) {
      const closed = await closedSites(job, sandbox);
      if (closed.includes(site)) return offer(job, site, closed, `It also needs ${site}`);
    }
    return { status: "failed", summary };
  };

  const covered = (job: Job, result: Result): Result => {
    try {
      const steps = result.steps?.map((step) => ({ ...step, reason: coverFor(job, step.reason) }));
      return { ...result, summary: coverFor(job, result.summary), ...(steps ? { steps } : {}) };
    } catch (problem) {
      logProblem(problem);
      return {
        status: "failed",
        summary: "Your saved details could not be read, so the result is unknown. Save your details again",
        ...(result.proof ? { proof: result.proof } : {}),
      };
    }
  };

  return { offer, toResult, covered };
};
