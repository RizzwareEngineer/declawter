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
const loginWords = { username: "DECLAWTER_USERNAME", password: "DECLAWTER_PASSWORD" } as const;

export const approvedDetail = (name: DetailName, plan: Plan, details: Details) => {
  if (!plan.details.includes(name)) throw new Error(`The person did not approve sharing their ${name}`);
  const value = details[name]?.[0];
  if (!value) throw new Error(`The person has not filled in their ${name}`);
  return value;
};

const nameWords: Record<string, (words: string[]) => string> = {
  "first name": (words) => words[0] ?? "",
  "last name": (words) => words.slice(1).at(-1) ?? "",
};

export const fillIn = (text: string, plan: Plan, details: Details) =>
  text.replace(/\{\{([^{}]*)\}\}/g, (_all, inner: string) => {
    const name = inner.trim().toLowerCase();
    if (name === "username" || name === "password") {
      if (!plan.login) throw new Error("This job has no approved login");
      return `openshell:resolve:env:${loginWords[name]}`;
    }
    const part = nameWords[name]?.(approvedDetail("full name", plan, details).split(/\s+/));
    if (part) return part;
    const detail = detailNames.find((known) => known === name);
    if (!detail) throw new Error(`There is no personal detail called ${name}`);
    return approvedDetail(detail, plan, details);
  });

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const cover = (page: string, details: Details) =>
  detailNames
    .flatMap((name) => (details[name] ?? []).map((value) => ({ name, value })))
    .sort((a, b) => b.value.length - a.value.length)
    .reduce(
      (text, { name, value }) =>
        text.replace(
          new RegExp(`(?<![\\p{L}\\p{N}])${escaped(value)}(?![\\p{L}\\p{N}])`, "giu"),
          `{{${name}}}`,
        ),
      page,
    );

export const coverAll = (value: unknown, details: Details): unknown => {
  if (typeof value === "string") return cover(value, details);
  if (Array.isArray(value)) return value.map((item) => coverAll(item, details));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, coverAll(item, details)]));
};

const plain = (value: string | undefined, what: string) => {
  if (!value) throw new Error(`This command needs a ${what}`);
  if (value.startsWith("-")) throw new Error(`A ${what} can't start with a dash`);
  return value;
};

export const argumentsFor = ({ command, target, text }: Command, plan: Plan, details: Details) => {
  if (!commands.includes(command)) throw new Error(`There is no command ${command}`);
  const values: string[] = [];
  if (takesTarget.has(command)) values.push(plain(target, "target"));
  if (takesText.has(command)) values.push(fillIn(plain(text, "text"), plan, details));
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

export const shorten = (page: string) =>
  page.length <= longestPage
    ? page
    : `${page.slice(0, longestPage)}\n[The page goes on. Use find to search the rest]`;
