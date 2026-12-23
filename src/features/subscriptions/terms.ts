import type { Message } from "../../core/mail.ts";
import { anyOf, isUndone, markFacts, type Piece, partsOf, renewed, spoken, whole } from "./charge-words.ts";
import {
  among,
  daysIn,
  isSame,
  type Price,
  type Range,
  shows,
  startOfDay,
  trialRange,
  wordsOf,
} from "./prices-and-dates.ts";
import type { Service } from "./question.ts";

const offered = whole(
  "save",
  "offers?",
  "deals?",
  "only",
  "get",
  "join",
  "try",
  "upgrade",
  "switch",
  "subscribe",
  "come back",
  "miss you",
  String.raw`promo\w*`,
);
const notPlan = whole(
  "(?<!in )orders?(?! (?:number|date|id|receipt)\\b)",
  "refund(?:ed)?",
  "trial",
  "gift(?:ed|s)?",
  "quot(?:es?|ation)",
  "estimate",
);
const ongoing = anyOf(
  String.raw`(?<!\b(?:not|longer)|n't) (?:auto-?)?renews?\b`,
  String.raw`\b(?:renewal|recurring|auto-?renewing|(?:new|current) price|price (?:change|increase))\b`,
  String.raw`\bnext (?:payment|charge|bill|billing|invoice)\b`,
  renewed.source,
  String.raw`\b(?:continues|changes to|increases to|goes up|goes from)\b`,
  String.raw`\byour (?:\S+ ){0,4}(?:plan|subscription|membership) costs\b`,
);

export const piecesOf = (message: Message) => [
  markFacts(message.headers.subject ?? ""),
  ...partsOf(message.text ?? "").flatMap(({ pieces }) => pieces),
];

const partsThatAsk = (message: Message, price: Price) =>
  isUndone(markFacts(message.headers.subject ?? "").words)
    ? []
    : partsOf(wordsOf(message)).filter(
        ({ pieces }) =>
          pieces.some(({ prices }) => among(prices, price)) && !pieces.some(({ words }) => isUndone(words)),
      );
export const stillAsks = (message: Message, price: Price) => partsThatAsk(message, price).length > 0;

export const goesOn = (message: Message, price: Price) => {
  const isOther = ({ words }: Piece) => notPlan.test(words) || offered.test(words);
  return (
    !isOther(markFacts(message.headers.subject ?? "")) &&
    piecesOf(message).some(({ words }) => ongoing.test(words)) &&
    partsThatAsk(message, price).some(({ pieces }) => !pieces.some(isOther))
  );
};

const offersTrial =
  /\b(?:start|try|claim|get|begin|activate|redeem|enjoy) (?:(?:your|an?|our|the|this) )?(?:\S+ ){0,3}trial\b/i;
const startedTrial = anyOf(
  String.raw`\byour (?:\S+ ){0,4}trial\b(?: \S+){0,6}? (?:started|begun|activated|confirmed|is (?:now )?active)\b`,
  String.raw`\byou(?:'ve| have)? (?:just )?(?:started|begun|activated|signed up for) (?:\S+ ){0,5}trial\b`,
  String.raw`\bwelcome to your (?:\S+ ){0,4}trial\b`,
  String.raw`\byou(?:'re| are) (?:now )?on (?:\S+ ){0,4}trial\b`,
);
const runningTrial = anyOf(
  String.raw`\byour (?:\S+ ){0,4}trial\b(?: \S+){0,6}? (?:runs|lasts|ends|expires|will (?:end|expire)|is (?:ending|about to end))\b`,
);
export const tellsOfTrial = (message: Message) => {
  const said = piecesOf(message).filter(
    ({ words }) => !/\?$|\b(?:if|once|when|not|never)\b|n't\b/i.test(words),
  );
  const isOffer = said.some(({ words }) => offersTrial.test(words));
  return said.some(({ words }) => startedTrial.test(words) || (!isOffer && runningTrial.test(words)));
};
export const onlyOffersTrial = (messages: Message[]) =>
  messages.some((message) => offersTrial.test(wordsOf(message))) && !messages.some(tellsOfTrial);

