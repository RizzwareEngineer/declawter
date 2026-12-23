import { createHash } from "node:crypto";
import { constants, gunzipSync, inflateSync } from "node:zlib";
import { type DetailName, type Details, detailNames } from "../core/types.ts";
import { commonWords } from "./common-words.ts";
import { type Field, fieldsOf, segmentsOf } from "./fields.ts";
import { streetTypes } from "./street-types.ts";

export type Header = { name: string; value: string | Uint8Array };
export type OutgoingRequest = {
  method: string;
  host: string;
  path: string;
  query: string;
  headers: Header[];
  body?: string;
};
export type Known = {
  patterns: Pattern[];
  nameParts: NameParts[];
  streetParts: StreetParts[];
  phoneParts: RegExp[][];
  birthDates: BirthDate[];
  parts: RegExp;
  respellings: Respelling[];
  hashes: Hashes;
};

type Pattern = { name: DetailName; pattern: RegExp; inPiece?: RegExp; onlyInLowerCase?: true; weak?: true };
type Shape = Omit<Pattern, "name">;
type NameParts = { first: RegExp; longFirst: RegExp; last: RegExp; initial: RegExp; common: boolean };
type StreetParts = { number: RegExp; typed: RegExp | undefined; untyped: RegExp | undefined };
type BirthDate = Record<DatePart, RegExp>;
type DatePart = "month" | "day" | "year";
type Respelling = { pattern: RegExp; full: string };
type Hashes = Map<string, { digest: string; meaning: string }[]>;
type PlacedField = Field & { folded: string; at: number };
type Reading = { text: string; noisy: boolean };
type Search = {
  fields: Map<string, PlacedField[]>;
  folds: Map<string, string | undefined>;
  fieldsRead: number;
  sources: Map<string, number>;
  texts: Map<string, Reading & { depth: number }>;
  charactersLeft: number;
  unread: boolean;
};
type Match = { name: DetailName; start: number; end: number; weak: boolean };

const needCompany: DetailName[] = ["city", "state", "zip code"];
const company: DetailName[] = ["street address", "full name"];
const companyOfTwo: DetailName[] = ["email", "phone", "birth date"];
const deepestEscape = 6;
const deepestBase64 = 2;
const mostCharacters = 2_400_000;
const longestValue = 200;
const mostUnpacked = 600_000;
const nearby = 40;
const nearbyInDate = 8;
const costOfField = 8;
const unreadableCharacter = String.raw`(?![\t-\r])[\ufffd\p{Cc}]`;
const unreadable = new RegExp(unreadableCharacter, "u");
const noise = new RegExp(
  `${unreadableCharacter}(?:(?:(?!${unreadableCharacter}).){0,2}${unreadableCharacter})*`,
  "gsu",
);

const escapesOf = (hex: string, decimal: string, names: string) =>
  [
    `%(?:25)*(?:u00)?${hex}`,
    `\\\\(?<!\\\\\\\\)\\\\*(?:(?:u00|x)${hex}|u\\{0*${hex}\\})`,
    `=(?<=[a-z0-9]=)${hex}(?=[a-z])`,
    `&(?:amp;)*(?:#x0*${hex}|#0*${decimal}|${names});`,
  ].join("|");
const punctuationName = "(?:commat|period|comma|lowbar|plus|sol|nbsp)";
const escapedPunctuation = new RegExp(
  escapesOf(
    "(?:2[0-9a-f]|3[a-f]|40|5[b-f]|60|7[b-e])",
    "(?:3[2-9]|4[0-7]|5[89]|6[0-4]|9[1-6]|12[3-6])",
    punctuationName,
  ),
  "gi",
);
const escapedBreak =
  /%(?:25)*(?:0[9ad]|2[26cf]|3[a-e]|5[b-d]|7[b-d])|(?<!\\)\\+u00(?:2[26cf]|3[a-e])|&(?:amp;)*quot;/gi;
const breaks = new RegExp(
  String.raw`[&=":;,<>{}[\]|/\\\t\r\n]|(?<=\d)\.(?=[\s+]|$)|${escapedBreak.source}`,
  "gi",
);
const breakCharacter = (escaped: string) =>
  escaped.endsWith(";") ? '"' : String.fromCharCode(Number.parseInt(escaped.slice(-2), 16));
const accentEntity = /&([a-z])(?:acute|grave|circ|uml|tilde|cedil|ring|caron|slash|strok);/gi;
const ligatureEntity = /&(sz|ae|oe)lig;/gi;

const plainLetters: Record<string, string> = {
  ß: "ss",
  ẞ: "SS",
  æ: "ae",
  Æ: "AE",
  œ: "oe",
  Œ: "OE",
  ø: "o",
  Ø: "O",
  ł: "l",
  Ł: "L",
  đ: "d",
  Đ: "D",
};

const isAscii = (text: string) => !/[^\0-\x7f]/.test(text);
const inLatin = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/[ßẞæÆœŒøØłŁđĐ]/g, (letter) => plainLetters[letter] ?? letter)
    .replace(/[^\p{L}\p{N}]+/gu, " ");
const plain = (text: string) => {
  const readable = text.replace(escapedPunctuation, " ");
  return ` ${(isAscii(readable) ? readable.replace(/[^A-Za-z0-9]+/g, " ") : inLatin(readable)).trim()} `;
};

const fold = (text: string) => plain(text).toLowerCase();
const wordsOf = (text: string) => fold(text).split(" ").filter(Boolean);
const joined = (words: string[]) => words.join(" ?");
const bordered = (pattern: string) => new RegExp(`(?<= )(?:${pattern})(?= )`, "g");
const whole = (pattern: string) => new RegExp(`^ (?:${pattern}) $`);

