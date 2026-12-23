import { createHash } from "node:crypto";
import { type DetailName, type Details, detailNames } from "../core/types.ts";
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
  respellings: Respelling[];
};

type Pattern = { name: DetailName; pattern: RegExp; inOnePiece?: true };
type NameParts = { first: RegExp; longFirst: RegExp; last: RegExp };
type StreetParts = { number: RegExp; typed: RegExp | undefined; untyped: RegExp | undefined };
type BirthDate = Record<DatePart, RegExp>;
type DatePart = "month" | "day" | "year";
type Respelling = { pattern: RegExp; full: string };
type Field = { name: string; value: string; inPath?: true };
type ShortField = Field & { folded: string };
type Reading = { text: string; noisy: boolean };
type Search = {
  fields: Map<string, Field>;
  texts: Map<string, Reading & { depth: number }>;
  charactersLeft: number;
  unread: boolean;
};
type Match = { name: DetailName; start: number; end: number; vague: boolean };

const needCompany: DetailName[] = ["city", "state", "zip code"];
const company: DetailName[] = ["street address", "full name"];
const deepestEscape = 6;
const deepestBase64 = 2;
const mostCharacters = 4_000_000;
const longestName = 100;
const unreadable = /\ufffd|(?![\t-\r])\p{Cc}/u;

const punctuation = "(?:2[0-9a-f]|3[a-f]|40|5[b-f]|60|7[b-e])";
const punctuationName = "(?:commat|period|comma|lowbar|plus|sol|nbsp)";
const punctuationCode = "(?:3[2-9]|4[0-7]|5[89]|6[0-4]|9[1-6]|12[3-6])";
const escapedPunctuation = new RegExp(
  `%(?:25)*${punctuation}|(?<!\\\\)\\\\+u00${punctuation}|&(?:amp;)*(?:#x0*${punctuation}|#0*${punctuationCode}|${punctuationName});`,
  "gi",
);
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

