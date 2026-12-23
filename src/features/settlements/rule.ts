import { Type } from "typebox";
import type { Page, Work } from "../../core/feature.ts";
import type { TestPlaces } from "../../openshell/policy.ts";
import { type Candidate, checkedRule, claimLink, oneLine } from "./candidate.ts";

const longestPage = 12_000;

export const proofAnswer = Type.Union([Type.Literal("yes"), Type.Literal("no"), Type.Literal("unknown")]);

export const reachAnswer = Type.Union([Type.Literal("wide"), Type.Literal("narrow")]);

export const ruleInstructions = `In "question", ask the person in one plain sentence whether they are covered. Name every condition that the text names: the product, service or account, what the person did, the place and the dates. An ordinary person must be able to answer it from memory. Start with "Did you", "Were you", "Have you" or "Do you", and end with a question mark, such as: Did you create a PragerU account and watch a video between May 5, 2023 and May 5, 2025?
In "statement", write the same facts as the sentence of the person who says yes. Start with "I", such as: I created a PragerU account and watched a video between May 5, 2023 and May 5, 2025
Copy numbers and dates as they stand in the text, and use the same ones in both. Use no quotation marks and no braces.
In "reach", write "wide" when it is about a product, a brand, an app, a website or a service that people all over the country or a whole state buy or use. Write "narrow" when it is about one employer, hospital, clinic, school, building, town or local business, or about a company that most people never dealt with.`;

const Case = Type.Object({
  claimable: Type.Boolean(),
  proof: proofAnswer,
  question: Type.String(),
  statement: Type.String(),
  reach: reachAnswer,
  link: Type.Union([Type.Integer(), Type.Null()]),
});

const caseInstructions = `"settlement" is one class action settlement, "page" is the text of a page about it, and "links" are the links of that page.
In "claimable", say true only when a person can file a claim now and an ordinary person can answer from memory whether they are covered. Say false when a claim needs a notice, an ID, a code or a PIN from a letter, when everyone is paid automatically, or when claims are not open.
In "proof", say whether every claim needs proof such as a receipt: "yes", "no" when there is a payout without proof, or "unknown" when the page doesn't say it.
${ruleInstructions}
When "claimable" is false, write "" in "question" and in "statement".
In "link", write the number of the link that leads to the claim form of this settlement, or else to its official site. Write null when no link clearly does.`;

const claimLinks = ({ links }: Page, test: TestPlaces | undefined) => {
  const usable = new Map<string, { text: string; url: URL }>();
  for (const { text, url: link } of links) {
    const url = claimLink(link, test);
    if (url && text.trim()) usable.set(url.href, { text: oneLine(text, 200), url });
  }
  return [...usable.values()];
};

export const judgeCase = async (
  work: Work,
  candidate: Candidate,
  page: Page,
  test: TestPlaces | undefined,
): Promise<Candidate> => {
  const { fullName, about } = candidate;
  const links = claimLinks(page, test);
  const text = page.text.slice(0, longestPage);
  const answer = await work.judge({
    instructions: caseInstructions,
    schema: Case,
    data: {
      settlement: { name: fullName, about },
      page: text,
      links: links.map(({ text, url }, number) => ({ number, text, url: url.href })),
    },
  });
  const claim = links[answer.link ?? -1]?.url;
  const checked = {
    ...candidate,
    proofNeeded: candidate.proofNeeded ?? answer.proof !== "no",
    ...(claim ? { claim } : {}),
  };
  if (!answer.claimable) return { ...checked, isClaimable: false };
  const rule = checkedRule(answer, `${fullName} ${about} ${text}`);
  if (!rule)
    throw new Error("The question about this settlement holds something that the page does not show");
  return { ...checked, rule };
};
