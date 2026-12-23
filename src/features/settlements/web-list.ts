import { type Static, Type } from "typebox";
import { escaped } from "../../core/common.ts";
import type { Page, Work } from "../../core/feature.ts";
import type { TestPlaces } from "../../openshell/policy.ts";
import {
  type Candidate,
  type caseList,
  casePage,
  checkedRule,
  claimDeadline,
  claimLink,
  type claimList,
  datesIn,
  isFundAmount,
  type Listed,
  money,
  oneLine,
  plainName,
  shortDeadline,
} from "./candidate.ts";
import { tooFew } from "./directory.ts";
import { proofAnswer, reachAnswer, ruleInstructions } from "./rule.ts";

type List = typeof claimList | typeof caseList;
type Link = { number: number; line: number; url: string };
type Batch = { from: number; to: number; isLast: boolean };

const longestBatch = 10_000;
const longestLine = 1000;
const longestEntry = 40;
const mostBatches = 20;

const Entries = Type.Object({
  entries: Type.Array(
    Type.Object({
      first: Type.Integer(),
      last: Type.Integer(),
      name: Type.String(),
      payout: Type.String(),
      deadline: Type.String(),
      proof: proofAnswer,
      link: Type.Union([Type.Integer(), Type.Null()]),
      question: Type.String(),
      statement: Type.String(),
      reach: reachAnswer,
    }),
  ),
});
type Entry = Static<typeof Entries>["entries"][number];

const instructionsFor = ({
  linksTo,
}: List) => `"lines" are the numbered lines of a public web page that lists class action settlements, or of a part of it. "links" are its links, each with its own number and the line on which it stands. Give one entry for each settlement on which a person can file a claim now. Leave out a settlement that is not open for claims yet, that is closed, that has no date as its deadline, or that stands here only in part.
In "first" and "last", write the numbers of the first and the last line of this settlement, from its status or title to its last line.
In "name", copy the title of the settlement exactly. In "payout", copy what one person gets, exactly as it stands there, or write "" when the lines don't say it. In "deadline", copy the date by which a claim must be filed, exactly as it stands there.
In "proof", say whether a claim needs proof such as a receipt: "yes", "no", or "unknown" when the lines don't say it.
In "link", write the number of the link between these lines that leads to the ${linksTo === "claim site" ? "official settlement site" : "page of this website about this settlement"}, or null when there is none.
${ruleInstructions}
Leave out a settlement for which such a question can't be asked, or that needs a notice, an ID, a code or a PIN from a letter, or that is paid automatically.`;

const linesOf = (text: string) =>
  text
    .split(/[\r\n\t]+/)
    .map((line) => oneLine(line, longestLine))
    .filter(Boolean);

const placeLinks = (lines: string[], { links }: Page): Link[] => {
  const places = Map.groupBy(lines.keys(), (line) => lines[line] ?? "");
  const labelled = Map.groupBy(links, ({ text }) => linesOf(text)[0] ?? "");
  return [...labelled]
    .flatMap(([label, same]) => {
      const spots = places.get(label) ?? [];
      return spots.length === same.length
        ? same.map(({ url }, index) => ({ line: spots[index] ?? 0, url }))
        : [];
    })
    .toSorted((a, b) => a.line - b.line)
    .map((link, number) => ({ number, ...link }));
};

const batchesOf = (lines: string[]): Batch[] => {
  const batches: Batch[] = [];
  let from = 0;
  for (;;) {
    let to = from;
    for (let size = 0; to < lines.length && size < longestBatch; to++) size += lines[to]?.length ?? 0;
    batches.push({ from, to, isLast: to === lines.length });
    if (to === lines.length) return batches;
    from = to - Math.min(longestEntry, Math.floor((to - from) / 2));
  }
};

const standsIn = (text: string, part: string) =>
  part !== "" && new RegExp(`(?<![\\d/])${escaped(part)}(?![\\d/]|[.,]\\d)`).test(text);

const payoutFrom = (said: string, text: string) => {
  const payout = oneLine(said);
  if (payout !== "" && !standsIn(text, payout)) return undefined;
  const [amount = ""] = money.exec(payout) ?? [];
  if (isFundAmount(amount)) return { payout: amount, isFund: true };
  return { payout: /\$\d|\brefund|\bvoucher/i.test(payout) ? payout.slice(0, 100) : "", isFund: false };
};

const checkedEntry = (
  answer: Entry,
  { from, to, isLast }: Batch,
  { list, lines, links, test }: { list: List; lines: string[]; links: Link[]; test: TestPlaces | undefined },
): Candidate[] | undefined => {
  const { first, last, proof } = answer;
  if (last === to - 1 && !isLast) return undefined;
  if (first < from || last < first || last >= to || last - first >= longestEntry) return [];
  const text = lines.slice(first, last + 1).join(" ");
  const fullName = oneLine(answer.name);
  const name = plainName(fullName);
  const when = oneLine(answer.deadline);
  const deadline = claimDeadline(when) ?? shortDeadline(when);
  const paid = payoutFrom(answer.payout, text);
  const rule = checkedRule(answer, text);
  const link = links[answer.link ?? -1];
  if (!name || !standsIn(text, fullName) || !standsIn(text, when) || !paid || !rule) return [];
  if (deadline === undefined || !link || link.line < first || link.line > last) return [];
  const found = { source: list.site, fullName, name, ...paid, deadline, isClaimable: true, about: text };
  if (list.linksTo === "claim site") {
    const claim = claimLink(link.url, test);
    return claim ? [{ ...found, proofNeeded: proof !== "no", caseUrl: list.page, claim, rule }] : [];
  }
  const url = casePage(link.url, list.site);
  if (!url || url.href.startsWith(`${list.page}?`) || url.pathname === new URL(list.page).pathname) return [];
  const known = proof === "unknown" ? {} : { proofNeeded: proof === "yes" };
  return [{ ...found, ...known, key: `${url.host}${url.pathname}`, caseUrl: `${url.origin}${url.pathname}` }];
};

export const readWebList = async (
  work: Work,
  list: List,
  page: Page,
  test: TestPlaces | undefined,
): Promise<Listed> => {
  const dated = datesIn(page.text).length;
  if (dated < list.fewest) throw tooFew(dated, list.site);
  const lines = linesOf(page.text);
  const links = placeLinks(lines, page);
  const all = batchesOf(lines);
  const batches = all.slice(0, mostBatches);
  const answers = await Promise.allSettled(
    batches.map((batch) =>
      work.judge({
        instructions: instructionsFor(list),
        schema: Entries,
        data: {
          lines: lines.slice(batch.from, batch.to).map((line, index) => `${batch.from + index}: ${line}`),
          links: links.filter(({ line }) => line >= batch.from && line < batch.to),
        },
      }),
    ),
  );
  const read = answers.flatMap((answer, index) => {
    const batch = batches[index];
    if (answer.status === "rejected" || !batch) return [];
    return answer.value.entries.map((entry) => ({
      place: `${entry.first} ${oneLine(entry.name)}`,
      checked: checkedEntry(entry, batch, { list, lines, links, test }),
    }));
  });
  const candidates = read.flatMap(({ checked }) => checked ?? []);
  const accepted = new Set(read.flatMap(({ place, checked }) => (checked?.length ? place : [])));
  const refused = read.flatMap(({ place, checked }) =>
    checked?.length === 0 && !accepted.has(place) ? place : [],
  );
  if (candidates.length === 0) throw tooFew(0, list.site);
  const isPartial = all.length > batches.length || answers.some(({ status }) => status === "rejected");
  return { candidates, refused: [...new Set(refused)], isPartial };
};
