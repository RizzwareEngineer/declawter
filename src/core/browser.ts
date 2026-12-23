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

export const fillIn = (text: string, plan: Plan, details: Details, signIn?: SignIn) =>
  text.replace(/\{\{([^{}]*)\}\}/g, (_all, inner: string) => {
    const name = inner.trim().toLowerCase();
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

export const cover = (page: string, details: Details, username?: string) => {
  const known = [
    ...detailNames.flatMap((name) => (details[name] ?? []).map((value) => ({ name, value }))),
    ...(details["full name"] ?? []).flatMap(partsToCover),
    ...(username ? [{ name: "username", value: username }] : []),
  ].sort((a, b) => b.value.length - a.value.length);
  if (known.length === 0) return page;
  const values = known
    .map((each) =>
      shortState(each) ? `((?-i:${escaped(each.value.toUpperCase())}))` : `(${escaped(each.value)})`,
    )
    .join("|");
  return page.replace(
    new RegExp(`(?<![\\p{L}\\p{N}])(?:${values})(?![\\p{L}\\p{N}])`, "giu"),
    (_all, ...found) => `{{${known[found.findIndex((value) => value !== undefined)]?.name}}}`,
  );
};

export const coverAll = (value: unknown, details: Details, username?: string): unknown => {
  if (typeof value === "string") return cover(value, details, username);
  if (Array.isArray(value)) return value.map((item) => coverAll(item, details, username));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, coverAll(item, details, username)]),
  );
};

const plain = (value: string | undefined, what: string) => {
  if (!value) throw new Error(`This command needs a ${what}`);
  if (value.startsWith("-")) throw new Error(`A ${what} can't start with a dash`);
  return value;
};

export const argumentsFor = (
  { command, target, text }: Command,
  plan: Plan,
  details: Details,
  signIn?: SignIn,
) => {
  if (!commands.includes(command)) throw new Error(`There is no command ${command}`);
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

export const withoutLimit = (target: string) => [
  "eval",
  "(field) => field.removeAttribute('maxlength')",
  target,
];

export const shorten = (page: string) =>
  page.length <= longestPage
    ? page
    : `${page.slice(0, longestPage)}\n[The page goes on. Use find to search the rest]`;
