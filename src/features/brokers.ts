import { Type } from "typebox";
import type { Feature, Search, Work } from "../core/feature.ts";
import { judgeLastPage } from "../core/last-page.ts";
import type { Result } from "../core/state.ts";
import type { Finding, Found } from "../core/types.ts";
import type { TestPlaces } from "../openshell/policy.ts";
import {
  askRegistered,
  type Broker,
  fetchRegister,
  findRegistered,
  registerFile,
  siteOf,
} from "./register.ts";

const quietDays = 45;
const removalSite = "suppression.peopleconnect.us";
const brands = "Intelius, TruthFinder, Instant Checkmate and US Search";
const personOnly = [
  { name: "TruePeopleSearch", page: "https://www.truepeoplesearch.com/removal" },
  { name: "FastPeopleSearch", page: "https://privacy.fastpeoplesearch.com/optout" },
  { name: "Whitepages", page: "https://www.whitepages.com/suppression-requests" },
  { name: "BeenVerified", page: "https://www.beenverified.com/svc/optout/search/" },
  { name: "Radaris", page: "https://radaris.com/control/privacy" },
  { name: "Nuwber", page: "https://nuwber.com/removal/link" },
  { name: "ThatsThem", page: "https://thatsthem.com/optout" },
  { name: "FamilyTreeNow", page: "https://www.familytreenow.com/optout" },
  { name: "Spokeo", page: "https://www.spokeo.com/optout" },
];

const find = (test: TestPlaces | undefined, brokers: Broker[]): Found[] => {
  const site = test?.sites[0] ?? removalSite;
  const registered = new Set(brokers.map(({ host }) => siteOf(host)));
  const left = personOnly.filter(({ page }) => !registered.has(siteOf(new URL(page).hostname)));
  const names = left.map(({ name }) => name);
  const seenAt = Date.now();
  const peopleConnect: Found = {
    key: "peopleconnect",
    company: "PeopleConnect",
    title: `One removal for ${brands}`,
    facts: {},
    plan: {
      title: `Ask PeopleConnect to remove you from ${brands}`,
      steps: [
        `Open ${site}, agree to its terms and ask for the removal with your email`,
        "PeopleConnect sends you an email. You open its link and finish the removal there",
      ],
      openings: [{ type: "use-site", site }],
      details: ["email"],
    },
    seenAt,
  };
  const people: Found = {
    key: "people-search",
    company: "People-search sites",
    title: `${left.length} sites that only a person can open`,
    facts: { names },
    plan: {
      title: `Remove yourself from ${left.length} people-search sites`,
      steps: [
        `DeClawter gives you the link to the removal page of each site: ${names.join(", ")}`,
        "You open each page yourself, because these sites refuse programs. DeClawter did not look you up there",
      ],
      openings: [],
      details: [],
    },
    seenAt,
  };
  return left.length > 0 ? [peopleConnect, people] : [peopleConnect];
};

const goal = [
  "Ask PeopleConnect to remove the person, with the approved email. The person agrees to the terms of the page.",
  "Share nothing else. Never pay. Never create an account with a password.",
  'Report "done" only when the page confirms the removal.',
  'When the page shows a robot check, asks for more details than the email, or says that it sent an email, stop and report "needs-person" with the link of the page.',
].join(" ");

const LastPage = Type.Object({
  shows: Type.Union([Type.Literal("removed"), Type.Literal("email"), Type.Literal("unclear")]),
});
const instructions = `This is the text of the last page that was open after a request to remove a person from PeopleConnect. Say what the page shows.
- "email": it says that it sent an email that the person must open.
- "removed": it confirms that the removal is done or accepted, and the person has nothing left to do.
- "unclear": it says none of this, or you are not sure.`;

const askPeopleConnect = async (work: Work, start: string): Promise<Result> => {
  const result = await work.browse({ goal, start });
  if (result.status === "failed") return result;
  const { shows } = await judgeLastPage(work, { instructions, schema: LastPage }).catch(() => ({
    shows: "unclear" as const,
  }));
  if (shows === "email") {
    return {
      status: "needs-person",
      summary: "PeopleConnect says that it sent you an email",
      steps: [{ reason: "Open the email from PeopleConnect and finish the removal behind its link" }],
    };
  }
  if (result.status === "needs-person" || shows === "removed") return result;
  return {
    status: "failed",
    summary: "DeClawter could not see on the last page that PeopleConnect took the removal",
  };
};

const handOver = ({ facts }: Finding): Result => ({
  status: "needs-person",
  summary: "These sites take a removal only from you",
  steps: personOnly
    .filter(({ name }) => Array.isArray(facts.names) && facts.names.includes(name))
    .map(({ name, page }) => ({ reason: `Remove yourself from ${name}`, link: page })),
});

const remove = async (work: Work, finding: Finding, test: TestPlaces | undefined): Promise<Result> => {
  const letters = work.job.plan.openings.find((opening) => opening.type === "gmail-send");
  if (letters) return askRegistered(work, letters);
  const [opening] = work.job.plan.openings;
  if (opening?.type !== "use-site") return { ...handOver(finding), quietDays };
  const scheme = test?.sites.includes(opening.site) ? "http" : "https";
  return { ...(await askPeopleConnect(work, `${scheme}://${opening.site}/login`)), quietDays };
};

const inOrder = (found: Found[], now = Date.now()) =>
  found.map((item, place) => ({ ...item, seenAt: now - place }));

const search = async (work: Work, test: TestPlaces | undefined): Promise<Search> => {
  const { brokers, unreachable } = await fetchRegister(work, test);
  const { found, over } = findRegistered(brokers, work);
  const others = find(test, brokers);
  const hasPeople = others.some(({ key }) => key === "people-search");
  return {
    found: inOrder([...found, ...others]),
    over: [...over, ...(hasPeople ? [] : ["people-search"])],
    note: `The register gives ${brokers.length} email addresses of data brokers. Brokers without a usable one: ${unreachable}`,
  };
};

export const createBrokers = (test?: TestPlaces): Feature<Search> => ({
  kind: "broker",
  title: "Data brokers",
  scan: {
    plan: {
      title: "Look for places to remove yourself from data brokers each day",
      steps: [
        "Read the public register of data brokers of the state of California. It names an email address for each",
        "Share nothing. DeClawter does not look you up at any broker",
      ],
      openings: [registerFile(test)],
      details: [],
    },
    find: (work) => search(work, test),
  },
  remove: (work, finding) => remove(work, finding, test),
});
