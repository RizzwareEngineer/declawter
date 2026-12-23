import { commonWords } from "../guard/common-words.ts";
import {
  datePattern,
  emailInText,
  escapedPunctuation,
  fold,
  isStreetType,
  outsideOfWord,
  phoneInText,
  shortDate,
  streetShape,
  unitInText,
} from "../guard/spellings.ts";
import { type DetailName, type Details, detailNames, type Plan } from "./types.ts";

export const commands = [
  "goto",
  "snapshot",
  "find",
  "click",
  "fill",
  "select",
  "check",
  "uncheck",
  "press",
  "hover",
  "go-back",
  "reload",
  "dialog-accept",
  "dialog-dismiss",
  "tab-list",
  "tab-select",
] as const;
export type Command = { command: (typeof commands)[number]; target?: string; text?: string };

const longestPage = 24_000;
const takesTarget = new Set(["goto", "click", "fill", "select", "check", "uncheck", "hover", "tab-select"]);
const takesText = new Set(["find", "fill", "select", "press"]);
export type SignIn = { username: string; password: string };

export const approvedDetail = (name: DetailName, plan: Plan, details: Details) => {
  if (!plan.details.includes(name)) throw new Error(`The person did not approve sharing their ${name}`);
  const value = details[name]?.[0];
  if (!value) throw new Error(`The person has not filled in their ${name}`);
  return value;
};

const splitName = (fullName: string) => {
  const [first = "", ...rest] = fullName.trim().split(/\s+/);
  const last = rest.at(-1) ?? "";
  const isClear = rest.length === 1 || (rest.length === 2 && /^\p{L}\.?$/u.test(rest[0] ?? ""));
  if (!isClear || fullName.includes(",") || /^(?:jr|sr|ii|iii|iv)\.?$/i.test(last)) return undefined;
  return { "first name": first, "last name": last };
};

const approvedPart = (name: "first name" | "last name", plan: Plan, details: Details) => {
  const parts = splitName(approvedDetail("full name", plan, details));
  if (parts) return parts[name];
  throw new Error(
    'DeClawter can\'t tell the first name from the last name. If the form needs them apart, report "needs-person"',
  );
};

const braces = /\{\{([^{}]*)\}\}/g;
const nameOf = (inner: string) => inner.trim().toLowerCase();

export const isOnly = (name: string, text = "") => {
  const [, inner] = /^\{\{([^{}]*)\}\}$/.exec(text) ?? [];
  return inner !== undefined && nameOf(inner) === name;
};

export const fillIn = (text: string, plan: Plan, details: Details, signIn?: SignIn) =>
  text.replace(braces, (_all, inner: string) => {
    const name = nameOf(inner);
    if (name === "username" || name === "password") {
      if (!signIn) throw new Error("This job has no approved login");
      return signIn[name];
    }
    if (name === "first name" || name === "last name") return approvedPart(name, plan, details);
    const detail = detailNames.find((known) => known === name);
    if (!detail) throw new Error(`There is no personal detail called ${name}`);
    return approvedDetail(detail, plan, details);
  });

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const partsToCover = (fullName: string) => {
  const parts = splitName(fullName);
  return fullName
    .split(/[\s,]+/)
    .filter((word) => (word.match(/\p{L}/gu) ?? []).length >= 3)
    .map((value) => {
      if (value === parts?.["first name"]) return { name: "first name", value };
      return { name: value === parts?.["last name"] ? "last name" : "part of the full name", value };
    });
};

const shortState = ({ name, value }: { name: string; value: string }) =>
  name === "state" && value.length === 2;

type Span = { name: string; start: number; end: number };
type Place = { from: number; start: number; end: number; exact: boolean };
type Folded = { page: string; text: string; places: Place[] };
type Spot = Span & { gaps: string[]; from: number; to: number };
type Spelling = {
  name: DetailName;
  pattern: RegExp;
  finish: (spot: Spot, folded: Folded) => Span | undefined;
};

const separator = `${escapedPunctuation.source}|\\\\[nrt]`;
const escapes = new RegExp(separator, "giu");
const escapeOrWord = new RegExp(`${separator}|([\\p{L}\\p{M}\\p{N}\\p{Cf}]+)`, "giu");

const foldWithPlaces = (page: string): Folded => {
  const places: Place[] = [];
  let text = " ";
  for (const { 1: word, index } of page.matchAll(escapeOrWord)) {
    if (word === undefined) continue;
    const folded = fold(word).trim();
    if (folded === "") continue;
    places.push({
      from: text.length,
      start: index,
      end: index + word.length,
      exact: folded.length === word.length,
    });
    text += `${folded} `;
  }
  return { page, text, places };
};

const placeAt = (places: Place[], at: number) => {
  let [low, high] = [0, places.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((places[middle]?.from ?? 0) <= at) low = middle;
    else high = middle - 1;
  }
  return low;
};

