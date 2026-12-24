import { Type } from "typebox";
import type { Work } from "../../core/feature.ts";
import { judgeLastPage } from "../../core/last-page.ts";
import { isOnApprovedSite } from "../../core/sites.ts";
import type { Result } from "../../core/state.ts";
import type { Finding } from "../../core/types.ts";
import type { TestPlaces } from "../../openshell/policy.ts";

const goalFor = (name: string, site: string, hasLogin: boolean) =>
  [
    `Cancel the person's subscription on ${site}. Its name is "${name}".`,
    "Work in this order: sign in, find this subscription, cancel it, refuse every offer to stay.",
    "Never agree to a new price, a pause, a paid downgrade or any payment.",
    "Cancel only this subscription and keep the account.",
    'Report "done" only when the page confirms that the subscription is cancelled or will not renew.',
    hasLogin
      ? `The approved login is only for the username and password on ${site}. When the site asks for anything else, such as a code or a payment, stop`
      : "You have no approved login. When the site asks for a password, a code or a payment, stop",
  ]
    .join(" ")
    .concat(' and report "needs-person" with the link of the exact page.');

const LastPage = Type.Object({
  shows: Type.Union([
    Type.Literal("ended"),
    Type.Literal("pause"),
    Type.Literal("discount"),
    Type.Literal("active"),
    Type.Literal("unclear"),
  ]),
});
const pageInstructions = `This is the text of the last page that was open after a try to cancel one subscription. Say what the page shows about the service that "service" names.
- "ended": it says that the subscription is cancelled or will not renew, also when the person can still use it until a date.
- "pause": it says that the subscription is paused or will start again later.
- "discount": it says that a lower price, a credit or another plan was accepted or applied.
- "active": it says that the subscription goes on or will renew.
- "unclear": it says none of this, or you are not sure.`;

const checkLastPage = async (work: Work, company: string, result: Result): Promise<Result> => {
  const { shows } = await judgeLastPage(work, {
    instructions: pageInstructions,
    schema: LastPage,
    about: { service: company },
  }).catch(() => ({ shows: "unclear" as const }));
  if (shows === "ended") return result;
  const problem = {
    pause: `The last page speaks of a pause, so ${company} is not cancelled`,
    discount: `The last page speaks of a discount or another plan, so ${company} is not cancelled`,
    active: `The last page shows that ${company} is still active`,
    unclear: `DeClawter could not see on the last page that ${company} is cancelled. Check it on the site`,
  };
  return { ...result, status: "failed", summary: problem[shows] };
};

export const remove = async (work: Work, { company }: Finding, test?: TestPlaces): Promise<Result> => {
  const { openings, login, start: link } = work.job.plan;
  const [site] = openings.flatMap((opening) => (opening.type === "use-site" ? [opening.site] : []));
  if (!site || !link) {
    return {
      status: "needs-person",
      summary: `Only you can cancel ${company}`,
      steps: [
        link
          ? { reason: `Cancel ${company} on this page`, link }
          : {
              reason: `Cancel ${company} on its own site. Type the address yourself, and don't use a link from the mail`,
            },
      ],
    };
  }
  const result = await work.browse({ goal: goalFor(company, site, login !== undefined), start: link });
  if (result.status === "done") return checkLastPage(work, company, result);
  if (!result.steps) return result;
  return {
    ...result,
    steps: result.steps.map((step) =>
      isOnApprovedSite(step.link, openings, test) ? step : { ...step, link },
    ),
  };
};