const plain = (text: string) =>
  ` ${text
    .replace(escapedPunctuation, " ")
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/[ßẞæÆœŒøØłŁđĐ]/g, (letter) => plainLetters[letter] ?? letter)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

const fold = (text: string) => plain(text).toLowerCase();
const wordsOf = (text: string) => fold(text).split(" ").filter(Boolean);
const joined = (words: string[]) => words.join(" ?");
const bordered = (pattern: string) => new RegExp(`(?<= )(?:${pattern})(?= )`, "g");
const whole = (pattern: string) => new RegExp(`^ (?:${pattern}) $`);

const anyOf = (forms: string[]) => {
  const different = [...new Set(forms.filter(Boolean))];
  return different.length > 1 ? `(?:${different.join("|")})` : (different[0] ?? "");
};

const digestsOf = (texts: string[]) =>
  [...new Set(texts)].flatMap((text) =>
    ["md5", "sha1", "sha256"].flatMap((kind) => {
      const digest = createHash(kind).update(text).digest();
      return [digest.toString("hex"), joined(wordsOf(digest.toString("base64")))];
    }),
  );

const title = "(?:dr|mr|mrs|ms|miss|mx|prof|professor|rev|sir)";
const isTitle = whole(title);
const isSuffix = whole("jr|sr|ii|iii|iv");
const twoLetters: Record<string, string> = { ä: "ae", ö: "oe", ø: "oe", ü: "ue" };
const spellings = (word: string) => [
  word,
  word.normalize("NFC").replace(/[äöøü]/gi, (letter) => twoLetters[letter.toLowerCase()] ?? letter),
];
const nameWord = (word: string) => anyOf(spellings(word).map((form) => joined(wordsOf(form))));

const nameWords = (value: string) => {
  const [last = "", first] = value.split(",");
  const words = (first === undefined ? value : `${first} ${last}`)
    .split(/\s+/)
    .filter((word) => wordsOf(word).length > 0);
  while (words.length > 2 && isTitle.test(fold(words[0] ?? ""))) words.shift();
  if (words.length > 2 && isSuffix.test(fold(words.at(-1) ?? ""))) words.pop();
  return words;
};

const nameShape = (value: string): { pattern: string; parts?: NameParts } => {
  const words = nameWords(value);
  const [firstWord = ""] = words;
  const first = nameWord(firstWord);
  if (words.length < 2) return { pattern: first };
  const lastWord = words.at(-1) ?? "";
  const halves = lastWord.split(/\p{Pd}/u).filter((half) => half.length > 2);
  const lastWords = [lastWord, ...halves];
  const last = anyOf(lastWords.map(nameWord));
  const middle = words
    .slice(1, -1)
    .map((word) => `(?:${nameWord(word)} ?)?`)
    .join("");
  const hashed = (names: string[]) =>
    digestsOf(
      names
        .flatMap(spellings)
        .flatMap((name) => [name.normalize("NFC").toLowerCase(), wordsOf(name).join("")]),
    ).join("|");
  return {
    pattern: `${first} ?(?:\\p{L} )?${middle}${last}|${last} ?${first}`,
    parts: {
      first: new RegExp(
        `^ (?:(?:${title} )?${first}(?: \\p{L})? ?${middle} ?|(?:${hashed([firstWord, words.slice(0, -1).join(" ")])}) )$`,
        "u",
      ),
      longFirst: new RegExp(`^ (?:${title} )?${first}(?: \\p{L}+){1,2} $`, "u"),
      last: whole(`${middle}${last}|${hashed(lastWords)}`),
    },
  };
};

const phoneDigits = (value: string) => {
  const groups = (value.split(/ext|x|#/i)[0] ?? "").match(/\d+/g) ?? [];
  const digits = groups.join("").replace(/^1(?=\d{10}$)/, "");
  if (digits.length < 7) throw new Error("phone needs at least 7 digits");
  return { digits, groups };
};

const phonePattern = (value: string) => {
  const { digits, groups } = phoneDigits(value);
  const inside = /^\s*\+/.test(value) && groups.length > 1 ? groups.slice(1).join("") : "";
  const national = digits.length === 10 || inside.length < 6 ? [] : [inside, `0${inside}`];
  const hashes = digestsOf([digits, `+${digits}`, `1${digits}`, `+1${digits}`, ...national]).join("|");
  return new RegExp(`(?<!\\d)(?:(?:00)?1 ?)?${joined([...digits])}(?!\\d)|(?<= )(?:${hashes})(?= )`, "g");
};

const phoneSplits = (value: string): RegExp[][] => {
  const { digits, groups } = phoneDigits(value);
  const ends = groups.slice(0, -1).map((_, at) => groups.slice(0, at + 1).join("").length);
  const cuts = digits.length === 10 ? [3, 6] : ends.length > 0 ? ends : [1, 2, 3];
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

const streetShape = (value: string): { patterns: Omit<Pattern, "name">[]; parts?: StreetParts } => {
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
  const typesAt = words.flatMap((word, at) => (at > 0 && streetType(word) ? [at] : [])).reverse();
  const [typeAt] = typesAt;
  if (typeAt === undefined) {
    const written = streetWords(words);
    const label = words.some(streetType) ? "typed" : "untyped";
    const field = new RegExp(`^ ${withOptionalDirections(words)}(?: ${unit} .*)? $`);
    const parts = { number: whole(number), typed: undefined, untyped: undefined, [label]: field };
    return { patterns: [{ pattern: bordered(`${before}${written}`) }], ...(house ? { parts } : {}) };
  }
  const later = wordsOf(value.slice(value.indexOf(street) + street.length));
  const typed = typesAt.map((at) => {
    const rest = [...all.slice(at + 1), ...(house ? later : [])];
    const tail = rest.length > 0 ? `(?: ${streetWords(rest)})?` : "";
    return `${streetWords(words.slice(0, at))} ?${streetWord(words[at] ?? "")}${tail}`;
  });
  const patterns: Omit<Pattern, "name">[] = [{ pattern: bordered(`${before}(?:${typed.join("|")})`) }];
  if (!house) return { patterns };
  const name = words.slice(0, typeAt);
  const isTelling = name.some((word) => word.length > 2 && !directionOf(word));
  if (isTelling) patterns.push({ pattern: bordered(`${before}${streetWords(name)}`), inOnePiece: true });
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
  return `(?:\\${char}|%(?:25)*${hex}|(?<!\\\\)\\\\+u00${hex}|&(?:amp;)*(?:#x0*${hex}|#0*${code}|${punctuationName});)`;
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
  const written = [...addresses.map((text) => joined(wordsOf(text))), ...digestsOf(addresses)].join("|");
  const hex = addresses.map((text) => Buffer.from(text).toString("hex")).join("|");
  return new RegExp(`(?<= )(?:${written})(?= )|${hex}`, "g");
};

const patternOf = (name: DetailName, value: string, words: string[]) => {
  switch (name) {
    case "full name":
      return new RegExp(`(?<= )(?:${nameShape(value).pattern})(?= )`, "gu");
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

const patternsOf = (name: DetailName, value: string): Omit<Pattern, "name">[] => {
  const words = wordsOf(value);
  if (words.length === 0) throw new Error(`${name} has an empty value`);
  if (name === "street address") return streetShape(value).patterns;
  return [{ pattern: patternOf(name, value, words) }];
};

export const prepare = (details: Details): Known => ({
  patterns: detailNames.flatMap((name) =>
    (details[name] ?? []).flatMap((value) =>
      patternsOf(name, value).map((pattern) => ({ name, ...pattern })),
    ),
  ),
  nameParts: (details["full name"] ?? []).flatMap((value) => nameShape(value).parts ?? []),
  streetParts: (details["street address"] ?? []).flatMap((value) => streetShape(value).parts ?? []),
  phoneParts: (details.phone ?? []).flatMap(phoneSplits),
  birthDates: (details["birth date"] ?? []).map(birthDateFields),
  respellings: [...(details.email ?? []).map(tagged), ...(details["birth date"] ?? []).map(shortDate)],
});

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
]);

const unescapeOnce = (text: string) =>
  text
    .replace(/(?:%[0-9a-f]{2})+/gi, (run) => bytesToText(Buffer.from(run.replaceAll("%", ""), "hex")))
    .replace(/\\(?:u([0-9a-f]{4})|(.))/gis, (_, unit?: string, char = "") =>
      unit ? String.fromCharCode(Number.parseInt(unit, 16)) : /[bfnrt]/.test(char) ? " " : char,
    )
    .replace(accentEntity, "$1")
    .replace(ligatureEntity, (_, letters: string) => (letters.toLowerCase() === "sz" ? "ss" : letters))
    .replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));?/gi, (_, hex?: string, decimal?: string) =>
      character(hex ? Number.parseInt(hex, 16) : Number(decimal)),
    )
    .replace(/&([a-z]{2,31});/gi, (_, name: string) => namedCharacters.get(name.toLowerCase()) ?? " ");