const spotOf = (name: string, from: number, to: number, { page, places }: Folded): Spot | undefined => {
  const [firstAt, lastAt] = [placeAt(places, from), placeAt(places, to - 1)];
  const [first, last] = [places[firstAt], places[lastAt]];
  if (!first || !last) return undefined;
  const start = first.exact ? first.start + from - first.from : first.start;
  const end = last.exact ? last.start + to - last.from : last.end;
  const inside = places.slice(firstAt, lastAt + 1);
  const gaps = inside.slice(1).map((place, at) => page.slice(inside[at]?.end, place.start));
  return { name, start, end, gaps, from, to };
};

const finishPhone = (spot: Spot, { page }: Folded): Span | undefined => {
  if (spot.gaps.map((gap) => gap.replace(escapes, "")).some((gap) => gap.length > 4 || /[,;:$=<>]/.test(gap)))
    return undefined;
  const opened = /^(?:(?!\(|%(?:25)*28).)*?(?:\)|%(?:25)*29)/is.test(page.slice(spot.start, spot.end));
  const sign = opened ? /(?:\+|%(?:25){0,3}2b)?(?:\(|%(?:25){0,3}28)$/i : /(?:\+|%(?:25){0,3}2b)$/i;
  const before = sign.exec(page.slice(Math.max(0, spot.start - 24), spot.start))?.[0].length ?? 0;
  return { ...spot, start: spot.start - before };
};

const finishDate = (spot: Spot, { page }: Folded): Span | undefined => {
  if (/\p{L}/u.test(page.slice(spot.start, spot.end).replace(escapes, ""))) return spot;
  const [gap = "", other = ""] = spot.gaps;
  if (gap !== other || !/^(?:[\s./_+\p{Pd}]{0,3}|[%\\&=].*)$/isu.test(gap)) return undefined;
  if (gap.trim() === "") return spot;
  const [before, after] = [page.slice(Math.max(0, spot.start - 24), spot.start), page.slice(spot.end)];
  const goesOn =
    (before.endsWith(gap) && /\d$/.test(before.slice(0, -gap.length))) ||
    (after.startsWith(gap) && /\d/.test(after[gap.length] ?? ""));
  return goesOn ? undefined : spot;
};

const finishStreet =
  (unit: RegExp, untyped: boolean) =>
  (spot: Spot, folded: Folded): Span | undefined => {
    const { page, text } = folded;
    const written = page.slice(spot.start, spot.end);
    if (/^\d/.test(written) && /[,;:!?]|\.\s/.test(spot.gaps[0]?.replace(escapes, "") ?? ""))
      return undefined;
    if (untyped) {
      const words = text.slice(spot.from, spot.to).split(" ").slice(1);
      const next = text.slice(spot.to + 1, spot.to + 40).split(" ", 1)[0] ?? "";
      if (/(?<![\p{L}\p{N}])\p{Ll}/u.test(written.replace(escapes, " ")) || isStreetType(next))
        return undefined;
      const isOrdinary = words.every((word) => commonWords.has(word));
      if (isOrdinary && /^[ \t+]+[\p{L}\p{N}]/u.test(page.slice(spot.end, spot.end + 24))) return undefined;
    }
    unit.lastIndex = spot.to;
    const more = unit.exec(text)?.[0].length ?? 0;
    return more === 0 ? spot : spotOf(spot.name, spot.from, spot.to + more, folded);
  };

const spellingsOf = (details: Details): Spelling[] => [
  ...(details.phone ?? []).map(
    (value): Spelling => ({ name: "phone", pattern: phoneInText(value), finish: finishPhone }),
  ),
  ...(details["birth date"] ?? []).map(
    (value): Spelling => ({ name: "birth date", pattern: datePattern(value), finish: finishDate }),
  ),
  ...(details["street address"] ?? []).flatMap((value) => {
    const unit = unitInText(value);
    return streetShape(value)
      .patterns.filter(({ inPiece, untyped }) => !inPiece || untyped)
      .map(
        ({ pattern, untyped = false }): Spelling => ({
          name: "street address",
          pattern,
          finish: finishStreet(unit, untyped),
        }),
      );
  }),
];

const literalsOf = (details: Details, username?: string) => {
  const known = [
    ...detailNames.flatMap((name) => (details[name] ?? []).map((value) => ({ name, value }))),
    ...(details["full name"] ?? []).flatMap(partsToCover),
    ...(username ? [{ name: "username", value: username }] : []),
  ].sort((a, b) => b.value.length - a.value.length);
  const values = known
    .filter(({ name }) => name !== "email")
    .map((each) => ({
      name: each.name,
      form: shortState(each) ? `(?-i:${escaped(each.value.toUpperCase())})` : escaped(each.value),
    }));
  const pattern = new RegExp(outsideOfWord(values.map(({ form }) => `(${form})`).join("|") || "(?!)"), "giu");
  return { names: values.map(({ name }) => name), pattern };
};

const union = (spans: Span[]) => {
  const joined: (Span & { longest: number })[] = [];
  for (const span of spans.toSorted((a, b) => a.start - b.start || b.end - a.end)) {
    const last = joined.at(-1);
    const length = span.end - span.start;
    if (!last || span.start >= last.end) joined.push({ ...span, longest: length });
    else {
      if (length > last.longest) Object.assign(last, { name: span.name, longest: length });
      last.end = Math.max(last.end, span.end);
    }
  }
  return joined;
};

const coverWith = (details: Details, username?: string) => {
  const literals = literalsOf(details, username);
  const direct = [
    ...(details.email ?? []).map((value) => ({ name: "email", pattern: emailInText(value) })),
    ...(details["birth date"] ?? []).map((value) => ({
      name: "birth date",
      pattern: shortDate(value).pattern,
    })),
  ];
  const spellings = spellingsOf(details);
  return (page: string) => {
    const spans: Span[] = direct.flatMap(({ name, pattern }) =>
      Array.from(page.matchAll(pattern), ({ 0: { length }, index }) => ({
        name,
        start: index,
        end: index + length,
      })),
    );
    for (const { index, 0: found, ...groups } of page.matchAll(literals.pattern)) {
      const at = literals.names.findIndex((_, each) => groups[each + 1] !== undefined);
      spans.push({ name: literals.names[at] ?? "", start: index, end: index + found.length });
    }
    if (spellings.length > 0) {
      const folded = foldWithPlaces(page);
      for (const { name, pattern, finish } of spellings)
        for (const { index, 0: found } of folded.text.matchAll(pattern)) {
          const spot = spotOf(name, index, index + found.length, folded);
          const span = spot && finish(spot, folded);
          if (span) spans.push(span);
        }
    }
    let covered = "";
    let from = 0;
    for (const { name, start, end } of union(spans)) {
      covered += `${page.slice(from, start)}{{${name}}}`;
      from = end;
    }
    return covered + page.slice(from);
  };
};

export const cover = (page: string, details: Details, username?: string) =>
  coverWith(details, username)(page);

export const coverAll = (value: unknown, details: Details, username?: string): unknown => {
  const coverText = coverWith(details, username);
  const coverEach = (each: unknown): unknown => {
    if (typeof each === "string") return coverText(each);
    if (Array.isArray(each)) return each.map(coverEach);
    if (each === null || typeof each !== "object") return each;
    return Object.fromEntries(Object.entries(each).map(([name, item]) => [name, coverEach(item)]));
  };
  return coverEach(value);
};

const plain = (value: string | undefined, what: string) => {
  if (!value) throw new Error(`This command needs a ${what}`);
  if (value.startsWith("-")) throw new Error(`A ${what} can't start with a dash`);
  return value;
};

const refuseLoosePassword = ({ command, target = "", text = "" }: Command) => {
  if (/openshell(?::|%3a)resolve/i.test(`${target} ${text}`)) {
    throw new Error("Only {{password}} stands for a password. Never copy what a page shows in its place");
  }
  const asksForIt = [...text.matchAll(braces)].some(([, inner = ""]) => nameOf(inner) === "password");
  if (asksForIt && !(command === "fill" && isOnly("password", text))) {
    throw new Error("{{password}} works only with fill, alone, in a password field");
  }
};

export const argumentsFor = (request: Command, plan: Plan, details: Details, signIn?: SignIn) => {
  const { command, target, text } = request;
  if (!commands.includes(command)) throw new Error(`There is no command ${command}`);
  refuseLoosePassword(request);
  const values: string[] = [];
  if (takesTarget.has(command)) values.push(plain(target, "target"));
  if (takesText.has(command)) values.push(fillIn(plain(text, "text"), plan, details, signIn));
  if (command === "goto" && !/^https?:\/\//.test(values[0] ?? "")) {
    throw new Error("Only web addresses can be opened");
  }
  return [command, ...values];
};

const inBrowser = 'cd /sandbox && exec playwright-cli "$@"';
export const browserCommand = (args: string[]) => ["bash", "-c", inBrowser, "browser", ...args];

export const readPage = `() => JSON.stringify({
  text: document.body.innerText,
  links: [...document.links].map((link) => ({ text: link.innerText.trim().slice(0, 200), url: link.href })),
})`;

export const readyForPassword = (target: string) => [
  "--raw",
  "eval",
  "(field) => field.matches('input[type=password]') && (field.removeAttribute('maxlength'), field.type)",
  target,
];

export const coverLinks = (page: string, start: string, password = "") => {
  const links = [...new Set([start, new URL(start).href])].map(escaped).join("|");
  const covered = page.replace(new RegExp(`(?:${links})(?![^\\s"'<>)\\]])`, "g"), "{{start}}");
  return password ? covered.replaceAll(password, "{{password}}") : covered;
};

export const shorten = (page: string) =>
  page.length <= longestPage
    ? page
    : `${page.slice(0, longestPage)}\n[The page goes on. Use find to search the rest]`;
