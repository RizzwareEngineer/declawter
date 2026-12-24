import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { type DetailName, type Details, detailNames } from "../core/types.ts";
import { type Known, prepare } from "./rules.ts";

export const isDetailName = (name: unknown): name is DetailName =>
  (detailNames as readonly unknown[]).includes(name);

const parse = (text: string): Details => {
  let content: unknown;
  try {
    content = JSON.parse(text);
  } catch {
    throw new Error("The details file is not JSON");
  }
  if (!content || typeof content !== "object" || Array.isArray(content))
    throw new Error("The details file must hold one object");
  return Object.fromEntries(
    Object.entries(content).map(([name, value]) => {
      if (!isDetailName(name)) throw new Error("The details file holds an unknown detail name");
      const values: unknown[] = Array.isArray(value) ? value : [value];
      if (values.length === 0) throw new Error(`${name} has an empty value`);
      if (!values.every((item) => typeof item === "string")) throw new Error(`${name} must be text`);
      return [name, values];
    }),
  );
};

const open = (file: string) => {
  try {
    return openSync(file, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("The details file can't be opened");
  }
};

const versionOf = (handle: number) => {
  const { mode, ino, size, mtimeNs, ctimeNs } = fstatSync(handle, { bigint: true });
  if (process.platform !== "win32" && (mode & 0o777n) !== 0o600n)
    throw new Error("The details file must have mode 0600");
  return [ino, size, mtimeNs, ctimeNs].join();
};

export const readDetails = (file: string): Details => {
  const handle = open(file);
  if (handle === undefined) return {};
  try {
    versionOf(handle);
    const details = parse(readFileSync(handle, "utf8"));
    prepare(details);
    return details;
  } finally {
    closeSync(handle);
  }
};

export const watchDetails = (file: string): (() => Known | undefined) => {
  let last: { version: string; known: Known | undefined } | undefined;
  return () => {
    const handle = open(file);
    if (handle === undefined) return undefined;
    try {
      const version = versionOf(handle);
      if (last?.version !== version) {
        const details = parse(readFileSync(handle, "utf8"));
        last = { version, known: Object.keys(details).length > 0 ? prepare(details) : undefined };
      }
      return last.known;
    } finally {
      closeSync(handle);
    }
  };
};
