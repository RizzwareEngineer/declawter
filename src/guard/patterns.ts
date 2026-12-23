import type { DetailName, Details } from "../core/types.ts";
import { commonWords } from "./common-words.ts";
import {
  anyOf,
  bordered,
  breakLetter,
  dateParts,
  datePattern,
  emailParts,
  fold,
  joined,
  loose,
  phoneDigits,
  phonePattern,
  type Shape,
  streetShape,
  whole,
  wordsOf,
} from "./spellings.ts";

export type Pattern = Shape & { name: DetailName };
export type NameParts = { first: RegExp; longFirst: RegExp; last: RegExp; initial: RegExp; common: boolean };
export type BirthDate = Record<DatePart, RegExp>;
export type BirthTimes = { alone: RegExp; inside: RegExp };
export type DatePart = "month" | "day" | "year";
const title = "(?:dr|mr|mrs|ms|miss|mx|prof|professor|rev|sir)";
const isTitle = whole(title);
const suffix = "(?:jr|sr|ii|iii|iv|esq|ph ?d|m ?d)";
const isSuffix = whole(suffix);
const twoLetters: Record<string, string> = { ä: "ae", ö: "oe", ø: "oe", ü: "ue" };
export const spellings = (word: string) => [
  word,
  word.normalize("NFC").replace(/[äöøü]/gi, (letter) => twoLetters[letter.toLowerCase()] ?? letter),
];
const nameWord = (word: string) => anyOf(spellings(word).map((form) => joined(wordsOf(form))));

export const nameWords = (value: string) => {
  const [last = "", first] = value.split(",").filter((part, at) => at === 0 || !isSuffix.test(fold(part)));
  const words = (first === undefined ? last : `${first} ${last}`)
    .split(/\s+/)
    .filter((word) => wordsOf(word).length > 0);
  while (words.length > 2 && isTitle.test(fold(words[0] ?? ""))) words.shift();
  while (words.length > 2 && isSuffix.test(fold(words.at(-1) ?? ""))) words.pop();
  return words;
};

const linkingWords =
  "(?:a|an|and|any|are|be|each|for|he|her|his|i|in|is|it|its|my|not|of|on|one|or|our|she|that|the|their|they|this|to|we|you|your)";
const never = /(?!)/;
const wholePiece = (pattern: string) =>
  new RegExp(`(?:^|${breakLetter}) (?:${pattern}) (?=$|${breakLetter})`);
const word = "\\p{L}+ ";

export const nameShape = (value: string): { patterns: Shape[]; parts?: NameParts } => {
  const words = nameWords(value);
  const [firstWord = ""] = words;
  const first = nameWord(firstWord);
  const lastWord = words.at(-1) ?? "";
  const common = [firstWord, lastWord].every((part) => commonWords.has(fold(part).trim()));
  const shape = (pattern: string): Shape => ({
    pattern: new RegExp(`(?<= )(?:${pattern})(?= )`, "gu"),
    ...(common ? { inPiece: wholePiece(pattern), onlyInLowerCase: true } : {}),
  });
  if (words.length < 2) return { patterns: [shape(first)] };
  const halves = lastWord.split(/\p{Pd}/u).filter((half) => half.length > 2);
  const last = anyOf([lastWord, ...halves].map(nameWord));
  const middle = words
    .slice(1, -1)
    .map((part) => `(?:${nameWord(part)} ?)?`)
    .join("");
  const unknown = `(?:(?!(?:${first}${common ? `|${linkingWords}` : ""}) )${word}){1,${common ? 1 : 2}}`;
  const longer = new RegExp(`(?<= )${first} ${middle}${unknown}${last}(?= )`, "gu");
  const initial = Array.from(fold(firstWord).trim())[0] ?? "";
  const short = `${initial} ${last}`;
  return {
    patterns: [
      shape(`${first} ?(?:\\p{L} )?${middle}${last}|${last} ?(?:${suffix} )?${first}`),
      common
        ? { pattern: longer, onlyInLowerCase: true, inPiece: never }
        : { pattern: longer, inPiece: longer },
      { inPiece: bordered(short), ...shape(short), weak: true },
    ],
    parts: {
      first: new RegExp(`^ (?:${title} )?${first}(?: \\p{L})? ?${middle} ?$`, "u"),
      longFirst: new RegExp(`^ (?:${title} )?${first}(?: \\p{L}+){1,2} $`, "u"),
      last: whole(`${middle}${last}`),
      initial: whole(initial),
      common,
    },
  };
};

