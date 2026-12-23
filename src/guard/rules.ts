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
};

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

const datePattern = (value: string) => {
  const [, year = "", month = "", day = ""] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value.trim()) ?? [];
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(day))
    throw new Error("birth date must be a real date in the form YYYY-MM-DD");
  const name = months[Number(month) - 1] ?? "";
  const word = `(?:${name}|${name.slice(0, 3)}${name === "september" ? "|sept" : ""})`;
  const loose = (digits: string) => digits.replace(/^0/, "0?");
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

const streetPattern = (value: string) => {
  const words = wordsOf(value);
  const at = words.findIndex((word, index) => index > 1 && streetTypes.some((forms) => forms.includes(word)));
  if (at < 0) return bordered(joined(words));
  const forms = streetTypes.find((type) => type.includes(words[at] ?? "")) ?? [];
  const rest = words.slice(at + 1);
  const unit = rest.length > 0 ? `(?: ${joined(rest)})?` : "";
  return bordered(`${joined(words.slice(0, at))} ?(?:${forms.join("|")})${unit}`);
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
      if (!/^[^\s@]+@[^\s@]+$/.test(value.trim())) throw new Error("email needs one @ between two parts");
      return bordered(joined(words));
    default:
      return bordered(joined(words));
  }
};

export const prepare = (details: Details): Known => ({
  patterns: detailNames.flatMap((name) =>
    (details[name] ?? []).map((value) => ({ name, pattern: patternOf(name, value) })),
  ),
  nameParts: (details["full name"] ?? []).flatMap((value) => nameShape(value).parts ?? []),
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
    .replace(/&([a-z]{2,31});/gi, (_, name: string) =>
      name.toLowerCase() === "amp" ? "&" : name.toLowerCase() === "apos" ? "'" : " ",
    );

const levels = (text: string) => {
  const found = [text];
  while (found.length < deepestEscape) {
    const next = unescapeOnce(found.at(-1) ?? "");
    if (next === found.at(-1)) break;
    found.push(next);
  }
  return found;
};

const leaves = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(leaves);
  if (value && typeof value === "object") return Object.values(value).flatMap(leaves);
  return typeof value === "string" || typeof value === "number" ? [String(value)] : [];
};

const jsonFields = (text: string): string[] | undefined => {
  if (!/^\s*[[{]/.test(text)) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  return leaves(value);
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

const fieldsOf = (text: string): string[] => {
  const json = jsonFields(text);
  if (json) return json;
  const parts = multipartParts(text).map(({ content }) => content);
  if (parts.length > 0) return parts;
  return text.split(/[&;?\r\n]/).flatMap((piece) => {
    const at = piece.indexOf("=");
    return at < 0 ? (jsonFields(piece) ?? []) : [piece.slice(at + 1)];
  });
};

const settle = (field: string): string[] => {
  const text = levels(field).at(-1) ?? "";
  return jsonFields(text) ?? [text];
};

const fromBase64 = (text: string): Reading[] => {
  const runs = text.replace(/(?<=[A-Za-z0-9+/]{60})\r?\n/g, "").match(/[A-Za-z0-9+/_-]{8,}/g) ?? [];
  return [0, 1, 2, 3].flatMap((shift) => {
    const decoded = runs.map((run) => Buffer.from(run.slice(shift), "base64").toString("utf8")).join("\n");
    return decoded ? [{ text: decoded, noisy: unreadable.test(decoded) }] : [];
  });
};

const readings = (source: Reading, fields: string[], depth = 0): Reading[] =>
  levels(source.text).flatMap((text) => {
    const values = fieldsOf(text).flatMap(settle);
    for (const value of values) fields.push(value);
    return [
      { text, noisy: source.noisy },
      { text: values.join(" "), noisy: source.noisy },
      ...(depth < deepestBase64
        ? fromBase64(text).flatMap((inner) => readings(inner, fields, depth + 1))
        : []),
    ];
  });

const matchesIn = ({ text, noisy }: Reading, { patterns }: Known): Match[] => {
  const cased = plain(text);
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

const inTwoFields = (fields: string[], { nameParts }: Known) => {
  if (nameParts.length === 0) return false;
  const folded = fields.filter((field) => field.length < 200).map(fold);
  return nameParts.some(({ first, last }) => {
    const firsts = folded.flatMap((field, index) => (first.test(field) ? [index] : []));
    const lasts = folded.flatMap((field, index) => (last.test(field) ? [index] : []));
    return firsts.some((index) => lasts.some((other) => other !== index));
  });
};

export const judge = (
  known: Known,
  allow: readonly DetailName[],
  request: OutgoingRequest,
): "pass" | DetailName[] => {
  const allowed = new Set(allow);
  const fields: string[] = [];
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
  if (inTwoFields(fields, known)) found.add("full name");
  const states = known.patterns.filter(({ name }) => name === "state");
  if (
    fields.some((field) =>
      states.some(({ pattern }) => fold(field).match(pattern)?.[0] === fold(field).trim()),
    )
  )
    found.add("state");
  const together = company.some((name) => found.has(name));
  const names = detailNames.filter(
    (name) => found.has(name) && !allowed.has(name) && (together || !needCompany.includes(name)),
  );
  return names.length > 0 ? names : "pass";
};