const levels = (text: string) => {
  const found = [text];
  let next = unescapeOnce(text);
  while (next !== found.at(-1) && found.length < deepestEscape) {
    found.push(next);
    next = unescapeOnce(next);
  }
  return { found, deeper: next !== found.at(-1) };
};

const addLeaves = (value: unknown, name: string, fields: Field[]) => {
  if (Array.isArray(value)) for (const item of value) addLeaves(item, name, fields);
  else if (value && typeof value === "object")
    for (const [key, item] of Object.entries(value))
      addLeaves(item, `${name} ${key}`.slice(-longestName), fields);
  else if (typeof value === "string" || typeof value === "number")
    fields.push({ name, value: String(value) });
};

const jsonFields = (text: string, name = ""): Field[] | undefined => {
  if (!/^\s*[[{]/.test(text) || !/[\]}]$/.test(text.trimEnd())) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const fields: Field[] = [];
  addLeaves(value, name, fields);
  return fields;
};

export const multipartParts = (text: string) => {
  const boundary = /^--[^\r\n]+/.exec(text)?.[0];
  if (!boundary) return [];
  return text
    .split(boundary)
    .slice(1)
    .filter((part) => !part.startsWith("--"))
    .map((part) => {
      const gap = /\r?\n\r?\n/.exec(part);
      if (!gap) return { head: "", content: part };
      const content = part.slice(gap.index + gap[0].length).replace(/\r?\n$/, "");
      return { head: part.slice(0, gap.index), content };
    });
};

const fieldsOf = (text: string): Field[] => {
  const json = jsonFields(text);
  if (json) return json;
  const parts = multipartParts(text).map(({ head, content }) => ({
    name: /\bname="?([^";\r\n]*)/i.exec(head)?.[1] ?? "",
    value: content,
  }));
  if (parts.length > 0) return parts;
  return text.split(/[&;?\r\n]/).flatMap((piece) => {
    const at = piece.indexOf("=");
    return at < 0 ? (jsonFields(piece) ?? []) : [{ name: piece.slice(0, at), value: piece.slice(at + 1) }];
  });
};