export const phoneSplits = (value: string): RegExp[][] => {
  const { digits, groups } = phoneDigits(value);
  const ends = groups.slice(0, -1).map((_, at) => groups.slice(0, at + 1).join("").length);
  const cuts = digits.length === 10 ? [3, 5, 6] : ends.length > 0 ? ends : [1, 2, 3];
  const inTwo = cuts.map((cut) => [digits.slice(0, cut), digits.slice(cut)]);
  const inThree = cuts
    .flatMap((cut, at) =>
      cuts.slice(at + 1).map((next) => [digits.slice(0, cut), digits.slice(cut, next), digits.slice(next)]),
    )
    .filter((pieces) => pieces.every((piece) => piece.length > 2));
  return [...inTwo, ...inThree].map((pieces) =>
    pieces.map((piece, at) => whole(`${at === 0 ? "(?:(?:00)?1 ?)?" : ""}${joined([...piece])}`)),
  );
};

export const birthDateFields = (value: string): BirthDate => {
  const { year, month, day, word } = dateParts(value);
  return {
    month: whole(`${loose(month)}|${word}`),
    day: whole(loose(day)),
    year: whole(`${year}|${year.slice(2)}`),
  };
};

export const stateNames: Record<string, string> = {
  al: "alabama",
  ak: "alaska",
  az: "arizona",
  ar: "arkansas",
  ca: "california",
  co: "colorado",
  ct: "connecticut",
  de: "delaware",
  dc: "district of columbia",
  fl: "florida",
  ga: "georgia",
  hi: "hawaii",
  id: "idaho",
  il: "illinois",
  in: "indiana",
  ia: "iowa",
  ks: "kansas",
  ky: "kentucky",
  la: "louisiana",
  me: "maine",
  md: "maryland",
  ma: "massachusetts",
  mi: "michigan",
  mn: "minnesota",
  ms: "mississippi",
  mo: "missouri",
  mt: "montana",
  ne: "nebraska",
  nv: "nevada",
  nh: "new hampshire",
  nj: "new jersey",
  nm: "new mexico",
  ny: "new york",
  nc: "north carolina",
  nd: "north dakota",
  oh: "ohio",
  ok: "oklahoma",
  or: "oregon",
  pa: "pennsylvania",
  pr: "puerto rico",
  ri: "rhode island",
  sc: "south carolina",
  sd: "south dakota",
  tn: "tennessee",
  tx: "texas",
  ut: "utah",
  vt: "vermont",
  va: "virginia",
  wa: "washington",
  wv: "west virginia",
  wi: "wisconsin",
  wy: "wyoming",
};

const statePattern = (words: string[]) => {
  const state = Object.entries(stateNames).find((forms) => forms.includes(words.join(" ")));
  return bordered((state ?? [words.join(" ")]).map((form) => joined(form.split(" "))).join("|"));
};

const zipPattern = (words: string[]) => {
  const [, zip, more] = /^(\d{5})(\d{4})$/.exec(words.join("")) ?? [];
  return bordered(zip ? `${zip}(?: ?${more})?` : joined(words));
};

const emailPattern = (value: string) => {
  const { local, domain } = emailParts(value);
  const addresses = [...new Set([value.trim(), `${local}@${domain}`])].map((text) => text.toLowerCase());
  const written = addresses.map((text) => joined(wordsOf(text))).join("|");
  const hex = addresses.map((text) => Buffer.from(text).toString("hex")).join("|");
  return new RegExp(`(?<= )(?:${written})(?= )|${hex}`, "g");
};

const patternOf = (name: DetailName, value: string, words: string[]) => {
  switch (name) {
    case "phone":
      return phonePattern(value);
    case "birth date":
      return datePattern(value);
    case "email":
      return emailPattern(value);
    case "state":
      return statePattern(words);
    case "zip code":
      return zipPattern(words);
    default:
      return bordered(joined(words));
  }
};

export const patternsOf = (name: DetailName, value: string, details: Details): Shape[] => {
  const words = wordsOf(value);
  if (words.length === 0) throw new Error(`${name} has an empty value`);
  if (name === "street address") return streetShape(value, details.city).patterns;
  if (name === "full name") return nameShape(value).patterns;
  return [{ pattern: patternOf(name, value, words) }];
};

const day = 86_400;
const hour = 3600;
const midnights = [0, 4, 5, 6, 7, 8, 9, 10, 10.5, 11, -10].map((hours) => hours * hour);
const isUsualDuration = (seconds: number) =>
  Math.abs(seconds) < 1_000_000 || (seconds > 0 && seconds < 100_000_000 && seconds % day === 0);

export const birthTimesOf = (dates: string[]): BirthTimes | undefined => {
  const times = dates.flatMap((date) => {
    const { year, month, day } = dateParts(date);
    const start = Date.parse(`${year}-${month}-${day}T00:00:00Z`) / 1000;
    return midnights.map((midnight) => start + midnight);
  });
  const written = (seconds: number[]) => seconds.flatMap((each) => [each, each * 1000]).join("|") || "(?!)";
  if (times.length === 0) return undefined;
  const alone = written(times.filter((time) => !isUsualDuration(time)));
  return {
    alone: new RegExp(`^\\s*(?:${alone})(?:\\.0+)?(?:[+-]\\d{4})?\\s*$`),
    inside: new RegExp(`(?<![\\d.])(?:${written(times)})(?!\\d)`),
  };
};
