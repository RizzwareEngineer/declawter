import { type DetailName, detailNames, type Plan } from "./types.ts";

export type Details = Partial<Record<DetailName, string>>;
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

export const fillIn = (text: string, plan: Plan, details: Details) =>
  text.replace(/\{\{([^{}]*)\}\}/g, (_all, inner: string) => {
    const name = inner.trim().toLowerCase();
    if (name === "username" || name === "password") {
      if (!plan.login) throw new Error("This job has no approved login");
      return `openshell:resolve:env:${loginWords[name]}`;
    }
    const detail = detailNames.find((known) => known === name);
    if (!detail) throw new Error(`There is no personal detail called ${name}`);
    if (!plan.details.includes(detail)) throw new Error(`The person did not approve sharing their ${detail}`);
    const value = details[detail];
    if (!value) throw new Error(`The person has not filled in their ${detail}`);
    return value;
  });

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const cover = (page: string, details: Details) =>
  detailNames
    .flatMap((name) => (details[name] ? [{ name, value: details[name] }] : []))
    .sort((a, b) => b.value.length - a.value.length)
    .reduce(
      (text, { name, value }) =>
        text.replace(
          new RegExp(`(?<![\\p{L}\\p{N}])${escaped(value)}(?![\\p{L}\\p{N}])`, "giu"),
          `{{${name}}}`,
        ),
      page,
    );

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

export const shorten = (page: string) =>
  page.length <= longestPage
    ? page
    : `${page.slice(0, longestPage)}\n[The page goes on. Use find to search the rest]`;
