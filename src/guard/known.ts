import { createHash } from "node:crypto";
import { type DetailName, type Details, detailNames } from "../core/types.ts";
import {
  type BirthDate,
  type BirthTimes,
  birthDateFields,
  birthTimesOf,
  type NameParts,
  nameShape,
  nameWords,
  type Pattern,
  patternsOf,
  phoneSplits,
  spellings,
  stateNames,
} from "./patterns.ts";
import {
  compass,
  dateParts,
  emailParts,
  houseNumber,
  phoneForms,
  type Respelling,
  type StreetParts,
  shortDate,
  streetShape,
  streetType,
  tagged,
  wordsOf,
} from "./spellings.ts";

export type Known = {
  patterns: Pattern[];
  nameParts: NameParts[];
  streetParts: StreetParts[];
  phoneParts: RegExp[][];
  birthDates: BirthDate[];
  birthTimes: BirthTimes | undefined;
  parts: RegExp;
  respellings: Respelling[];
  hashes: Hashes;
};

type Hashes = Map<string, { digest: string; meaning: string }[]>;
const digestKinds = ["md5", "sha1", "sha224", "sha256", "sha384", "sha512"];
const shortestDigest = 22;
const digestStart = 8;
const normalDigest = (text: string) => text.toLowerCase().replaceAll("-", "+").replaceAll("_", "/");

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

export const unhash = (text: string, hashes: Hashes) =>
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
    birthTimes: birthTimesOf(details["birth date"] ?? []),
    parts: new RegExp([...new Set([...parts, ...states])].join("|") || "$^", "u"),
    respellings: [...(details.email ?? []).map(tagged), ...(details["birth date"] ?? []).map(shortDate)],
    hashes: hashesOf(details),
  };
};
