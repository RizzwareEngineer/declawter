import type { Message } from "../../core/mail.ts";
import { canOpen, isWithin } from "../../core/sites.ts";
import type { Login } from "../../core/types.ts";
import type { TestPlaces } from "../../openshell/policy.ts";
import { areSigned, fixedPageFor, isShared, type Sender } from "./senders.ts";

type SiteOpening = { type: "use-site"; site: string };
export type Place = { openings: SiteOpening[]; link?: string; login?: Login };

export const placeFor = (sender: Sender, messages: Message[], logins: Login[], test?: TestPlaces): Place => {
  const { domain, address } = sender;
  const page = fixedPageFor(address)?.page;
  if (!domain || (!page && isShared(domain))) return { openings: [] };
  const unsure = { openings: [], ...(page ? { link: page } : {}) };
  if (!areSigned(messages, domain)) return unsure;
  const fixedHost = page && new URL(page).host;
  const fits = (site: string) =>
    fixedHost ? site === fixedHost : isWithin(site.replace(/:\d+$/, ""), domain);
  const login = logins.find(({ site }) => fits(site));
  const site = login?.site ?? test?.sites.find(fits) ?? fixedHost ?? domain;
  const sites = [site, ...(site === domain ? [`www.${site}`] : [])];
  const openings = sites.map((name) => ({ type: "use-site" as const, site: name }));
  if (!canOpen({ openings, details: [], ...(login ? { login } : {}) }, test)) return unsure;
  const link = page ?? `${test?.sites.includes(site) ? "http" : "https"}://${site}/`;
  return { openings, link, ...(login ? { login } : {}) };
};