const anyOf = (forms: string[]) => {
  const different = [...new Set(forms.filter(Boolean))];
  return different.length > 1 ? `(?:${different.join("|")})` : (different[0] ?? "");
};

const digestKinds = ["md5", "sha1", "sha224", "sha256", "sha384", "sha512"];
const shortestDigest = 22;
const digestStart = 8;
const normalDigest = (text: string) => text.toLowerCase().replaceAll("-", "+").replaceAll("_", "/");

const title = "(?:dr|mr|mrs|ms|miss|mx|prof|professor|rev|sir)";
const isTitle = whole(title);
const suffix = "(?:jr|sr|ii|iii|iv|esq|ph ?d|m ?d)";
const isSuffix = whole(suffix);
const twoLetters: Record<string, string> = { ä: "ae", ö: "oe", ø: "oe", ü: "ue" };
const spellings = (word: string) => [
  word,
  word.normalize("NFC").replace(/[äöøü]/gi, (letter) => twoLetters[letter.toLowerCase()] ?? letter),
];
const nameWord = (word: string) => anyOf(spellings(word).map((form) => joined(wordsOf(form))));

const nameWords = (value: string) => {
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
const breakLetter = "ǂ";
const never = /(?!)/;
const wholePiece = (pattern: string) =>
  new RegExp(`(?:^|${breakLetter}) (?:${pattern}) (?=$|${breakLetter})`);
const word = "\\p{L}+ ";

const nameShape = (value: string): { patterns: Shape[]; parts?: NameParts } => {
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

const phoneDigits = (value: string) => {
  const groups = (value.split(/ext|x|#/i)[0] ?? "").match(/\d+/g) ?? [];
  const digits = groups.join("").replace(/^1(?=\d{10}$)/, "");
  if (digits.length < 7) throw new Error("phone needs at least 7 digits");
  return { digits, groups };
};

const phonePattern = (value: string) =>
  new RegExp(`(?<!\\d)(?:(?:00)?1 ?)?${joined([...phoneDigits(value).digits])}(?!\\d)`, "g");

const phoneSplits = (value: string): RegExp[][] => {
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

const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const dateParts = (value: string) => {
  const [, year = "", month = "", day = ""] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value.trim()) ?? [];
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(day))
    throw new Error("birth date must be a real date in the form YYYY-MM-DD");
  const name = months[Number(month) - 1] ?? "";
  const word = `(?:${name}|${name.slice(0, 3)}${name === "september" ? "|sept" : ""})`;
  return { year, month, day, word };
};

const loose = (digits: string) => digits.replace(/^0/, "0?");

const datePattern = (value: string) => {
  const { year, month, day, word } = dateParts(value);
  const [m, d] = [loose(month), `${loose(day)}(?:st|nd|rd|th)?`];
  const orders = [
    `${year}(?: ${m} ${loose(day)}|${month}${day})`,
    `(?:${m} ${loose(day)} |${month}${day})${year}`,
    `(?:${loose(day)} ${m} |${day}${month})${year}`,
    `${word} ?${d} ?${year}`,
    `${d} ?(?:of )?${word} ?${year}`,
    `${year} ?${word} ?${d}`,
  ];
  return new RegExp(`(?<= )(?:${orders.join("|")})(?= |t\\d)`, "g");
};

const birthDateFields = (value: string): BirthDate => {
  const { year, month, day, word } = dateParts(value);
  return {
    month: whole(`${loose(month)}|${word}`),
    day: whole(loose(day)),
    year: whole(`${year}|${year.slice(2)}`),
  };
};

const shortDate = (value: string): Respelling => {
  const { year, month, day, word } = dateParts(value);
  const [m, d] = [loose(month), loose(day)];
  const orders = [
    `(?:${m}/${d}|${d}/${m})/`,
    `${month}([.-])${day}\\1`,
    `${day}([.-])${month}\\2`,
    `${d}([/.-])${word}\\3`,
  ];
  const before = "(?<![\\p{L}\\p{N}./-])";
  const after = "(?![\\p{L}\\p{N}]|[./-][\\p{L}\\p{N}])";
  return {
    pattern: new RegExp(`${before}(?:${orders.join("|")})${year.slice(2)}${after}`, "giu"),
    full: value.trim(),
  };
};

const compass = [
  ["north", "n"],
  ["south", "s"],
  ["east", "e"],
  ["west", "w"],
];

const directionOf = (word: string) =>
  (/^(north|south|n|s)?(east|west|e|w)?$/.exec(word)?.slice(1) ?? [])
    .flatMap((part) => compass.filter((forms) => forms.includes(part)))
    .map((forms) => `(?:${forms.join("|")})`)
    .join(" ?");

const streetType = (word: string) => streetTypes.find((forms) => forms.includes(word));

const otherStreetWords = [
  ["saint", "st"],
  ["mount", "mt", "mnt"],
  ["first", "1st"],
  ["second", "2nd"],
  ["third", "3rd"],
  ["fourth", "4th"],
  ["fifth", "5th"],
  ["sixth", "6th"],
  ["seventh", "7th"],
  ["eighth", "8th"],
  ["ninth", "9th"],
  ["tenth", "10th"],
  ["eleventh", "11th"],
  ["twelfth", "12th"],
  ["thirteenth", "13th"],
  ["fourteenth", "14th"],
  ["fifteenth", "15th"],
  ["sixteenth", "16th"],
  ["seventeenth", "17th"],
  ["eighteenth", "18th"],
  ["nineteenth", "19th"],
  ["twentieth", "20th"],
];

const streetWord = (word: string) =>
  directionOf(word) ||
  anyOf(otherStreetWords.find((forms) => forms.includes(word)) ?? streetType(word) ?? [word]);
const streetWords = (words: string[]) => joined(words.map(streetWord));

const unit = "(?:apt|apartment|unit|suite|ste|floor|fl|room|rm|lot|building|bldg|space|spc|trailer|trlr)";
const isUnit = whole(unit);
const poBox = "(?:p ?o|post office) ?box";
const houseNumber =
  /^\s*(?!\d+(?:st|nd|rd|th)\s)(\d[\p{L}\d]*(?:-[\p{L}\d]+)*)(?:\s+(\d+\/\d+))?\s+(\S.*)$/iu;

const withOptionalDirections = (words: string[]) => {
  const from = words.findIndex((word) => !directionOf(word));
  if (from < 0) return streetWords(words);
  const to = words.findLastIndex((word) => !directionOf(word)) + 1;
  const [before, after] = [words.slice(0, from), words.slice(to)].map(streetWords);
  return `${before ? `(?:${before} ?)?` : ""}${streetWords(words.slice(from, to))}${after ? `(?: ?${after})?` : ""}`;
};

const streetShape = (value: string, cities: string[] = []): { patterns: Shape[]; parts?: StreetParts } => {
  const [, box] = new RegExp(`^ ${poBox} (?:no |number )?([\\p{L}\\d]+) `, "u").exec(fold(value)) ?? [];
  if (box)
    return {
      patterns: [{ pattern: bordered(`${poBox} (?:no |number )?${box}`) }],
      parts: { number: whole(box), typed: whole(`${poBox}(?: no| number)?`), untyped: undefined },
    };
  const [, house, fraction = "", street = ""] =
    value
      .split(/[,#\n]/)
      .map((piece) => houseNumber.exec(piece))
      .find(Boolean) ?? [];
  const all = wordsOf(house ? street : value);
  const unitAt = all.findIndex((word, at) => at > 0 && isUnit.test(` ${word} `));
  const words = unitAt < 0 ? all : all.slice(0, unitAt);
  if (!house && words.every((word, at) => directionOf(word) || (at === words.length - 1 && streetType(word))))
    return { patterns: [{ pattern: bordered(joined(all)) }] };
  const number = house
    ? `${joined(wordsOf(house))}${fraction ? `(?: ${joined(wordsOf(fraction))})?` : ""}`
    : "";
  const before = number ? `${number} ?` : "";
  const after = [`$`, breakLetter, "\\d", `${unit} `, ...cities.map((city) => joined(wordsOf(city)))];
  const numberLast = (streets: string): Shape => {
    const pattern = `(?<= )(?:${streets}) ?${number}(?= )`;
    return { pattern: new RegExp(pattern, "g"), inPiece: new RegExp(`${pattern} (?:${after.join("|")})`) };
  };
  const typesAt = words.flatMap((word, at) => (at > 0 && streetType(word) ? [at] : [])).reverse();
  const [typeAt] = typesAt;
  if (typeAt === undefined) {
    const written = streetWords(words);
    const label = words.some(streetType) ? "typed" : "untyped";
    const field = new RegExp(`^ ${withOptionalDirections(words)}(?: ${unit} .*)? $`);
    const parts = { number: whole(number), typed: undefined, untyped: undefined, [label]: field };
    const patterns = [{ pattern: bordered(`${before}${written}`) }];
    return house ? { patterns: [...patterns, numberLast(written)], parts } : { patterns };
  }
  const later = wordsOf(value.slice(value.indexOf(street) + street.length));
  const streets = typesAt.map((at) => `${streetWords(words.slice(0, at))} ?${streetWord(words[at] ?? "")}`);
  const typed = typesAt.map((at, index) => {
    const rest = [...all.slice(at + 1), ...(house ? later : [])];
    const tail = rest.length > 0 ? `(?: ${streetWords(rest)})?` : "";
    return `${streets[index]}${tail}`;
  });
  const patterns: Shape[] = [{ pattern: bordered(`${before}(?:${typed.join("|")})`) }];
  if (!house) return { patterns };
  patterns.push(numberLast(streets.join("|")));
  const name = words.slice(0, typeAt);
  const isTelling = name.some((word) => word.length > 2 && !directionOf(word));
  const nameOnly = bordered(`${before}${streetWords(name)}`);
  if (isTelling) patterns.push({ pattern: nameOnly, inPiece: nameOnly });
  const typedFields = typesAt.map(
    (at) => `${withOptionalDirections(words.slice(0, at))} ?${streetWord(words[at] ?? "")}(?: .*)?`,
  );
  return {
    patterns,
    parts: {
      number: whole(number),
      typed: whole(typedFields.join("|")),
      untyped: whole(`${withOptionalDirections(name)}(?: ${unit} .*)?`),
    },
  };
};

const stateNames: Record<string, string> = {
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

const codeThatIsAWord = /(?<![\p{L}\p{N}])(?:CO|DE|HI|ID|IN|LA|MA|MD|ME|MS|OH|OK|OR|PA|PR)(?![\p{L}\p{N}])/gu;
const quietWords = (text: string) =>
  text.replace(codeThatIsAWord, (code, at: number) => {
    const before = text.slice(Math.max(0, at - 8), at);
    const after = text.slice(at + 2, at + 10);
    const standsAlone =
      /(?:^|[^\p{L}\p{N} +/_-])[ +]*$/u.test(before) && /^[ +]*(?:$|[^\p{L}\p{N} +:/_-])/u.test(after);
    return standsAlone || /^[ +]\d{5}(?!\d)/.test(after) ? code : code.toLowerCase();
  });

const zipPattern = (words: string[]) => {
  const [, zip, more] = /^(\d{5})(\d{4})$/.exec(words.join("")) ?? [];
  return bordered(zip ? `${zip}(?: ?${more})?` : joined(words));
};

const emailParts = (value: string) => {
  const [, local = "", domain = ""] = /^([^\s@]+)@([^\s@]+)$/.exec(value.trim()) ?? [];
  if (!local) throw new Error("email needs one @ between two parts");
  return { local: local.replace(/(?<=.)\+.*$/, ""), domain };
};

const escapable = (char: string) => {
  const code = char.charCodeAt(0);
  const hex = code.toString(16).padStart(2, "0");
  return `(?:\\u${hex.padStart(4, "0")}|${escapesOf(hex, String(code), punctuationName)})`;
};
const literal = (text: string) => text.replace(/[^\p{L}\p{M}\p{N}]/gu, escapable);

const tagged = (value: string): Respelling => {
  const { local, domain } = emailParts(value);
  return {
    pattern: new RegExp(
      `${literal(`${local}+`)}[^\\s@&=,;]{1,64}?${literal("@")}(?=${literal(domain)})`,
      "gi",
    ),
    full: `${local}@`,
  };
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

const patternsOf = (name: DetailName, value: string, details: Details): Shape[] => {
  const words = wordsOf(value);
  if (words.length === 0) throw new Error(`${name} has an empty value`);
  if (name === "street address") return streetShape(value, details.city).patterns;
  if (name === "full name") return nameShape(value).patterns;
  return [{ pattern: patternOf(name, value, words) }];
};

type Written = { form: string; meaning: string };

const capitals = (text: string) =>
  text.toLowerCase().replace(/(?<![\p{L}\p{N}'’])\p{L}/gu, (letter) => letter.toUpperCase());

const writings = (text: string) => {
  const words = wordsOf(text);
  const forms = [...spellings(text.normalize("NFC")), words.join(" "), words.join("")];
  return forms.flatMap((form) => [form, form.toLowerCase(), form.toUpperCase(), capitals(form)]);
};

const same = (texts: string[]): Written[] => texts.map((form) => ({ form, meaning: form }));
const meaning = (value: string, texts: string[]): Written[] =>
  texts.map((form) => ({ form, meaning: value }));

const writtenNames = (value: string) => {
  const words = nameWords(value);
  const [first = ""] = words;
  const last = words.at(-1) ?? "";
  const parts = words.length < 2 ? [] : [words.slice(0, -1).join(" "), first, last, ...last.split(/\p{Pd}/u)];
  const whole = [value, words.join(" "), `${first} ${last}`, `${last} ${first}`, `${last}, ${first}`];
  return [...parts, ...whole].flatMap((text) => same(writings(text)));
};

const phoneForms = (value: string) => {
  const { digits, groups } = phoneDigits(value);
  const inside = /^\s*\+/.test(value) && groups.length > 1 ? groups.slice(1).join("") : "";
  const national = digits.length === 10 || inside.length < 6 ? [] : [inside, `0${inside}`];
  return { digits, national };
};

const writtenPhones = (value: string) => {
  const { digits, national } = phoneForms(value);
  const local = [digits];
  if (digits.length === 10) {
    const [area, prefix, line] = [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6)];
    local.push(
      ...["-", ".", " "].map((gap) => [area, prefix, line].join(gap)),
      `(${area}) ${prefix}-${line}`,
    );
  }
  const forms = local.flatMap((form) =>
    ["", "+", "1", "+1", "1 ", "+1 ", "1-", "+1-"].map((code) => code + form),
  );
  return meaning(digits, [value, ...forms, ...national]);
};

const writtenEmails = (value: string) => {
  const { local, domain } = emailParts(value);
  const address = `${local}@${domain}`;
  const withoutDots = `${local.replaceAll(".", "")}@${domain}`;
  return meaning(address, [
    ...[value, address, withoutDots].flatMap(writings),
    `${capitals(local)}@${domain}`,
  ]);
};

const writtenStreets = (value: string) => {
  const line = value.split(/[,#\n]/).find((piece) => houseNumber.test(piece)) ?? value;
  const written = [value, line].map((text) => text.toLowerCase().replaceAll(".", "").trim());
  const formsOf = (part: string) =>
    compass.find((forms) => forms.includes(part)) ?? streetType(part) ?? [part];
  const lines = written.flatMap((text) =>
    text
      .split(/(?<=[ ,])|(?=[ ,])/)
      .map((part) => formsOf(part))
      .reduce<string[]>(
        (made, forms) => made.flatMap((start) => forms.map((form) => start + form)).slice(0, 48),
        [""],
      ),
  );
  return meaning(value, [value, line, ...lines].flatMap(writings));
};

const writtenDates = (value: string) => {
  const { year, month, day } = dateParts(value);
  const orders = [
    [year, month, day],
    [month, day, year],
    [day, month, year],
  ];
  const parts = [year, month, day].flatMap((part) => [part, part.replace(/^0/, "")]);
  return [
    ...meaning(
      value.trim(),
      orders.flatMap((order) => ["", "-", "/", "."].map((gap) => order.join(gap))),
    ),
    ...same(parts),
  ];
};

const writtenForms = (name: DetailName, value: string): Written[] => {
  switch (name) {
    case "full name":
      return writtenNames(value);
    case "phone":
      return writtenPhones(value);
    case "email":
      return writtenEmails(value);
    case "street address":
      return writtenStreets(value);
    case "birth date":
      return writtenDates(value);
    case "state": {
      const state = Object.entries(stateNames).find((forms) => forms.includes(wordsOf(value).join(" ")));
      return meaning(value, (state ?? [value]).flatMap(writings));
    }
    case "zip code":
      return meaning(value, [value, wordsOf(value).join("").slice(0, 5)].flatMap(writings));
    default:
      return meaning(value, writings(value));
  }
};

const hashesOf = (details: Details): Hashes => {
  const meanings = new Map(
    detailNames.flatMap((name) =>
      (details[name] ?? []).flatMap((value) =>
        writtenForms(name, value).map(({ form, meaning }) => [form.trim(), meaning.toUpperCase()] as const),
      ),
    ),
  );
  meanings.delete("");
  const hashes: Hashes = new Map();
  for (const [form, meaning] of meanings)
    for (const kind of digestKinds) {
      const bytes = createHash(kind).update(form).digest();
      for (const text of [bytes.toString("hex"), bytes.toString("base64").replace(/=+$/, "")]) {
        const digest = normalDigest(text);
        const start = digest.slice(0, digestStart);
        hashes.set(start, [...(hashes.get(start) ?? []), { digest, meaning }]);
      }
    }
  return hashes;
};

const digestRuns = new RegExp(`[A-Za-z0-9+/_-]{${shortestDigest},}={0,2}`, "g");

const unhash = (text: string, hashes: Hashes) =>
  text.replace(digestRuns, (run) => {
    const normal = normalDigest(run);
    let told = "";
    let from = 0;
    for (const { index } of normal.matchAll(/(?<![a-z0-9])[^=]/g)) {
      if (index < from) continue;
      const hit = hashes
        .get(normal.slice(index, index + digestStart))
        ?.find(
          ({ digest }) =>
            normal.startsWith(digest, index) && !/[a-z0-9]/.test(normal[index + digest.length] ?? ""),
        );
      if (!hit) continue;
      told += run.slice(from, index) + hit.meaning;
      from = index + hit.digest.length;
    }
    return from === 0 ? run : told + run.slice(from).replace(/=+$/, "");
  });

export const prepare = (details: Details): Known => {
  const nameParts = (details["full name"] ?? []).flatMap((value) => nameShape(value).parts ?? []);
  const streetParts = (details["street address"] ?? []).flatMap((value) => streetShape(value).parts ?? []);
  const phoneParts = (details.phone ?? []).flatMap(phoneSplits);
  const birthDates = (details["birth date"] ?? []).map(birthDateFields);
  const patterns = detailNames.flatMap((name) =>
    (details[name] ?? []).flatMap((value) =>
      patternsOf(name, value, details).map((pattern) => ({ name, ...pattern })),
    ),
  );
  const states = patterns
    .filter(({ name }) => name === "state")
    .map(({ pattern }) => `^ ${pattern.source} $`);
  const parts = [
    ...nameParts.flatMap(({ first, longFirst, last, initial }) => [first, longFirst, last, initial]),
    ...streetParts.flatMap(({ number, typed, untyped }) => [number, typed, untyped]),
    ...phoneParts.flat(),
    ...birthDates.flatMap(({ month, day, year }) => [month, day, year]),
  ].flatMap((part) => part?.source ?? []);
  return {
    patterns,
    nameParts,
    streetParts,
    phoneParts,
    birthDates,
    parts: new RegExp([...new Set([...parts, ...states])].join("|") || "$^", "u"),
    respellings: [...(details.email ?? []).map(tagged), ...(details["birth date"] ?? []).map(shortDate)],
    hashes: hashesOf(details),
  };
};

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
const bytesToText = (bytes: Uint8Array) => {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return Buffer.from(bytes).toString("latin1");
  }
};

const character = (code: number) => (code <= 0x10ffff ? String.fromCodePoint(code) : " ");

const namedCharacters = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["commat", "@"],
  ["period", "."],
  ["plus", "+"],
  ["shy", ""],
  ["zwj", ""],
  ["zwnj", ""],
  ["lrm", ""],
  ["rlm", ""],
]);

const digitValue = (code: number) => {
  const place = code % 16;
  return /\p{Nd}/u.test(String.fromCodePoint(code - place)) ? place : place - 6;
};
const inPlainDigits = (text: string) =>
  isAscii(text)
    ? text
    : text
        .replace(/\p{Cf}/gu, "")
        .replace(/[\u{1d7ce}-\u{1d7ff}]/gu, (digit) => digit.normalize("NFKD"))
        .replace(/(?![0-9])\p{Nd}/gu, (digit) => String(digitValue(digit.codePointAt(0) ?? 0)));

const unescapeOnce = (text: string) =>
  text
    .replace(/(?:%[0-9a-f]{2})+/gi, (run) => bytesToText(Buffer.from(run.replaceAll("%", ""), "hex")))
    .replace(/%u([0-9a-f]{4})/gi, (_, unit: string) => String.fromCharCode(Number.parseInt(unit, 16)))
    .replace(
      /\\(?:u([0-9a-f]{4})|u\{([0-9a-f]{1,6})\}|x([0-9a-f]{2})|(.))/gis,
      (_, unit?: string, long?: string, short?: string, char = "") => {
        const code = unit ?? short;
        if (code) return String.fromCharCode(Number.parseInt(code, 16));
        if (long) return character(Number.parseInt(long, 16));
        return /[bfnrt]/.test(char) ? " " : char;
      },
    )
    .replace(accentEntity, "$1")
    .replace(ligatureEntity, (_, letters: string) => (letters.toLowerCase() === "sz" ? "ss" : letters))
    .replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));?/gi, (_, hex?: string, decimal?: string) =>
      character(hex ? Number.parseInt(hex, 16) : Number(decimal)),
    )
    .replace(/&([a-z]{2,31});/gi, (_, name: string) => namedCharacters.get(name.toLowerCase()) ?? " ");

const levels = (text: string) => {
  const found = [inPlainDigits(text)];
  let next = inPlainDigits(unescapeOnce(text));
  while (next !== found.at(-1) && found.length < deepestEscape) {
    found.push(next);
    next = inPlainDigits(unescapeOnce(next));
  }
  return { found, deeper: next !== found.at(-1) };
};

const fromMail = (text: string) =>
  text
    .replace(/=\r?\n/g, "")
    .replace(/(?:=[2-9A-F][0-9A-F]){2,}|=[2-7](?:[A-F]|[0-9](?=[A-Za-z]))/g, (run) =>
      bytesToText(Buffer.from(run.replaceAll("=", ""), "hex")),
    );

const base64Runs = (text: string) =>
  text
    .replace(/(?:\r?\n| )(?<=[A-Za-z0-9+/]{16}(?:\r?\n| ))(?=[A-Za-z0-9+/])/g, "")
    .match(/[A-Za-z0-9+/_-]{8,}/g) ?? [];
const decode = (run: string, shift: number) => Buffer.from(run.slice(shift), "base64").toString("utf8");
const shifts = [0, 1, 2, 3];

const inTwoBytes = /(?:[\t-~]\0){3}/;
const fromTwoBytes = (run: string, shift: number) => {
  const bytes = Buffer.from(run.slice(shift), "base64");
  const at = bytes.toString("latin1").search(inTwoBytes);
  return at < 0 ? [] : [bytes.subarray(at % 2).toString("utf16le")];
};

const fromBase64 = (text: string): Reading[] => {
  const runs = base64Runs(text);
  return shifts.flatMap((shift) => {
    const all = runs.map((run) => decode(run, shift));
    const wide = runs.flatMap((run, at) => (inTwoBytes.test(all[at] ?? "") ? fromTwoBytes(run, shift) : []));
    return [all, wide].flatMap((texts) => {
      const decoded = texts.join("\n");
      return decoded ? [{ text: decoded.replace(noise, "\ufffd"), noisy: unreadable.test(decoded) }] : [];
    });
  });
};

const packed =
  /H4sI[A-Za-z0-9+/_-]{8,}|(?<![A-Za-z0-9+])e(?:A[E-H]|F[4-7]|J[w-z]|N[o-r])[A-Za-z0-9+/_-]{8,}/g;

const holdsBase64 = (text: string) =>
  base64Runs(text).some(
    (run) =>
      run.length >= 14 &&
      shifts.some((shift) => {
        const decoded = decode(run, shift);
        return !unreadable.test(decoded) || /[\t-\r -~]{16}/.test(decoded);
      }),
  );

const unpack = (run: string): string | undefined => {
  const bytes = Buffer.from(run, "base64");
  const options = { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: mostUnpacked };
  const isGzip = run.startsWith("H4sI");
  try {
    return bytesToText((isGzip ? gunzipSync : inflateSync)(bytes, options));
  } catch (error) {
    return isGzip || (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? undefined : "";
  }
};

const place = (fields: Field[], search: Search, { parts }: Known) => {
  search.fieldsRead += nearby;
  for (const field of fields) {
    search.fieldsRead += 1;
    if (field.value.length >= longestValue) continue;
    let folded = search.folds.get(field.value);
    if (folded === undefined && !search.folds.has(field.value)) {
      const text = fold(field.value);
      folded = parts.test(text) ? text : undefined;
      search.folds.set(field.value, folded);
    }
    if (folded === undefined) continue;
    const placed = { ...field, folded, at: search.fieldsRead };
    const others = search.fields.get(folded);
    if (others) others.push(placed);
    else search.fields.set(folded, [placed]);
  }
};

const amountLabel =
  /qty|quant|(?<!ac)count(?![ry])|amount|price|cost|total|year|month|week|hour|page|size|limit|offset|width|height|stock|(?:id|day)\W*$|(?:^|[^a-z])(?:min|max|[whv]\W*$)/i;
const isAmount = ({ name }: Field) => amountLabel.test(name.slice(name.lastIndexOf(" ") + 1));

const read = ({ text: source, noisy }: Reading, search: Search, known: Known, depth = 0) => {
  if ((search.sources.get(source) ?? depth + 1) <= depth) return;
  if (search.charactersLeft < 0) {
    search.unread = true;
    return;
  }
  search.sources.set(source, depth);
  const add = (text: string) => {
    const earlier = search.texts.get(text);
    if (earlier && earlier.depth <= depth && (noisy || !earlier.noisy)) return false;
    search.charactersLeft -= text.length;
    if (search.charactersLeft < 0) {
      search.unread = true;
      return false;
    }
    search.texts.set(text, { text, noisy: noisy && earlier?.noisy !== false, depth });
    return true;
  };
  const { found, deeper } = levels(source);
  if (deeper) search.unread = true;
  for (const text of found.flatMap((level) => (noisy ? [level] : [level, fromMail(level)]))) {
    const told = known.respellings.reduce(
      (now, { pattern, full }) => now.replace(pattern, () => full),
      unhash(text, known.hashes),
    );
    if (!add(told)) continue;
    const values = fieldsOf(
      told.replace(escapedBreak, breakCharacter).replace(escapedPunctuation, " "),
    ).filter(({ value }) => !noisy || !unreadable.test(value));
    search.charactersLeft -= values.length * costOfField;
    place(values, search, known);
    place(segmentsOf(told), search, known);
    if (depth < deepestBase64) {
      for (const inner of fromBase64(text)) read(inner, search, known, depth + 1);
      for (const run of text.match(packed) ?? []) {
        const inner = search.charactersLeft < 0 ? undefined : unpack(run);
        if (inner === undefined) search.unread = true;
        else if (inner) read({ text: inner, noisy: unreadable.test(inner) }, search, known, depth + 1);
      }
    } else if (holdsBase64(text) || text.search(packed) >= 0) search.unread = true;
    add(
      values
        .map((field) => (/^\s*\d+\s*$/.test(field.value) && isAmount(field) ? breakLetter : field.value))
        .join("\n"),
    );
  }
};

const matchesIn = ({ text, noisy }: Reading, { patterns }: Known): Match[] => {
  const cased = plain(quietWords(text));
  const folded = cased.toLowerCase();
  let pieces: string | undefined;
  const isInPiece = (pattern: RegExp) => {
    pieces ??= fold(text.replace(breaks, ` ${breakLetter} `));
    return pieces.search(pattern) >= 0;
  };
  return patterns.flatMap(({ name, pattern, inPiece, onlyInLowerCase, weak = false }) => {
    const matches = Array.from(folded.matchAll(pattern), ({ 0: found, index }) => ({
      written: cased.slice(index, index + found.length),
      match: { name, start: index, end: index + found.length, weak },
    })).filter(
      ({ written }) =>
        !(name === "state" && written.length <= 2 && (noisy || written !== written.toUpperCase())),
    );
    if (matches.length === 0) return [];
    const sure = onlyInLowerCase
      ? matches.filter(({ written }) => written.split(" ").every((part) => /^\p{Lu}/u.test(part)))
      : [];
    const all = !inPiece || isInPiece(inPiece) ? matches : sure;
    return all.map(({ match }) => match);
  });
};

const outermost = (matches: Match[], allowed: ReadonlySet<DetailName>): Match[] => {
  const holds = ({ name, weak }: Match) => !weak && (allowed.has(name) || !needCompany.includes(name));
  const ordered = matches.toSorted(
    (a, b) => a.start - b.start || b.end - a.end || Number(allowed.has(b.name)) - Number(allowed.has(a.name)),
  );
  let reach = 0;
  return ordered.filter((match) => {
    if (match.end <= reach) return false;
    if (holds(match)) reach = match.end;
    return true;
  });
};

const fitting = (fields: Search["fields"], pattern: RegExp | undefined): PlacedField[] => {
  if (!pattern) return [];
  const groups = Array.from(fields).flatMap(([folded, group]) => (pattern.test(folded) ? [group] : []));
  return groups.length === 1 ? (groups[0] ?? []) : groups.flat().sort((a, b) => a.at - b.at);
};

const keyOf = ({ name, folded }: PlacedField) => `${name}=${folded}`;

const areDifferent = (lists: PlacedField[][], taken: string[] = []): boolean => {
  const [list, ...others] = lists;
  if (!list) return true;
  const keys = new Set<string>();
  for (const field of list) {
    keys.add(keyOf(field));
    if (keys.size > taken.length + others.length) break;
  }
  return [...keys].some((key) => !taken.includes(key) && areDifferent(others, [...taken, key]));
};

const firstAfter = (list: PlacedField[], at: number) => {
  let [low, high] = [0, list.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((list[middle]?.at ?? 0) < at) low = middle + 1;
    else high = middle;
  }
  return low;
};

const standTogether = (
  lists: PlacedField[][],
  isTelling: (field: PlacedField) => boolean,
  reach = nearby,
) => {
  const [list = [], ...others] = lists;
  if (lists.some(({ length }) => length === 0)) return false;
  if (lists.some((some) => some.some(isTelling)) && areDifferent(lists)) return true;
  return list.some((field) => {
    const near = others.map((other) =>
      other.slice(firstAfter(other, field.at - reach), firstAfter(other, field.at + reach + 1)),
    );
    return near.every(({ length }) => length > 0) && areDifferent([[field], ...near]);
  });
};

const nameLabel = /name|first|last|given|family/i;

const firstLabel = /first|given|forename|fname|(?:^|[^a-z])fn(?![a-z])/i;
const lastLabel = /last|family|surname|lname|(?:^|[^a-z])ln(?![a-z])/i;

const inNameFields = (fields: Search["fields"], { nameParts }: Known): "full name" | "weak" | undefined => {
  let weak = false;
  for (const { first, longFirst, last, initial, common } of nameParts) {
    const find = (pattern: RegExp, label?: RegExp) =>
      fitting(fields, pattern).filter(
        ({ name, value, labelled, inPath }) =>
          (!inPath || value.length > 1 || nameLabel.test(name)) &&
          (!common || labelled || nameLabel.test(name) || /\p{Lu}/u.test(value)) &&
          (!label || label.test(name)),
      );
    const isTelling = ({ name }: Field) => !common || nameLabel.test(name);
    const lasts = find(last);
    if (lasts.length === 0) continue;
    const pairs = [
      [find(first), lasts],
      [find(longFirst, firstLabel), lasts],
      [find(longFirst), find(last, lastLabel)],
    ];
    if (pairs.some((pair) => standTogether(pair, isTelling))) return "full name";
    weak ||= standTogether([find(initial, firstLabel), lasts], isTelling);
  }
  return weak ? "weak" : undefined;
};

const streetLabel = /street|addr|road|thoroughfare|(?:^|[^a-z])(?:str|line[ _-]?1)(?![a-z0-9])/i;
const houseLabel = /house|premise|building|bldg|hnr/i;
const numberLabel = /(?:^|\W)(?:number|num|no|nr)$/i;

const inNumberAndStreet = (fields: Search["fields"], { streetParts }: Known) =>
  streetParts.some(({ number, typed, untyped }) => {
    const numbers = fitting(fields, number).filter((field) => !isAmount(field));
    if (numbers.length === 0) return false;
    const isNumber = ({ name, folded }: PlacedField) =>
      number.test(folded) && [streetLabel, houseLabel, numberLabel].some((label) => label.test(name));
    if (standTogether([numbers, fitting(fields, typed)], isNumber)) return true;
    const streets = fitting(fields, untyped);
    const labelled = streets.filter(({ name }) => streetLabel.test(name));
    const inHouse = numbers.filter(({ name }) => streetLabel.test(name) || houseLabel.test(name));
    return standTogether([numbers, labelled], isNumber) || standTogether([inHouse, streets], isNumber);
  });

const phoneLabel = /phone|tel|mobile|cell|fax|area/i;

const inPhoneFields = (fields: Search["fields"], { phoneParts }: Known) =>
  phoneParts.some((pieces) => {
    const lists = pieces.map((piece) => fitting(fields, piece).filter((field) => !isAmount(field)));
    const names = new Set(lists.flatMap((list) => list.slice(0, 1000).map(({ name }) => name)));
    const isTelling = ({ name }: Field) => phoneLabel.test(name);
    return (
      (names.size > 1 || [...names].some((name) => phoneLabel.test(name))) && standTogether(lists, isTelling)
    );
  });

const dateOrder = ["month", "day", "year"] as const;
const birthLabel = /birth|born|dob|bday/;
const dateLabels: Record<DatePart, RegExp> = {
  month: /month|(?:^|[^a-z])(?:mon|b?mm?)(?![a-z])/g,
  day: /day(?!s)|(?:^|[^a-z])b?dd?(?![a-z])/g,
  year: /year|(?:^|[^a-z])(?:yr|b?y{1,4})(?![a-z])/g,
};

const datePartOf = (name: string): DatePart | "any" | undefined => {
  const label = name.toLowerCase();
  const rest = label.replace(/birth[ _-]?(?:day|date)(?=.)|bday(?=.)/g, " ");
  const [last] = dateOrder
    .map((part) => ({ part, at: Array.from(rest.matchAll(dateLabels[part])).at(-1)?.index ?? -1 }))
    .sort((a, b) => b.at - a.at);
  if (last && last.at >= 0) return last.part;
  return birthLabel.test(label) ? "any" : undefined;
};

const inThreeFields = (fields: Search["fields"], { birthDates }: Known) => {
  const parts = new Map<string, ReturnType<typeof datePartOf>>();
  const partOf = ({ name }: Field) => {
    if (!parts.has(name)) parts.set(name, datePartOf(name));
    return parts.get(name);
  };
  return birthDates.some((date) =>
    standTogether(
      dateOrder.map((part) =>
        fitting(fields, date[part]).filter((field) => [part, "any"].includes(partOf(field) ?? "")),
      ),
      ({ name }) => birthLabel.test(name.toLowerCase()),
      nearbyInDate,
    ),
  );
};

const inStateField = (fields: Search["fields"], { patterns }: Known) =>
  patterns.some(
    ({ name: detail, pattern }) =>
      detail === "state" &&
      Array.from(fields).some(
        ([folded, group]) =>
          folded.match(pattern)?.[0] === folded.trim() &&
          group.some(
            ({ name, labelled, inPath }) => (labelled && !inPath) || /state|(?:^|\W)st$/i.test(name),
          ),
      ),
  );

export const judge = (
  known: Known,
  allow: readonly DetailName[],
  request: OutgoingRequest,
): "pass" | "cannot_inspect" | DetailName[] => {
  const allowed = new Set(allow);
  const sources = [
    request.method,
    request.host,
    request.path,
    request.query,
    ...request.headers.map(
      ({ name, value }) => `${name}: ${typeof value === "string" ? value : bytesToText(value)}`,
    ),
    request.body ?? "",
  ];
  const search: Search = {
    fields: new Map(),
    folds: new Map(),
    fieldsRead: 0,
    sources: new Map(),
    texts: new Map(),
    charactersLeft: mostCharacters,
    unread: false,
  };
  for (const text of new Set(sources)) read({ text, noisy: false }, search, known);
  const found = new Set<DetailName>();
  const inName = inNameFields(search.fields, known);
  let shortName = inName === "weak";
  for (const reading of search.texts.values())
    for (const { name, weak } of outermost(matchesIn(reading, known), allowed)) {
      if (weak) shortName = true;
      else found.add(name);
    }
  if (inName === "full name") found.add("full name");
  if (inNumberAndStreet(search.fields, known)) found.add("street address");
  if (inPhoneFields(search.fields, known)) found.add("phone");
  if (inThreeFields(search.fields, known)) found.add("birth date");
  if (inStateField(search.fields, known)) found.add("state");
  if (shortName && [...found].some((name) => name !== "state")) found.add("full name");
  const places = needCompany.filter((name) => found.has(name));
  const placesCount =
    company.some((name) => found.has(name)) ||
    (places.length > 1 && companyOfTwo.some((name) => found.has(name)));
  const names = detailNames.filter(
    (name) => found.has(name) && !allowed.has(name) && (placesCount || !needCompany.includes(name)),
  );
  if (names.length > 0) return names;
  return search.unread ? "cannot_inspect" : "pass";
};
