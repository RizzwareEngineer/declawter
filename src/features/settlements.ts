import { isDeepStrictEqual } from "node:util";
import { Type } from "typebox";
import { messageOf } from "../core/common.ts";
import type { Feature, Search, Work } from "../core/feature.ts";
import { judgeLastPage } from "../core/last-page.ts";
import { isOnApprovedSite } from "../core/sites.ts";
import type { Result } from "../core/state.ts";
import type { Finding, Found, Known, Plan } from "../core/types.ts";
import type { TestPlaces } from "../openshell/policy.ts";
import {
  type Candidate,
  caseList,
  claimList,
  directory,
  type Listed,
  listSites,
  oneLine,
  type Rule,
  shared,
} from "./settlements/candidate.ts";
import { openPart, readDirectory } from "./settlements/directory.ts";
import {
  askable,
  type Group,
  groupSame,
  holdsAlike,
  holdsSame,
  inOrder,
  isDecided,
  keyFor,
  keyOf,
  tracesOf,
} from "./settlements/groups.ts";
import { judgeCase } from "./settlements/rule.ts";
import { readWebList } from "./settlements/web-list.ts";

const mostListed = 40;
const mostCasePages = 50;
const longestReading = 8 * 60_000;

const inWords = (time: number) =>
  new Date(time).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    ...(new Date(time).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });

const titleFor = ({ payout, isFund, deadline }: Candidate) => {
  const when = inWords(deadline);
  if (!payout) return `Claim by ${when}`;
  return `${isFund ? `A share of ${payout}` : payout}, claim by ${when}`;
};

const statementsFor = ({ statement }: Rule) =>
  `${statement}. The name, email and postal address that I saved in DeClawter are mine`;

const planFor = (
  { name, proofNeeded, caseUrl, claim }: Candidate,
  statements: string,
  twin: Known | undefined,
): Plan => {
  const warning = twin
    ? [
        `This may be "${twin.company}", which you already decided on. Go on only when it is another settlement`,
      ]
    : [];
  if (!claim) {
    return {
      title: `Claim it yourself: ${name}`,
      steps: [
        ...warning,
        "DeClawter found no safe link to the claim form. It gives you the page about this settlement",
      ],
      openings: [],
      details: [],
      start: caseUrl,
    };
  }
  return {
    title: `File a claim: ${name}`,
    steps: [
      ...warning,
      `Fill in the claim form on ${claim.host} with your name, email and postal address`,
      `State only this in the claim: ${statements}`,
      "Hand every question that this does not answer to you",
      "Choose the payout without proof when there is a choice. Upload no file",
      "When the form asks how to pay, ask for a check by mail, or for a prepaid card by email when there is no check. When it offers neither, the claim is not sent, and you get the page",
      ...(proofNeeded !== false
        ? ["This claim may ask for proof. Then you get the page and add it yourself"]
        : []),
      "Sign it in your name when the form asks for it. A false claim can be a crime",
      "Send the claim. This can't be undone",
    ],
    openings: [{ type: "use-site", site: claim.host }],
    details: shared,
    start: claim.href,
    confirm: statements,
  };
};

const listedIn = ({ traces }: Group) =>
  traces.filter((trace, index, all) => all.findIndex((other) => isDeepStrictEqual(other, trace)) === index);

const foundFrom = (candidate: Candidate, rule: Rule, key: string, group: Group): Found => ({
  key,
  company: candidate.name,
  title: titleFor(candidate),
  facts: {
    payout: candidate.payout,
    deadline: candidate.deadline,
    proofNeeded: candidate.proofNeeded !== false,
    question: rule.question,
    reach: rule.reach,
    sources: listSites.filter((site) => group.members.some(({ source }) => source === site)),
    key,
    listed: listedIn(group),
    caseUrl: candidate.caseUrl,
  },
  plan: planFor(candidate, statementsFor(rule), group.twin),
  seenAt: Date.now(),
});

