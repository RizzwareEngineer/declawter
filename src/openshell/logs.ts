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

const structured = /^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d) OCSF-(?:JSON )?(.*)$/;
const connection = 4001;
const request = 4002;
const longestTarget = 300;

const reasons: [RegExp, string][] = [
  [/personal_data/, "It held a personal detail that you did not approve"],
  [/another_request/, "It was not the exact request that you approved"],
  [/cannot_inspect|middleware/, "The personal data guard could not read it"],
  [/HTTP upgrade/, "It wanted an open connection (a WebSocket), which always stays closed"],
  [/credential/, "It used a login outside its own site"],
];

const isCutAtTheEnd = /^L7 tunnel closed .*policy changed/;
const cut = "The approval ended, so this open connection was cut";
const closed = "The site is not approved";
const isUnreachable = /policy_dns_upstream/;

const codeOf = (event: Event) => `${event.status_detail ?? ""} ${event.firewall_rule?.type ?? ""}`;

const reasonFor = (event: Event) => {
  const known = reasons.find(([sign]) => sign.test(codeOf(event)))?.[1];
  if (known) return known;
  if (event.class_uid === connection && isCutAtTheEnd.test(event.message ?? "")) return cut;
  return event.class_uid === request ? "The site is approved, but not this request" : closed;
};

const place = (host: string, port: number | undefined, path = "") =>
  `${host}${port === undefined || port === 443 ? "" : `:${port}`}${path.split(/[?#]/)[0]}`.slice(
    0,
    longestTarget,
  );

const toEntry = (event: Event): Entry | undefined => {
  if (!Number.isInteger(event.class_uid)) throw new Error("OpenShell reported an event without its kind");
  if (event.class_uid !== connection && event.class_uid !== request) return undefined;
  if (event.class_uid === connection && event.action === undefined) return undefined;
  const blocked = event.action === "Denied";
  if (!blocked && event.action !== "Allowed") throw new Error("OpenShell reported an unknown action");
  if (event.class_uid === connection && !blocked) return undefined;
  if (!blocked && event.firewall_rule?.type === "middleware") return undefined;
  if (blocked && isUnreachable.test(codeOf(event))) return undefined;
  const { http_request: http, dst_endpoint: end } = event;
  const host = http?.url?.hostname ?? end?.domain ?? end?.ip;
  if (!host) throw new Error("OpenShell reported an event without its site");
  if (!Number.isSafeInteger(event.time)) throw new Error("OpenShell reported an event without its time");
  return {
    at: event.time,
    verdict: blocked ? "blocked" : "allowed",
    method: event.class_uid === request ? String(http?.http_method ?? "?") : "CONNECT",
    target: place(host, http?.url?.port ?? end?.port, http?.url?.path),
    reason: blocked ? reasonFor(event) : "",
  };
};

const hostOf = ({ target }: Entry) => target.split("/")[0];

const isRepeated = (entry: Entry, entries: Entry[]) =>
  entry.verdict === "blocked" &&
  entries.some(
    (earlier) =>
      earlier.verdict === "blocked" &&
      earlier.target === entry.target &&
      earlier.method === entry.method &&
      entry.at - earlier.at < 1000,
  );

const afterCut = (entry: Entry, entries: Entry[]) =>
  entry.reason === closed && entries.some(({ reason, target }) => reason === cut && target === entry.target)
    ? { ...entry, reason: "The approval of this site had ended" }
    : entry;

const comesAfterAllowing = (event: Event) =>
  event.class_uid === request && event.action === "Denied" && /middleware|credential/.test(codeOf(event));

const firstAllowed = (entry: Entry, hasPath: boolean, entries: Entry[]) => {
  const fitting = entries.filter(
    (earlier) =>
      earlier.verdict === "allowed" &&
      earlier.method === entry.method &&
      (hasPath ? earlier.target : hostOf(earlier)) === entry.target,
  );
  return hasPath || fitting.length === 1 ? fitting.at(-1) : undefined;
};

type OnUnread = (problem: Error) => void;

const read = (line: string) => {
  try {
    const event = JSON.parse(line) as Event;
    return { event, entry: toEntry(event) };
  } catch {
    return undefined;
  }
};

export const parseLog = (text: string, onUnread?: OnUnread): Entry[] => {
  const lines = text.split("\n").flatMap((line) => structured.exec(line.trimEnd())?.slice(1) ?? []);
  if (lines.length === 0) throw new Error("OpenShell wrote no structured events for this sandbox");
  const known = lines.flatMap((line) => read(line) ?? []);
  const unread = lines.length - known.length;
  if (unread > 0) onUnread?.(new Error(`${unread} of ${lines.length} events of OpenShell could not be read`));
  const entries: Entry[] = [];
  for (const { event, entry } of known) {
    if (!entry) continue;
    const hasPath = event.http_request?.url?.path !== undefined;
    const allowed = comesAfterAllowing(event) ? firstAllowed(entry, hasPath, entries) : undefined;
    if (allowed) Object.assign(allowed, { ...entry, target: allowed.target });
    else if (!isRepeated(entry, entries)) entries.push(afterCut(entry, entries));
  }
  return entries;
};

export const readLog = async (run: Shell, sandbox: string, onUnread?: OnUnread) => {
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
  return parseLog(`${stdout}\n${stderr}`, onUnread);
};
