import { createHash } from "node:crypto";
import { type DetailName, type Details, detailNames } from "../core/types.ts";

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
  patterns: { name: DetailName; pattern: RegExp }[];
  nameParts: { first: RegExp; last: RegExp }[];
  birthDates: BirthDate[];
  respellings: Respelling[];
};

type BirthDate = Record<DatePart, RegExp>;
type DatePart = "month" | "day" | "year";
type Respelling = { pattern: RegExp; full: string };
type Field = { name: string; value: string; inPath?: true };
type ShortField = Field & { folded: string };
type Reading = { text: string; noisy: boolean };
type Match = { name: DetailName; start: number; end: number; vague: boolean };

const needCompany: DetailName[] = ["city", "state", "zip code"];
const company: DetailName[] = ["street address", "full name"];
const deepestEscape = 6;
const deepestBase64 = 2;
const unreadable = /\ufffd|(?![\t-\r])\p{Cc}/u;

const punctuation = "(?:2[0-9a-f]|3[a-f]|40|5[b-f]|60|7[b-e])";
const punctuationName = "(?:commat|period|comma|lowbar|plus|sol|nbsp)";
const punctuationCode = "(?:3[2-9]|4[0-7]|5[89]|6[0-4]|9[1-6]|12[3-6])";
const escapedPunctuation = new RegExp(
  `%(?:25)*${punctuation}|\\\\+u00${punctuation}|&(?:amp;)*(?:#x0*${punctuation}|#0*${punctuationCode}|${punctuationName});`,
  "gi",
);
const accentEntity = /&([a-z])(?:acute|grave|circ|uml|tilde|cedil|ring|caron|slash);/gi;
const ligatureEntity = /&(sz|ae|oe)lig;/gi;

