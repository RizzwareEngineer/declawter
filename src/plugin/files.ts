import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type DetailName, type Details, detailNames } from "../core/types.ts";
import { readDetails } from "../guard/details.ts";
import { prepare } from "../guard/rules.ts";

const isUsable = (name: DetailName, value: unknown) => {
  if (typeof value !== "string") return false;
  try {
    prepare({ [name]: [value] });
    return true;
  } catch {
    return false;
  }
};

const pngStart = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const pngEnd = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const edges = {
  "image/png": [pngStart, pngEnd],
  "image/jpeg": [Buffer.from([0xff, 0xd8, 0xff]), Buffer.from([0xff, 0xd9])],
} as const;

export const photoFrom = (type: keyof typeof edges, parts: string[]) => {
  const photo = parts.join("");
  const bytes = Buffer.from(photo, "base64");
  const [start, end] = edges[type];
  const isWhole =
    bytes.toString("base64") === photo &&
    bytes.subarray(0, start.length).equals(start) &&
    bytes.subarray(-end.length).equals(end);
  if (!isWhole) throw new Error("The photo did not arrive whole. Try again");
  return photo;
};

export const createPictures = (folder: string) => {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const fileFor = (jobId: string) => {
    if (!/^[0-9a-f-]{36}$/.test(jobId)) throw new Error("This job does not exist");
    return join(folder, `${jobId}.png`);
  };
  return {
    keep: async (jobId: string, picture: Buffer) => {
      if (!picture.subarray(0, 4).equals(pngStart)) throw new Error("The picture of the page is not a PNG");
      writeFileSync(fileFor(jobId), picture, { mode: 0o600 });
    },
    has: (jobId: string) => existsSync(fileFor(jobId)),
    read: (jobId: string) => readFileSync(fileFor(jobId)).toString("base64"),
  };
};

export const mergeDetails = (known: Details, more: Details): Details => {
  const changed = detailNames.flatMap((name) => {
    const [before, after] = [known[name] ?? [], more[name] ?? []];
    const places = Array.from(
      { length: Math.max(before.length, after.length) },
      (_, place) => (after[place]?.trim() || before[place]) ?? "",
    );
    const values = places.filter(Boolean);
    return values.length > 0 ? [[name, values]] : [];
  });
  return Object.fromEntries(changed);
};

const usable = (file: string): Details => {
  try {
    const content = Object(JSON.parse(readFileSync(file, "utf8"))) as Record<string, unknown>;
    const known = detailNames.flatMap((name) => {
      const values = [content[name] ?? []].flat().filter((value) => isUsable(name, value));
      return values.length > 0 ? [[name, values]] : [];
    });
    return Object.fromEntries(known);
  } catch {
    return {};
  }
};

export const recoverDetails = (file: string): Details => {
  try {
    if (existsSync(file)) chmodSync(file, 0o600);
    return readDetails(file);
  } catch {
    return usable(file);
  }
};

export const saveDetails = (file: string, known: Details, more: Details) => {
  const details = mergeDetails(known, more);
  prepare(details);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const draft = `${file}.new`;
  writeFileSync(draft, JSON.stringify(details, null, 2), { mode: 0o600 });
  renameSync(draft, file);
};
