import type { Activity } from "../core/types.ts";
import { type Shell, succeed } from "./shell.ts";

type Entry = Omit<Activity, "jobId">;

const line =
  /^\[(\d+(?:\.\d+)?)\] \[sandbox\] .*? (NET|HTTP):([A-Z]+) \[[A-Z]+\] (ALLOWED|DENIED) (.*?)((?: \[\w+:.*\])?)$/;
const longestTarget = 300;

const reasons: [RegExp, string][] = [
  [/personal_data/, "It held a personal detail that you did not approve"],
  [/cannot_inspect|middleware/, "The personal data guard could not read it"],
  [/credential/, "It used a login outside its own site"],
  [/engine:l7/, "The site is approved, but not this request"],
  [/./, "The site is not approved"],
];

const target = (text: string) => {
  const place = (text.split(" -> ").at(-1) ?? text).replace(/^[A-Z]+ /, "");
  return (place.split(/[?#]/)[0] ?? "")
    .replace(/^https?:\/\//, "")
    .replace(/:443(?=\/|$)/, "")
    .slice(0, longestTarget);
};

const isRepeat = (entry: Entry, earlier: Entry | undefined) =>
  earlier?.verdict === "blocked" &&
  entry.verdict === "blocked" &&
  earlier.target === entry.target &&
  earlier.method === entry.method &&
  entry.at - earlier.at < 1000;

export const parseLog = (text: string): Entry[] => {
  const entries: Entry[] = [];
  for (const raw of text.split("\n")) {
    const match = line.exec(raw.trim());
    if (!match) continue;
    const [, at = "0", layer, verb = "", verdict, what = "", tags = ""] = match;
    if (verdict === "ALLOWED" && tags.includes("engine:middleware")) continue;
    const entry: Entry = {
      at: Math.round(Number(at) * 1000),
      verdict: verdict === "ALLOWED" ? "allowed" : "blocked",
      method: layer === "HTTP" ? verb : "CONNECT",
      target: target(what),
      reason: verdict === "ALLOWED" ? "" : (reasons.find(([sign]) => sign.test(`${tags} `))?.[1] ?? ""),
    };
    if (!isRepeat(entry, entries.at(-1))) entries.push(entry);
  }
  return entries;
};

export const readLog = async (run: Shell, sandbox: string, sinceMinutes: number) =>
  parseLog(
    await succeed(run, [
      "openshell",
      "logs",
      sandbox,
      "-n",
      "2000",
      "--since",
      `${sinceMinutes}m`,
      "--source",
      "sandbox",
    ]),
  );
