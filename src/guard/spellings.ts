import { streetTypes } from "./street-types.ts";

export type Shape = {
  pattern: RegExp;
  inPiece?: RegExp;
  onlyInLowerCase?: true;
  weak?: true;
  untyped?: true;
};
export type StreetParts = { number: RegExp; typed: RegExp | undefined; untyped: RegExp | undefined };
export type Respelling = { pattern: RegExp; full: string };

export const breakLetter = "ǂ";

const escapesOf = (hex: string, decimal: string, names: string) =>
  [
    `%(?:25)*(?:u00)?${hex}`,
    `\\\\(?<!\\\\\\\\)\\\\*(?:(?:u00|x)${hex}|u\\{0*${hex}\\})`,
    `=(?<=[a-z0-9]=)${hex}(?=[a-z])`,
    `&(?:amp;)*(?:#x0*${hex}|#0*${decimal}|${names});`,
  ].join("|");
const punctuationName = "(?:commat|period|comma|lowbar|plus|sol|nbsp)";
export const escapedPunctuation = new RegExp(
  escapesOf(
    "(?:2[0-9a-f]|3[a-f]|40|5[b-f]|60|7[b-e])",
    "(?:3[2-9]|4[0-7]|5[89]|6[0-4]|9[1-6]|12[3-6])",
    punctuationName,
  ),
  "gi",
);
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

export const isAscii = (text: string) => !/[^\0-\x7f]/.test(text);
const inLatin = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/[ßẞæÆœŒøØłŁđĐ]/g, (letter) => plainLetters[letter] ?? letter)
    .replace(/[^\p{L}\p{N}]+/gu, " ");
export const plain = (text: string) => {
  const readable = text.replace(escapedPunctuation, " ");
  return ` ${(isAscii(readable) ? readable.replace(/[^A-Za-z0-9]+/g, " ") : inLatin(readable)).trim()} `;
};

export const fold = (text: string) => plain(text).toLowerCase();
export const wordsOf = (text: string) => fold(text).split(" ").filter(Boolean);
export const joined = (words: string[]) => words.join(" ?");
export const bordered = (pattern: string) => new RegExp(`(?<= )(?:${pattern})(?= )`, "g");
export const whole = (pattern: string) => new RegExp(`^ (?:${pattern}) $`);

export const anyOf = (forms: string[]) => {
  const different = [...new Set(forms.filter(Boolean))];
  return different.length > 1 ? `(?:${different.join("|")})` : (different[0] ?? "");
};

export const phoneDigits = (value: string) => {
  const groups = (value.split(/ext|x|#/i)[0] ?? "").match(/\d+/g) ?? [];
  const digits = groups.join("").replace(/^1(?=\d{10}$)/, "");
  if (digits.length < 7) throw new Error("phone needs at least 7 digits");
  return { digits, groups };
};

export const phonePattern = (value: string) =>
  new RegExp(`(?<!\\d)(?:(?:00)?1 ?)?${joined([...phoneDigits(value).digits])}(?!\\d)`, "g");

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

export const dateParts = (value: string) => {
  const [, year = "", month = "", day = ""] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value.trim()) ?? [];
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(day))
    throw new Error("birth date must be a real date in the form YYYY-MM-DD");
  const name = months[Number(month) - 1] ?? "";
  const word = `(?:${name}|${name.slice(0, 3)}${name === "september" ? "|sept" : ""})`;
  return { year, month, day, word };
};

export const loose = (digits: string) => digits.replace(/^0/, "0?");

