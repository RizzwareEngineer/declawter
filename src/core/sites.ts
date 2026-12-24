import { type Access, networkFor, type TestPlaces } from "../openshell/policy.ts";
import type { Opening } from "./types.ts";

export const isWithin = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

const secondLevels = new Set(["co", "com", "net", "org"]);
const flatCountries = new Set(["ai", "at", "be", "ca", "ch", "co", "de", "dk", "eu", "ie", "io", "nl", "tv"]);

const sharedHosts = [
  ...["amazonaws.com", "azurewebsites.net", "blogspot.com", "cloudfront.net", "firebaseapp.com", "github.io"],
  ...[
    "gitlab.io",
    "herokuapp.com",
    "myshopify.com",
    "netlify.app",
    "onrender.com",
    "pages.dev",
    "vercel.app",
  ],
  ...["web.app", "webflow.io", "weebly.com", "wixsite.com", "wordpress.com", "workers.dev"],
];

export const ownDomain = (host: string) => {
  if (!/^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(host)) return undefined;
  if (sharedHosts.some((shared) => isWithin(host, shared))) return undefined;
  const labels = host.split(".");
  const [suffix = "", name = ""] = labels.toReversed();
  const country = suffix.length === 2;
  if (country && secondLevels.has(name)) return labels.length > 2 ? labels.slice(-3).join(".") : undefined;
  if (labels.length === 2) return host;
  if (name.length < (country ? 4 : 3) || (country && !flatCountries.has(suffix))) return undefined;
  return labels.slice(-2).join(".");
};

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