const readLists = async (work: Work, test?: TestPlaces) => {
  const lists = [
    { ...directory, parse: readDirectory },
    ...[caseList, claimList].map((list) => ({
      ...list,
      parse: (page: Parameters<typeof readDirectory>[0]) => readWebList(work, list, page, test),
    })),
  ];
  const readings: Promise<Listed | Error>[] = [];
  const texts = new Map<string, string>();
  for (const { site, page, parse } of lists) {
    work.signal.throwIfAborted();
    const read = await work.read(page).catch((problem) => new Error(`${site}: ${messageOf(problem)}`));
    if (!(read instanceof Error)) {
      texts.set(site, oneLine(site === directory.site ? openPart(read.text).join("\n") : read.text));
    }
    readings.push(
      read instanceof Error
        ? Promise.resolve(read)
        : parse(read).catch((problem) => new Error(messageOf(problem))),
    );
  }
  const answers = await Promise.all(readings);
  work.signal.throwIfAborted();
  for (const [index, { site }] of lists.entries()) {
    if (answers[index] instanceof Error) texts.delete(site);
  }
  const problems = answers.filter((answer) => answer instanceof Error);
  if (problems.length === lists.length) throw new Error(problems.map(messageOf).join(". "));
  return {
    candidates: answers.flatMap((answer) => (answer instanceof Error ? [] : answer.candidates)),
    refused: answers.flatMap((answer) => (answer instanceof Error ? [] : answer.refused)).length,
    texts,
    notes: answers.flatMap((answer, index) => {
      const site = lists[index]?.site;
      if (answer instanceof Error) return [`The list on ${site} could not be read`];
      return answer.isPartial ? [`Only a part of the list on ${site} could be read`] : [];
    }),
  };
};

const isClaimable = ({ known, members }: Group) =>
  !(known && isDecided(known)) && members.every((member) => member.isClaimable);
const isOpen = (group: Group) => !group.isAlike && isClaimable(group);

const checkCases = async (work: Work, groups: Group[], test?: TestPlaces): Promise<Candidate[]> => {
  const stopAt = Date.now() + longestReading;
  const answers: Promise<Candidate>[] = [];
  const cases = groups
    .flatMap(({ members }) => members.find(({ rule }) => !rule) ?? [])
    .slice(0, mostCasePages);
  for (const candidate of cases) {
    work.signal.throwIfAborted();
    const unchecked = { ...candidate, isUnchecked: true };
    const page = Date.now() < stopAt ? await work.read(candidate.caseUrl).catch(() => undefined) : undefined;
    answers.push(
      page ? judgeCase(work, candidate, page, test).catch(() => unchecked) : Promise.resolve(unchecked),
    );
  }
  const checked = await Promise.all(answers);
  work.signal.throwIfAborted();
  return groups
    .flatMap(({ members }) => members)
    .map((candidate) => checked[cases.indexOf(candidate)] ?? candidate);
};

const isRead = (known: Known, texts: Map<string, string>) =>
  tracesOf(known).some(({ source }) => texts.has(source));
const isStillListed = (known: Known, texts: Map<string, string>) =>
  tracesOf(known).some(({ source, title }) => texts.get(source)?.includes(title) ?? true);

const find = async (work: Work, test?: TestPlaces): Promise<Search> => {
  const { candidates, refused, texts, notes } = await readLists(work, test);
  const known = work.known();
  const current = candidates.filter(({ deadline }) => deadline >= Date.now());
  const ended = candidates.filter(({ deadline }) => deadline < Date.now());
  const listed = groupSame(current, known);
  const checked = await checkCases(work, inOrder(listed.filter(isOpen)), test);
  const closed = listed.filter((group) => !isOpen(group)).flatMap(({ members }) => members);
  const groups = groupSame([...checked, ...closed], known);
  const claimable = groups.filter(isOpen);
  const ready = inOrder(claimable.filter(askable));
  const waiting = claimable.filter((group) => !askable(group));
  const unchecked = waiting.filter(({ members }) => members.some(({ isUnchecked }) => isUnchecked));
  const used = new Set(known.map(keyOf));
  const found = ready.slice(0, mostListed).flatMap((group) => {
    const first = askable(group);
    if (!first?.rule) return [];
    const key = keyFor(group, first, used);
    used.add(key);
    return [foundFrom(first, first.rule, key, group)];
  });
  if (found.length === 0 && unchecked.length > 0) {
    throw new Error("DeClawter could not check any of the settlements that may fit you");
  }
  const alike = groups
    .filter((group) => group.isAlike && isClaimable(group))
    .flatMap(({ members }) => members[0]?.name ?? []);
  const more = ready.length - found.length + waiting.length - unchecked.length;
  const kept = new Set([
    ...found.map(({ key }) => key),
    ...unchecked.flatMap((group) => (group.known ? [keyOf(group.known)] : [])),
  ]);
  const decided = groups.flatMap((group) => (group.known && isDecided(group.known) ? group.members : []));
  const isOver = (one: Known) =>
    (isRead(one, texts) && decided.some((candidate) => holdsAlike(tracesOf(one), candidate))) ||
    [...checked, ...closed, ...ended].some((candidate) => holdsSame(tracesOf(one), candidate)) ||
    !isStillListed(one, texts);
  const note = [
    ...notes,
    ...(unchecked.length > 0 ? [`Settlements that could not be checked: ${unchecked.length}`] : []),
    ...(refused > 0 ? [`Settlements without a clear date, link or question: ${refused}`] : []),
    ...(alike.length > 0
      ? [
          `Settlements that look like one you already decided on, not listed: ${alike.length} (${alike.join(", ")})`,
        ]
      : []),
    ...(more > 0 ? [`Open settlements that are not on this list: ${more}`] : []),
  ].join(". ");
  return {
    found,
    over: known.filter((one) => !one.isTried && !kept.has(keyOf(one)) && isOver(one)).map(keyOf),
    facts: groups.flatMap((group) =>
      group.known && isDecided(group.known)
        ? [{ key: keyOf(group.known), facts: { listed: listedIn(group) } }]
        : [],
    ),
    ...(note ? { note } : {}),
  };
};

