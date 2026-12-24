import { type DetailName, detailNames } from "../core/types.ts";
import type { Field } from "./fields.ts";
import type { Known } from "./known.ts";
import type { DatePart } from "./patterns.ts";
import {
  birthLabel,
  bytesToText,
  escapedBreak,
  isAmount,
  mostCharacters,
  namesBirth,
  nearby,
  type PlacedField,
  type Reading,
  read,
  type Search,
} from "./reading.ts";
import { breakLetter, fold, plain } from "./spellings.ts";

export { type Known, prepare } from "./known.ts";

export type Header = { name: string; value: string | Uint8Array };
export type OutgoingRequest = {
  method: string;
  host: string;
  path: string;
  query: string;
  headers: Header[];
  body?: string;
};
type Match = { name: DetailName; start: number; end: number; weak: boolean };
const needCompany: DetailName[] = ["city", "state", "zip code"];
const company: DetailName[] = ["street address", "full name"];
const companyOfTwo: DetailName[] = ["email", "phone", "birth date"];
const nearbyInDate = 8;
const breaks = new RegExp(
  String.raw`[&=":;,<>{}[\]|/\\\t\r\n]|(?<=\d)\.(?=[\s+]|$)|${escapedBreak.source}`,
  "gi",
);
const codeThatIsAWord = /(?<![\p{L}\p{N}])(?:CO|DE|HI|ID|IN|LA|MA|MD|ME|MS|OH|OK|OR|PA|PR)(?![\p{L}\p{N}])/gu;
const quietWords = (text: string) =>
  text.replace(codeThatIsAWord, (code, at: number) => {
    const before = text.slice(Math.max(0, at - 8), at);
    const after = text.slice(at + 2, at + 10);
    const standsAlone =
      /(?:^|[^\p{L}\p{N} +/_-])[ +]*$/u.test(before) && /^[ +]*(?:$|[^\p{L}\p{N} +:/_-])/u.test(after);
    return standsAlone || /^[ +]\d{5}(?!\d)/.test(after) ? code : code.toLowerCase();
  });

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
      namesBirth,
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
    unpacked: new Map(),
    charactersLeft: mostCharacters,
    birthTime: false,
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
  if (search.birthTime) found.add("birth date");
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