const unit = "months?|mo|years?|yr|weeks?|wk|quarters?";
const adverb = "(?<!(?:semi|bi)-)(?:monthly|yearly|annual(?:ly)?|weekly|quarterly)";
const howMany = String.raw`(?:(\d+|one|two|three|four|six|twelve)[ -])?`;
const besideRhythm = String.raw`(?! (?:ago|free|trial|newsletter|report|update|digest|summary|statement|emails?|tips)\b)`;
const afterPrice = new RegExp(
  String.raw`^(?: [A-Z]{3}\b)? ?(?:[/(,–—-] ?)?(?:(?:is|was|billed|charged|paid|due|recurring|for|per|an?|each|every|once) ){0,4}${howMany}(${unit}|${adverb})\b${besideRhythm}`,
  "i",
);
const beforePrice = new RegExp(String.raw`\b(?:billed|charged|paid) (${adverb}) (?:at|as|for) $`, "i");
const rhythm = new RegExp(
  String.raw`(?:(?<!\b(?:days|hours|times) )\b(?:each|every|per) |\b(?=(?:one|1)[ -])|\/ ?)${howMany}(${unit})\b${besideRhythm}|\b(${adverb}|(?:month|year|week|quarter)(?= (?:plan|subscription|membership)))\b${besideRhythm}`,
  "gi",
);
const periodFrom = (count: string | undefined, name: string): Service["period"] => {
  const word = name.toLowerCase();
  if (/^(?:12|twelve)$/i.test(count ?? "") && word.startsWith("mo")) return "year";
  if (count && !/^(?:1|one)$/i.test(count)) return "other";
  if (word.startsWith("mo")) return "month";
  if (/^[ya]/.test(word)) return "year";
  return word.startsWith("w") ? "week" : "other";
};
const billing = whole("plan|subscription|membership|billed|billing|charged?|pay|paid|payment|renews?|price");
const periodsIn = ({ words }: Piece) => {
  const isBilling = billing.test(words);
  if (offered.test(words) || (!isBilling && spoken.test(words))) return [];
  return [...words.matchAll(rhythm)].flatMap(([, count, name, adverbial]) =>
    isBilling || adverbial ? [periodFrom(count, name ?? adverbial ?? "")] : [],
  );
};
const periodsBeside = ({ words, prices }: Piece, price: Price) => {
  const gaps = words.split("¤");
  return prices.flatMap((found, index) => {
    if (!isSame(found, price)) return [];
    const [, count, after] = afterPrice.exec(gaps[index + 1] ?? "") ?? [];
    const name = after ?? beforePrice.exec(gaps[index] ?? "")?.[1];
    return name ? [periodFrom(count, name)] : [];
  });
};

export const provenPeriod = (messages: Message[], price: Price): Service["period"] => {
  const pieces = messages.filter((message) => shows(wordsOf(message), price)).flatMap(piecesOf);
  const isAlone = ({ prices }: Piece) => prices.every((found) => isSame(found, price));
  const readings = [
    () => pieces.flatMap((piece) => periodsBeside(piece, price)),
    () => pieces.filter((piece) => piece.prices.length > 0 && isAlone(piece)).flatMap(periodsIn),
    () => pieces.filter(isAlone).flatMap(periodsIn),
  ];
  const isTotal = messages.some(
    (message) => shows(wordsOf(message), price) && /\b(?:tax|vat|gst)\b/i.test(wordsOf(message)),
  );
  const isDearer = ({ prices }: Piece) => prices.some(({ amount }) => amount > price.amount);
  if (isTotal) readings.push(() => pieces.filter((piece) => !isDearer(piece)).flatMap(periodsIn));
  for (const read of readings) {
    const [period, ...more] = new Set(read());
    if (period) return more.length > 0 ? "other" : period;
  }
  return "other";
};

export const provenDay = (messages: Message[], said: string | null, range: Range, orReceived = false) => {
  const proven = messages.flatMap((message) => {
    const [answer, ...more] = daysIn(said ?? "", message.at, range);
    if (answer === undefined || more.length > 0) return [];
    const written = daysIn(wordsOf(message), message.at, range);
    return written.has(answer) || (orReceived && answer === startOfDay(message.at)) ? [answer] : [];
  });
  return proven.length > 0 ? Math.max(...proven) : undefined;
};

export const trialEndIn = (messages: Message[]) => {
  const ends = messages.flatMap((message) =>
    wordsOf(message)
      .split(/\n|(?<=[.!?]) /)
      .filter((words) => /\b(?:trial|it)\b.*\b(?:until|through|ends?|ending|expires?)\b/i.test(words))
      .flatMap((words) => [...daysIn(words, message.at, { ...trialRange, back: 0 })]),
  );
  const [end, ...more] = new Set(ends);
  return more.length > 0 ? undefined : end;
};
