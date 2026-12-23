import type { Activity } from "../core/types.ts";
import type { Shell } from "./shell.ts";

type Entry = Omit<Activity, "jobId">;
type Event = {
  class_uid: number;
  time: number;
  action?: string;
  status_detail?: string;
  message?: string;
  dst_endpoint?: { domain?: string; ip?: string; port?: number };
  http_request?: { http_method?: string; url?: { hostname?: string; path?: string; port?: number } };
  firewall_rule?: { type?: string };
};

const mark = " OCSF-JSON ";
const connection = 4001;
const request = 4002;
const longestTarget = 300;

const reasons: [RegExp, string][] = [
  [/personal_data/, "It held a personal detail that you did not approve"],
  [/another_request/, "It was not the exact request that you approved"],
  [/cannot_inspect|middleware/, "The personal data guard could not read it"],
  [/credential/, "It used a login outside its own site"],
];

const reasonFor = (event: Event) => {
  const code = `${event.status_detail ?? ""} ${event.firewall_rule?.type ?? ""}`;
  const known = reasons.find(([sign]) => sign.test(code))?.[1];
  if (known) return known;
  return event.class_uid === request
    ? "The site is approved, but not this request"
    : "The site is not approved";
};

const place = (host: string, port: number | undefined, path = "") =>
  `${host}${port === undefined || port === 443 ? "" : `:${port}`}${path.split(/[?#]/)[0]}`.slice(
    0,
    longestTarget,
  );

const toEntry = (event: Event): Entry | undefined => {
  const blocked = event.action === "Denied";
  if (event.class_uid === connection && !blocked) return undefined;
  if (event.class_uid !== connection && event.class_uid !== request) return undefined;
  if (!blocked && event.firewall_rule?.type === "middleware") return undefined;
  const { http_request: http, dst_endpoint: end } = event;
  const host = http?.url?.hostname ?? end?.domain ?? end?.ip;
  if (!host || !event.action) return undefined;
  return {
    at: event.time,
    verdict: blocked ? "blocked" : "allowed",
    method: event.class_uid === request ? (http?.http_method ?? "?") : "CONNECT",
    target: place(host, http?.url?.port ?? end?.port, http?.url?.path),
    reason: blocked ? reasonFor(event) : "",
  };
};

const hostOf = ({ target }: Entry) => target.split("/")[0];

const isSameBlock = (entry: Entry, earlier: Entry) =>
  earlier.verdict === "blocked" &&
  entry.verdict === "blocked" &&
  earlier.target === entry.target &&
  earlier.method === entry.method;

const isLaterRefusal = (entry: Entry, earlier: Entry) =>
  earlier.verdict === "allowed" &&
  entry.verdict === "blocked" &&
  earlier.method === entry.method &&
  (earlier.target === entry.target || hostOf(earlier) === entry.target);

export const parseLog = (text: string): Entry[] => {
  const events = text.split("\n").flatMap((line) => {
    const start = line.indexOf(mark);
    return start === 24 ? [JSON.parse(line.slice(start + mark.length)) as Event] : [];
  });
  if (events.length === 0) throw new Error("OpenShell wrote no structured events for this sandbox");
  const entries: Entry[] = [];
  for (const event of events) {
    const entry = toEntry(event);
    if (!entry) continue;
    const earlier = entries.at(-1);
    const isRecent = earlier !== undefined && entry.at - earlier.at < 1000;
    if (isRecent && isSameBlock(entry, earlier)) continue;
    if (isRecent && isLaterRefusal(entry, earlier)) {
      entries[entries.length - 1] = { ...entry, target: earlier.target };
      continue;
    }
    entries.push(entry);
  }
  return entries;
};

export const readLog = async (run: Shell, sandbox: string) => {
  const found = await run([
    "docker",
    "ps",
    "--all",
    "--quiet",
    "--filter",
    `label=openshell.ai/sandbox-name=${sandbox}`,
    "--filter",
    "label=openshell.ai/isolation-role=supervisor",
  ]);
  const [container, ...others] = found.stdout.trim().split("\n");
  if (found.code !== 0 || !container || others.length > 0) {
    throw new Error(`The supervisor of ${sandbox} was not found`);
  }
  const { code, stdout, stderr } = await run(["docker", "logs", container]);
  if (code !== 0) throw new Error(`The log of ${sandbox} could not be read`);
  return parseLog(`${stdout}\n${stderr}`);
};
