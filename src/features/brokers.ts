import { Type } from "typebox";
import type { Feature, Work } from "../core/feature.ts";
import type { Result } from "../core/state.ts";
import type { Found } from "../core/types.ts";
import type { TestPlaces } from "../openshell/policy.ts";

const quietDays = 45;
const longestLastPage = 20_000;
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

const find = (test: TestPlaces | undefined): Found[] => {
  const site = test?.sites[0] ?? removalSite;
  const names = personOnly.map(({ name }) => name).join(", ");
  const seenAt = Date.now();
  return [
    {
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
    },
    {
      key: "people-search",
      company: "People-search sites",
      title: `${personOnly.length} sites that only a person can open`,
      facts: {},
      plan: {
        title: `Remove yourself from ${personOnly.length} people-search sites`,
        steps: [
          `DeClawter gives you the link to the removal page of each site: ${names}`,
          "You open each page yourself, because these sites refuse programs. DeClawter did not look you up there",
        ],
        openings: [],
        details: [],
      },
      seenAt,
    },
  ];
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

const lookAtLastPage = async (work: Work) => {
  const { text } = await work.lastPage();
  const data = { text: text.slice(0, longestLastPage) };
  return (await work.judge({ instructions, schema: LastPage, data })).shows;
};

const askPeopleConnect = async (work: Work, start: string): Promise<Result> => {
  const result = await work.browse({ goal, start });
  if (result.status === "failed") return result;
  const shows = await lookAtLastPage(work).catch(() => "unclear" as const);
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

const handOver = (): Result => ({
  status: "needs-person",
  summary: "These sites take a removal only from you",
  steps: personOnly.map(({ name, page }) => ({ reason: `Remove yourself from ${name}`, link: page })),
});

const remove = async (work: Work, test: TestPlaces | undefined): Promise<Result> => {
  const [opening] = work.job.plan.openings;
  if (opening?.type !== "use-site") return { ...handOver(), quietDays };
  const scheme = test?.sites.includes(opening.site) ? "http" : "https";
  return { ...(await askPeopleConnect(work, `${scheme}://${opening.site}/login`)), quietDays };
};

export const createBrokers = (test?: TestPlaces): Feature<Found[]> => ({
  kind: "broker",
  title: "Data brokers",
  scan: {
    plan: {
      title: "Look for places to remove yourself from data brokers each day",
      steps: [
        "DeClawter opens no site and shares nothing. It lists where you can be removed and does not look you up, because these sites refuse programs",
      ],
      openings: [],
      details: [],
    },
    find: async () => find(test),
  },
  remove: (work) => remove(work, test),
});
