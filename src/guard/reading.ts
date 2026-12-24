import { constants, gunzipSync, inflateSync } from "node:zlib";
import { type Field, fieldsOf, segmentsOf } from "./fields.ts";
import { type Known, unhash } from "./known.ts";
import { breakLetter, escapedPunctuation, fold, isAscii } from "./spellings.ts";

export type PlacedField = Field & { folded: string; at: number };
export type Reading = { text: string; noisy: boolean };
export type Search = {
  fields: Map<string, PlacedField[]>;
  folds: Map<string, string | undefined>;
  fieldsRead: number;
  sources: Map<string, number>;
  texts: Map<string, Reading & { depth: number }>;
  unpacked: Map<string, Reading | undefined>;
  charactersLeft: number;
  birthTime: boolean;
  unread: boolean;
};
const deepestEscape = 6;
const deepestBase64 = 2;
export const mostCharacters = 2_400_000;
const longestValue = 200;
const mostUnpacked = 600_000;
const longestChance = 16_384;
const costOfUnpacking = 1000;
export const nearby = 40;
const costOfField = 8;
const unreadableCharacter = String.raw`(?![\t-\r])[\ufffd\p{Cc}]`;
const unreadable = new RegExp(unreadableCharacter, "u");
const noise = new RegExp(
  `${unreadableCharacter}(?:(?:(?!${unreadableCharacter}).){0,2}${unreadableCharacter})*`,
  "gsu",
);
export const escapedBreak =
  /%(?:25)*(?:0[9ad]|2[26cf]|3[a-e]|5[b-d]|7[b-d])|(?<!\\)\\+u00(?:2[26cf]|3[a-e])|&(?:amp;)*quot;/gi;
const breakCharacter = (escaped: string) =>
  escaped.endsWith(";") ? '"' : String.fromCharCode(Number.parseInt(escaped.slice(-2), 16));
const accentEntity = /&([a-z])(?:acute|grave|circ|uml|tilde|cedil|ring|caron|slash|strok);/gi;
const ligatureEntity = /&(sz|ae|oe)lig;/gi;

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
export const bytesToText = (bytes: Uint8Array) => {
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

const unpackUpTo = (run: string, maxOutputLength: number) => {
  const options = { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength };
  const bytes = Buffer.from(run, "base64");
  try {
    return { text: bytesToText((run.startsWith("H4sI") ? gunzipSync : inflateSync)(bytes, options)) };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? "too long" : "broken";
  }
};

const unpack = (run: string, search: Search): Reading | undefined => {
  if (search.unpacked.has(run)) return search.unpacked.get(run);
  search.charactersLeft -= costOfUnpacking;
  const most = Math.min(mostUnpacked, search.charactersLeft);
  const result = most > 0 ? unpackUpTo(run, most) : "too long";
  const isChance = () =>
    !run.startsWith("H4sI") && unpackUpTo(run, Math.min(longestChance, most)) === "broken";
  let reading: Reading | undefined;
  if (typeof result === "object") reading = { ...result, noisy: unreadable.test(result.text) };
  else if (result === "broken" && isChance()) reading = { text: "", noisy: false };
  search.charactersLeft -= reading ? reading.text.length : Math.max(most, 0);
  search.unpacked.set(run, reading);
  return reading;
};

export const birthLabel = /birth|born|dob|bday/;
export const namesBirth = ({ name }: Field) => birthLabel.test(name.toLowerCase());

const place = (fields: Field[], search: Search, { parts, birthTimes }: Known) => {
  search.fieldsRead += nearby;
  for (const field of fields) {
    search.fieldsRead += 1;
    if (field.value.length >= longestValue) continue;
    if (birthTimes?.inside.test(field.value) && (birthTimes.alone.test(field.value) || namesBirth(field)))
      search.birthTime = true;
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
export const isAmount = ({ name }: Field) => amountLabel.test(name.slice(name.lastIndexOf(" ") + 1));

export const read = ({ text: source, noisy }: Reading, search: Search, known: Known, depth = 0) => {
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
        const inner = unpack(run, search);
        if (!inner) search.unread = true;
        else if (inner.text) read(inner, search, known, depth + 1);
      }
    } else if (holdsBase64(text) || text.search(packed) >= 0) search.unread = true;
    add(
      values
        .map((field) => (/^\s*\d+\s*$/.test(field.value) && isAmount(field) ? breakLetter : field.value))
        .join("\n"),
    );
  }
};