const claimGoal = ({ company }: Finding, confirmed: string) =>
  [
    `File the person's claim in the class action settlement "${company}".`,
    `The person confirmed these statements: "${confirmed}"`,
    "Rules:",
    "- Fill in only what the confirmed statements show, and the personal words you may type.",
    "- Never guess an answer.",
    "- Never claim more than the confirmed statements show: no other product, number, amount, date or place.",
    "- Never upload a file.",
    "- Choose the payout without proof when there is a choice.",
    '- When the form asks how to pay, choose a check by mail. Without that choice, take a prepaid card that comes by email. For every other way to pay, such as a gift card, PayPal, Venmo, Zelle or a bank transfer, report "needs-person" with the link of the page instead.',
    `- Stop and report "needs-person" with the link of the page when a question can't be answered from the plan and the confirmed statements.`,
    `- Stop and report "needs-person" with the link of the page when a signature under penalty of perjury needs more than the person confirmed.`,
    `- Report "done" only when the page confirms that it received the claim. Put the claim number in the summary when the page shows one.`,
  ].join("\n");

const LastPage = Type.Object({ received: Type.Boolean() });
const lastPageInstructions = `This is the text of the last page that was open after a try to file one claim in a class action settlement. Say in "received" whether the page confirms that the claim was sent or received. A form that is still open, an error or a page to check the answers does not confirm it. When you are not sure, say false.`;

const confirmReceived = async (work: Work, result: Result, link: string): Promise<Result> => {
  const { received } = await judgeLastPage(work, {
    instructions: lastPageInstructions,
    schema: LastPage,
  }).catch(() => ({ received: false }));
  if (received) return result;
  return {
    status: "needs-person",
    summary: "DeClawter could not see on the last page that the claim was received",
    steps: [{ reason: "Check on the site whether your claim was received, before you file it again", link }],
  };
};

const remove = async (work: Work, finding: Finding, test?: TestPlaces): Promise<Result> => {
  const { openings, confirm, start } = work.job.plan;
  if (Number(finding.facts.deadline) < Date.now()) {
    return { status: "failed", summary: "The deadline for this claim has passed" };
  }
  if (openings.length === 0) {
    return {
      status: "needs-person",
      summary: "DeClawter found no safe link to the claim form",
      steps: [
        {
          reason: `Read the page about ${finding.company} and claim it yourself`,
          ...(start ? { link: start } : {}),
        },
      ],
    };
  }
  if (!start || !confirm || !isOnApprovedSite(start, openings, test)) {
    return { status: "failed", summary: "The claim form changed. Look at the plan again before you approve" };
  }
  const result = await work.browse({ goal: claimGoal(finding, confirm), start });
  return result.status === "done" ? confirmReceived(work, result, start) : result;
};

export const createSettlements = (test?: TestPlaces): Feature<Search> => ({
  kind: "settlement",
  title: "Class actions",
  scan: {
    plan: {
      title: "Look for class action settlements that you can claim each day",
      steps: [
        `Read the public lists of open settlements on ${listSites.join(", ")}`,
        `Read the pages of up to ${mostCasePages} of these settlements on ${directory.site} and ${caseList.site}`,
        "Claude sorts them. It has no tools and can't change anything",
        "Share none of your details with these sites",
      ],
      openings: listSites.map((site) => ({ type: "read-site", site })),
      details: [],
    },
    find: (work) => find(work, test),
  },
  remove: (work, finding) => remove(work, finding, test),
});
