import type { ActivityView, JobView } from "../contract.ts";

export type Place = { host: string; verdict: ActivityView["verdict"]; reason: string; count: number };
export type JobRecord = { job: JobView; places: Place[]; requests: ActivityView[] };

const placesOf = (requests: ActivityView[]) => {
  const places = new Map<string, Place>();
  for (const { target, verdict, reason } of requests) {
    const host = target.split("/")[0] ?? target;
    const key = JSON.stringify([host, verdict, reason]);
    const known = places.get(key);
    places.set(key, { host, verdict, reason, count: (known?.count ?? 0) + 1 });
  }
  const isBlocked = ({ verdict }: Place) => Number(verdict === "blocked");
  return [...places.values()].sort((a, b) => isBlocked(a) - isBlocked(b));
};

export const recordOf = (job: JobView, entries: ActivityView[]): JobRecord => {
  const requests = entries.toSorted((a, b) => a.at - b.at);
  return { job, requests, places: placesOf(requests) };
};

export const tally = (jobs: JobView[]) => ({
  allowed: jobs.reduce((sum, { allowed }) => sum + allowed, 0),
  blocked: jobs.reduce((sum, { blocked }) => sum + blocked, 0),
});

export const countWords = (jobs: JobView[]) => {
  const { allowed, blocked } = tally(jobs);
  return `${allowed.toLocaleString("en-US")} allowed, ${blocked.toLocaleString("en-US")} blocked`;
};

export const sealsOf = ({ status, proven, closed, allowed, blocked }: JobView) => {
  const isOver = status !== "waiting" && status !== "running";
  if (!isOver || (allowed + blocked === 0 && !proven && !closed)) return [];
  return [
    {
      good: proven,
      text: proven ? "OpenShell checked that only this was open" : "OpenShell did not check what was open",
    },
    { good: closed, text: closed ? "Closed again" : "Not confirmed closed" },
  ];
};