export const datePattern = (value: string) => {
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

export const shortDate = (value: string): Respelling => {
  const { year, month, day, word } = dateParts(value);
  const [m, d] = [loose(month), loose(day)];
  const slash = literal("/");
  const orders = [
    `(?:${m}${slash}${d}|${d}${slash}${m})${slash}`,
    `${month}([.-])${day}\\1`,
    `${day}([.-])${month}\\2`,
    `${d}([/.-])${word}\\3`,
  ];
  const before = "(?<![\\p{L}\\p{N}./-])";
  const after = `(?![\\p{L}\\p{N}]|(?:[.-]|${slash})[\\p{L}\\p{N}])`;
  return {
    pattern: new RegExp(`${before}(?:${orders.join("|")})${year.slice(2)}${after}`, "giu"),
    full: value.trim(),
  };
};

export const compass = [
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

export const streetType = (word: string) => streetTypes.find((forms) => forms.includes(word));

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

export const unit =
  "(?:apt|apartment|unit|suite|ste|floor|fl|room|rm|lot|building|bldg|space|spc|trailer|trlr)";
const isUnit = whole(unit);
const poBox = "(?:p ?o|post office) ?box";
export const houseNumber =
  /^\s*(?!\d+(?:st|nd|rd|th)\s)(\d[\p{L}\d]*(?:-[\p{L}\d]+)*)(?:\s+(\d+\/\d+))?\s+(\S.*)$/iu;

const withOptionalDirections = (words: string[]) => {
  const from = words.findIndex((word) => !directionOf(word));
  if (from < 0) return streetWords(words);
  const to = words.findLastIndex((word) => !directionOf(word)) + 1;
  const [before, after] = [words.slice(0, from), words.slice(to)].map(streetWords);
  return `${before ? `(?:${before} ?)?` : ""}${streetWords(words.slice(from, to))}${after ? `(?: ?${after})?` : ""}`;
};

export const streetShape = (
  value: string,
  cities: string[] = [],
): { patterns: Shape[]; parts?: StreetParts } => {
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
  if (isTelling) patterns.push({ pattern: nameOnly, inPiece: nameOnly, untyped: true });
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

export const emailParts = (value: string) => {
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

const letterOrDigit = "[\\p{L}\\p{N}]";
const afterEscape = "(?<=%(?:25){0,3}[0-9a-f]{2}|\\\\(?:[nrt]|u[0-9a-f]{4}))";
export const outsideOfWord = (pattern: string, joiners = "") =>
  `(?:(?<!${letterOrDigit}${joiners})|${afterEscape})(?:${pattern})(?!${letterOrDigit})`;

export const emailInText = (value: string) => {
  const { local, domain } = emailParts(value);
  const tag = `(?:${literal("+")}[^\\s@&=,;]{1,64}?)?`;
  return new RegExp(
    `(?=${literal(local[0] ?? "")})${outsideOfWord(`${literal(local)}${tag}${literal(`@${domain}`)}`, "[._+-]?")}`,
    "giu",
  );
};

export const tagged = (value: string): Respelling => {
  const { local, domain } = emailParts(value);
  return {
    pattern: new RegExp(
      `${literal(`${local}+`)}[^\\s@&=,;]{1,64}?${literal("@")}(?=${literal(domain)})`,
      "gi",
    ),
    full: `${local}@`,
  };
};

export const phoneForms = (value: string) => {
  const { digits, groups } = phoneDigits(value);
  const inside = /^\s*\+/.test(value) && groups.length > 1 ? groups.slice(1).join("") : "";
  const national = digits.length === 10 || inside.length < 6 ? [] : [inside, `0${inside}`];
  return { digits, national };
};

export const phoneInText = (value: string) => {
  const { digits, national } = phoneForms(value);
  const [inside] = national;
  if (!inside) return phonePattern(value);
  const code = joined([...digits.slice(0, -inside.length)]);
  const prefix = `(?:(?:(?:00 ?)?${code} ?)?0 ?|(?:00 ?)?${code} ?)${inside.length < 8 ? "" : "?"}`;
  return new RegExp(`(?<!\\d)${prefix}${joined([...inside])}(?!\\d)`, "g");
};

export const unitInText = (value: string) => {
  const words = wordsOf(value);
  const at = words.findIndex((word, index) => index > 0 && isUnit.test(` ${word} `));
  const saved = at < 0 ? /#\s*([\p{L}\d]+)/u.exec(value)?.[1]?.toLowerCase() : words[at + 1];
  const numbered = `${unit} (?:\\p{L}|\\p{L}*\\d[\\p{L}\\d]*)`;
  return new RegExp(` (?:${numbered}${saved ? `|${saved}` : ""})(?= )`, "uy");
};

export const isStreetType = (word: string) => streetType(word) !== undefined;