const plain = (text: string) =>
  ` ${text
    .replace(escapedPunctuation, " ")
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/[ßẞ]/g, "ss")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

const fold = (text: string) => plain(text).toLowerCase();
const wordsOf = (text: string) => fold(text).split(" ").filter(Boolean);
const joined = (words: string[]) => words.join(" ?");
const bordered = (pattern: string) => new RegExp(`(?<= )(?:${pattern})(?= )`, "g");
const whole = (pattern: string) => new RegExp(`^ (?:${pattern}) $`);

const nameWords = (value: string) => {
  const [last = "", first] = value.split(",");
  const words = (first === undefined ? value : `${first} ${last}`)
    .split(/\s+/)
    .map((word) => joined(wordsOf(word)))
    .filter(Boolean);
  return words.length > 2 && /^(?:jr|sr|ii|iii|iv)$/.test(words.at(-1) ?? "") ? words.slice(0, -1) : words;
};

const nameShape = (value: string) => {
  const words = nameWords(value);
  const [first = ""] = words;
  if (words.length < 2) return { pattern: first };
  const last = words.at(-1) ?? "";
  const middle = words.slice(1, -1).map((word) => `(?:${word} ?)?`);
  const between = `(?:\\p{L} )?${middle.join("")}`;
  return {
    pattern: `${first} ?${between}${last}|${last} ?${first}`,
    parts: {
      first: new RegExp(`^ ${first}(?: \\p{L})? ?${middle.join("")} ?$`, "u"),
      last: whole(`${middle.join("")}${last}`),
    },
  };
};

const phonePattern = (value: string) => {
  const digits = (value.split(/ext|x|#/i)[0] ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (digits.length < 7) throw new Error("phone needs at least 7 digits");
  return new RegExp(`(?<!\\d)(?:(?:00)?1 ?)?${joined([...digits])}(?!\\d)`, "g");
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

const streetTypes = [
  ["avenue", "ave", "av"],
  ["boulevard", "blvd"],
  ["circle", "cir"],
  ["court", "ct"],
  ["drive", "dr"],
  ["highway", "hwy"],
  ["lane", "ln"],
  ["parkway", "pkwy"],
  ["place", "pl"],
  ["road", "rd"],
  ["square", "sq"],
  ["street", "st"],
  ["terrace", "ter"],
  ["trail", "trl"],
  ["way"],
];

const streetType = (word: string) => streetTypes.find((forms) => forms.includes(word));

const streetPattern = (value: string) => {
  const words = wordsOf(value);
  const hasNumber = /^\d/.test(words[0] ?? "");
  if (!hasNumber && words.every((word) => directionOf(word) || streetType(word)))
    return bordered(joined(words));
  const spelled = (part: string[]) => joined(part.map((word) => directionOf(word) || word));
  const at = words.findIndex((word, index) => index > (hasNumber ? 1 : 0) && streetType(word));
  if (at < 0) return bordered(spelled(words));
  const forms = streetType(words[at] ?? "") ?? [];
  const rest = words.slice(at + 1);
  const unit = rest.length > 0 ? `(?: ${spelled(rest)})?` : "";
  return bordered(`${spelled(words.slice(0, at))} ?(?:${forms.join("|")})${unit}`);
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
  return `(?:\\${char}|%(?:25)*${hex}|\\\\+u00${hex}|&(?:amp;)*(?:#x0*${hex}|#0*${code}|${punctuationName});)`;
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
  const digests = addresses.flatMap((text) =>
    ["md5", "sha1", "sha256"].flatMap((kind) => {
      const digest = createHash(kind).update(text).digest();
      return [digest.toString("hex"), joined(wordsOf(digest.toString("base64")))];
    }),
  );
  const written = [...addresses.map((text) => joined(wordsOf(text))), ...digests].join("|");
  const hex = addresses.map((text) => Buffer.from(text).toString("hex")).join("|");
  return new RegExp(`(?<= )(?:${written})(?= )|${hex}`, "g");
};

const patternOf = (name: DetailName, value: string) => {
  const words = wordsOf(value);
  if (words.length === 0) throw new Error(`${name} has an empty value`);
  switch (name) {
    case "full name":
      return new RegExp(`(?<= )(?:${nameShape(value).pattern})(?= )`, "gu");
    case "phone":
      return phonePattern(value);
    case "birth date":
      return datePattern(value);
    case "street address":
      return streetPattern(value);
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

export const prepare = (details: Details): Known => ({
  patterns: detailNames.flatMap((name) =>
    (details[name] ?? []).map((value) => ({ name, pattern: patternOf(name, value) })),
  ),
  nameParts: (details["full name"] ?? []).flatMap((value) => nameShape(value).parts ?? []),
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
  while (found.length < deepestEscape) {
    const next = unescapeOnce(found.at(-1) ?? "");
    if (next === found.at(-1)) break;
    found.push(next);
  }
  return found;
};

const leaves = (value: unknown, name: string): Field[] => {
  if (Array.isArray(value)) return value.flatMap((item) => leaves(item, name));
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([key, item]) => leaves(item, `${name} ${key}`));
  return typeof value === "string" || typeof value === "number" ? [{ name, value: String(value) }] : [];
};

const jsonFields = (text: string, name = ""): Field[] | undefined => {
  if (!/^\s*[[{]/.test(text) || !/[\]}]$/.test(text.trimEnd())) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  return leaves(value, name);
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
  const text = levels(value).at(-1) ?? "";
  return jsonFields(text, name) ?? [{ name, value: text }];
};

const fromBase64 = (text: string): Reading[] => {
  const runs = text.replace(/(?<=[A-Za-z0-9+/]{60})\r?\n/g, "").match(/[A-Za-z0-9+/_-]{8,}/g) ?? [];
  return [0, 1, 2, 3].flatMap((shift) => {
    const decoded = runs.map((run) => Buffer.from(run.slice(shift), "base64").toString("utf8")).join("\n");
    return decoded ? [{ text: decoded, noisy: unreadable.test(decoded) }] : [];
  });
};

const readings = (source: Reading, fields: Field[], depth = 0): Reading[] =>
  levels(source.text).flatMap((text) => {
    const values = fieldsOf(text).flatMap(settle);
    for (const field of values) fields.push(field);
    for (const field of segmentsOf(text)) fields.push(field);
    return [
      { text, noisy: source.noisy },
      { text: values.map(({ value }) => value).join(" "), noisy: source.noisy },
      ...(depth < deepestBase64
        ? fromBase64(text).flatMap((inner) => readings(inner, fields, depth + 1))
        : []),
    ];
  });

const matchesIn = ({ text, noisy }: Reading, { patterns, respellings }: Known): Match[] => {
  const respelled = respellings.reduce((now, { pattern, full }) => now.replace(pattern, () => full), text);
  const cased = plain(quietWords(respelled));
  const folded = cased.toLowerCase();
  return patterns.flatMap(({ name, pattern }) =>
    Array.from(folded.matchAll(pattern), ({ 0: found, index }) => {
      const written = cased.slice(index, index + found.length);
      const vague = name === "state" && found.length <= 2 && (noisy || written !== written.toUpperCase());
      return { name, start: index, end: index + found.length, vague };
    }),
  );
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

const shortFields = (fields: Field[]): ShortField[] => {
  const seen = new Map<string, string>();
  return fields.flatMap((field) => {
    if (field.value.length >= 200) return [];
    const folded = seen.get(field.value) ?? fold(field.value);
    seen.set(field.value, folded);
    return [{ ...field, folded }];
  });
};

const inTwoFields = (fields: ShortField[], { nameParts }: Known) => {
  const folded = fields
    .filter(({ name, value, inPath }) => !inPath || value.length > 1 || nameLabel.test(name))
    .map((field) => field.folded);
  return nameParts.some(({ first, last }) => {
    const firsts = folded.flatMap((field, index) => (first.test(field) ? [index] : []));
    const lasts = folded.flatMap((field, index) => (last.test(field) ? [index] : []));
    return firsts.some((index) => lasts.some((other) => other !== index));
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
): "pass" | DetailName[] => {
  const allowed = new Set(allow);
  const fields: Field[] = [];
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
  const texts = new Map<string, Reading>();
  for (const text of new Set(sources))
    for (const reading of readings({ text, noisy: false }, fields)) texts.set(reading.text, reading);
  const found = new Set<DetailName>();
  for (const reading of texts.values())
    for (const { name, vague } of outermost(matchesIn(reading, known), allowed)) if (!vague) found.add(name);
  const short = shortFields(fields);
  if (inTwoFields(short, known)) found.add("full name");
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
  return names.length > 0 ? names : "pass";
};