const segmentsOf = (text: string): Field[] => {
  let name = "";
  let end = -1;
  return Array.from(text.matchAll(/(?<=\/)[^/\s?#&=;,"'<>\\]+/g), ({ 0: value, index }) => {
    const field: Field = { name: index === end + 1 ? name : "", value, inPath: true };
    name = value;
    end = index + value.length;
    return field;
  });
};

const settle = ({ name, value }: Field): Field[] => {
  const text = levels(value).found.at(-1) ?? "";
  return jsonFields(text, name) ?? [{ name, value: text }];
};

const base64Runs = (text: string) =>
  text.replace(/(?<=[A-Za-z0-9+/]{60})\r?\n/g, "").match(/[A-Za-z0-9+/_-]{8,}/g) ?? [];
const decode = (run: string, shift: number) => Buffer.from(run.slice(shift), "base64").toString("utf8");
const shifts = [0, 1, 2, 3];

const fromBase64 = (text: string): Reading[] => {
  const runs = base64Runs(text);
  return shifts.flatMap((shift) => {
    const decoded = runs.map((run) => decode(run, shift)).join("\n");
    return decoded ? [{ text: decoded, noisy: unreadable.test(decoded) }] : [];
  });
};

const holdsBase64 = (text: string) =>
  base64Runs(text).some(
    (run) =>
      run.length >= 14 &&
      shifts.some((shift) => {
        const decoded = decode(run, shift);
        return !unreadable.test(decoded) || /[\t-\r -~]{16}/.test(decoded);
      }),
  );

const read = ({ text: source, noisy }: Reading, search: Search, depth = 0) => {
  if (search.charactersLeft < 0) return;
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
  for (const text of found) {
    if (!add(text)) continue;
    const values = fieldsOf(text).flatMap(settle);
    for (const field of [...values, ...segmentsOf(text)])
      search.fields.set(`${field.inPath ?? ""}\n${field.name}\n${field.value}`, field);
    if (depth < deepestBase64) for (const inner of fromBase64(text)) read(inner, search, depth + 1);
    else if (holdsBase64(text)) search.unread = true;
    const joinedValues = values.map(({ value }) => value).join("\n");
    add(joinedValues);
  }
};

const breaks =
  /[&=":;,<>{}[\]|/\\\t\r\n]|%(?:25)*(?:0[9ad]|2[26cf]|3[a-e]|5[b-d]|7[b-d])|(?<!\\)\\+u00(?:2[26cf]|3[a-e])|&(?:amp;)*quot;/gi;
const breakLetter = " ǂ ";

const matchesIn = ({ text, noisy }: Reading, { patterns, respellings }: Known): Match[] => {
  const respelled = respellings.reduce((now, { pattern, full }) => now.replace(pattern, () => full), text);
  const cased = plain(quietWords(respelled));
  const folded = cased.toLowerCase();
  let pieces: string | undefined;
  return patterns.flatMap(({ name, pattern, inOnePiece }) => {
    const matches = Array.from(folded.matchAll(pattern), ({ 0: found, index }) => {
      const written = cased.slice(index, index + found.length);
      const vague = name === "state" && found.length <= 2 && (noisy || written !== written.toUpperCase());
      return { name, start: index, end: index + found.length, vague };
    });
    if (!inOnePiece || matches.length === 0) return matches;
    pieces ??= fold(respelled.replace(breaks, breakLetter));
    return pieces.search(pattern) < 0 ? [] : matches;
  });
};

const outermost = (matches: Match[], allowed: ReadonlySet<DetailName>): Match[] => {
  const holds = ({ name }: Match) => allowed.has(name) || !needCompany.includes(name);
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

const nameLabel = /name|first|last|given|family/i;

const shortFields = (fields: Iterable<Field>): ShortField[] => {
  const seen = new Map<string, string>();
  return Array.from(fields).flatMap((field) => {
    if (field.value.length >= 200) return [];
    const folded = seen.get(field.value) ?? fold(field.value);
    seen.set(field.value, folded);
    return [{ ...field, folded }];
  });
};

const firstLabel = /first|given|forename|fname|(?:^|[^a-z])fn(?![a-z])/i;
const lastLabel = /last|family|surname|lname|(?:^|[^a-z])ln(?![a-z])/i;

const inTwoFields = (fields: ShortField[], { nameParts }: Known) => {
  const usable = fields.filter(
    ({ name, value, inPath }) => !inPath || value.length > 1 || nameLabel.test(name),
  );
  const areTwo = (some: ShortField[], others: ShortField[]) =>
    some.some((field) => others.some((other) => other !== field));
  return nameParts.some(({ first, longFirst, last }) => {
    const lasts = usable.filter(({ folded }) => last.test(folded));
    if (lasts.length === 0) return false;
    const longFirsts = usable.filter(({ folded }) => longFirst.test(folded));
    return (
      areTwo(
        usable.filter(({ folded }) => first.test(folded)),
        lasts,
      ) ||
      areTwo(
        longFirsts.filter(({ name }) => firstLabel.test(name)),
        lasts,
      ) ||
      areTwo(
        longFirsts,
        lasts.filter(({ name }) => lastLabel.test(name)),
      )
    );
  });
};

const streetLabel = /street|addr|road|thoroughfare|(?:^|[^a-z])(?:str|line[ _-]?1)(?![a-z0-9])/i;
const houseLabel = /house|premise|building|bldg|hnr/i;
const amountLabel =
  /qty|quant|(?<!ac)count(?![ry])|amount|price|cost|total|year|page|size|limit|offset|width|height|stock|id\W*$|(?:^|[^a-z])(?:min|max|[whv]\W*$)/i;
const isAmount = ({ name }: Field) => amountLabel.test(name.split(" ").at(-1) ?? "");

const inNumberAndStreet = (fields: ShortField[], { streetParts }: Known) =>
  streetParts.some(({ number, typed, untyped }) => {
    const numbers = fields.filter((field) => number.test(field.folded) && !isAmount(field));
    if (numbers.length === 0) return false;
    if (fields.some(({ folded }) => typed?.test(folded))) return true;
    const streets = fields.filter(({ folded }) => untyped?.test(folded));
    return (
      streets.some(({ name }) => streetLabel.test(name)) ||
      (streets.length > 0 && numbers.some(({ name }) => streetLabel.test(name) || houseLabel.test(name)))
    );
  });

const phoneLabel = /phone|tel|mobile|cell|fax|area/i;

const inPhoneFields = (fields: ShortField[], { phoneParts }: Known) => {
  const numeric = fields.filter((field) => /^[\d ]+$/.test(field.folded) && !isAmount(field));
  return phoneParts.some((pieces) => {
    const names = pieces.map(
      (piece) => new Set(numeric.filter(({ folded }) => piece.test(folded)).map(({ name }) => name)),
    );
    if (names.some(({ size }) => size === 0)) return false;
    const different = new Set(names.flatMap((some) => [...some]));
    return different.size > 1 || [...different].some((name) => phoneLabel.test(name));
  });
};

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

const inThreeFields = (fields: ShortField[], { birthDates }: Known) =>
  birthDates.some((date) => {
    const found = { month: new Set<string>(), day: new Set<string>(), year: new Set<string>() };
    const seen = new Set<string>();
    for (const { name, folded } of fields) {
      const field = `${name}=${folded}`;
      const fitting = dateOrder.filter((part) => date[part].test(folded));
      if (fitting.length === 0 || seen.has(field)) continue;
      seen.add(field);
      const label = datePartOf(name);
      for (const part of fitting) if (label === part || label === "any") found[part].add(field);
    }
    return [...found.year].some((year) =>
      [...found.month].some((month) => [...found.day].some((day) => new Set([year, month, day]).size === 3)),
    );
  });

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
    texts: new Map(),
    charactersLeft: mostCharacters,
    unread: false,
  };
  for (const text of new Set(sources)) read({ text, noisy: false }, search);
  const found = new Set<DetailName>();
  for (const reading of search.texts.values())
    for (const { name, vague } of outermost(matchesIn(reading, known), allowed)) if (!vague) found.add(name);
  const short = shortFields(search.fields.values());
  if (inTwoFields(short, known)) found.add("full name");
  if (inNumberAndStreet(short, known)) found.add("street address");
  if (inPhoneFields(short, known)) found.add("phone");
  if (inThreeFields(short, known)) found.add("birth date");
  const states = known.patterns.filter(({ name }) => name === "state");
  if (
    short.some(
      ({ name, folded, inPath }) =>
        (!inPath || /state/i.test(name)) &&
        states.some(({ pattern }) => folded.match(pattern)?.[0] === folded.trim()),
    )
  )
    found.add("state");
  const together = company.some((name) => found.has(name));
  const names = detailNames.filter(
    (name) => found.has(name) && !allowed.has(name) && (together || !needCompany.includes(name)),
  );
  if (names.length > 0) return names;
  return search.unread ? "cannot_inspect" : "pass";
};
