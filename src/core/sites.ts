import { type Access, networkFor, type TestPlaces } from "../openshell/policy.ts";
import type { Opening } from "./types.ts";

export const isWithin = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

export const whyClosed = (access: Access, test?: TestPlaces) => {
  try {
    networkFor(access, test);
    return undefined;
  } catch (problem) {
    return problem instanceof Error ? problem.message : String(problem);
  }
};

export const canOpen = (access: Access, test?: TestPlaces) => whyClosed(access, test) === undefined;

export const isOnApprovedSite = (link: string | undefined, openings: Opening[], test?: TestPlaces) => {
  const url = URL.parse(link ?? "");
  return openings.some((opening) => {
    if (opening.type !== "use-site" || !url) return false;
    if (test?.sites.includes(opening.site)) return url.host === opening.site;
    return url.protocol === "https:" && isWithin(url.host, opening.site);
  });
};
