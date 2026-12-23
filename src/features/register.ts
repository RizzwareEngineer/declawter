import { inBatches, isAddress } from "../core/common.ts";
import type { Work } from "../core/feature.ts";
import { readAsked, sendMail } from "../core/mail.ts";
import { ownDomain } from "../core/sites.ts";
import type { Result } from "../core/state.ts";
import type { DetailName, Found, Known, Opening, Plan, Recipient } from "../core/types.ts";
import type { TestPlaces } from "../openshell/policy.ts";

export type Broker = { name: string; address: string; host: string };
type Register = { brokers: Broker[]; unreachable: number };

const columns = {
  name: /^data broker name/i,
  website: /^data broker primary website/i,
  address: /^data broker primary contact email/i,
  honored: /^requests to delete.*complied in whole/is,
};
const mostInOne = 100;
const quietDays = 365;
const longestName = 80;
const mostRefused = 10;
const longestSending = 10 * 60_000;
const day = 24 * 60 * 60_000;
const path = "/data_broker_registry/registry.csv";
const subject = "Request to delete my personal data";
const text = `Hello,

Please delete all personal data that you hold about me, and stop selling and sharing it.

Name: {{full name}}
Email: {{email}}
State: {{state}}

Please treat this as a request under the privacy law that applies to me, and answer this email when it is done.

Thank you`;
const details: DetailName[] = ["full name", "email", "state"];

export const siteOf = (host: string) => ownDomain(host) ?? host;

export const registerFile = (test?: TestPlaces) => ({
  type: "read-file" as const,
  site: test?.sites[0] ?? "cppa.ca.gov",
  path,
});

const rowsOf = (csv: string) => {
  const rows: string[][] = [[]];
  for (const [whole, quoted, plain, end] of csv.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    if (whole === "") break;
    rows.at(-1)?.push(quoted === undefined ? (plain ?? "") : quoted.replaceAll('""', '"'));
    if (end !== ",") rows.push([]);
  }
  return rows;
};

const legalForm = /,?\s+(?:LLC|L\.L\.C\.|Inc\.?|Incorporated|Corp\.?|Ltd\.?|LP)$/i;

const cleaned = (cell: string) =>
  cell
    .replace(/[\s\p{C}]+/gu, " ")
    .trim()
    .replace(legalForm, "")
    .slice(0, longestName);

const hostOf = (cell: string) => {
  const [site = ""] = cell.trim().split(/[\s,;]/);
  return URL.parse(/^https?:/i.test(site) ? site : `https://${site}`)?.hostname ?? "";
};

export const readRegister = (csv: string): Register => {
  const [head = [], ...rows] = rowsOf(csv);
  const placeOf = (column: RegExp) => head.findIndex((title) => column.test(title.trim()));
  const [name, website, address, honored] = [
    placeOf(columns.name),
    placeOf(columns.website),
    placeOf(columns.address),
    placeOf(columns.honored),
  ];
  if ([name, website, address, honored].includes(-1)) throw new Error("The register has an unknown form");
  const listed = rows.flatMap((row) => {
    const [mail = ""] = (row[address] ?? "")
      .toLowerCase()
      .split(/[\s,;<>()]+/)
      .map((word) => word.replace(/^mailto:|\.+$/g, ""))
      .filter(isAddress);
    const title = cleaned(row[name] ?? "");
    const count = Number((row[honored] ?? "").replace(/\D/g, ""));
    return title ? [{ name: title, address: mail, host: hostOf(row[website] ?? ""), count }] : [];
  });
  const reachable = listed
    .filter(({ address: mail }) => mail)
    .sort((a, b) => b.count - a.count || (a.address < b.address ? -1 : 1));
  const brokers = [...Map.groupBy(reachable, ({ address: mail }) => mail)].map(([mail, owners]) => ({
    name: [...new Set(owners.map((owner) => owner.name))].join(" and "),
    address: mail,
    host: owners[0]?.host ?? "",
  }));
  return { brokers, unreachable: listed.length - reachable.length };
};

export const fetchRegister = async (work: Work, test?: TestPlaces) => {
  const { site } = registerFile(test);
  const link = `${test ? "http" : "https"}://${site}${path}`;
  const flags = ["--silent", "--show-error", "--fail", "--globoff", "--max-time", "60"];
  return readRegister(await work.run(["curl", ...flags, link], { timeoutMs: 90_000 }));
};

const wasAsked = (asked: ReadonlyMap<string, number>, address: string) =>
  (asked.get(address) ?? 0) > Date.now() - quietDays * day;

const recipientOf = ({ name, address, host }: Broker) => {
  const isOwn = siteOf(address.slice(address.indexOf("@") + 1)) === siteOf(host);
  return { name: isOwn || !host ? name : `${name}, ${host}`, address };
};

const recipientsIn = ({ openings }: Plan) =>
  openings.flatMap((opening) => (opening.type === "gmail-send" ? opening.to : []));

export const findRegistered = (brokers: Broker[], { asked, known }: Pick<Work, "asked" | "known">) => {
  const before = known().filter(({ facts }) => typeof facts.part === "number");
  const isFree = ({ status, isTried }: Known) => status === "open" && !isTried;
  const kept = before.filter((finding) => !isFree(finding));
  const keptAddresses = new Set(
    kept
      .filter(({ status }) => status !== "gone")
      .flatMap(({ plan }) => recipientsIn(plan).map(({ address }) => address)),
  );
  const usedParts = new Set(kept.map(({ facts }) => facts.part));
  const askedAt = asked();
  const due = brokers.filter(({ address }) => !wasAsked(askedAt, address) && !keptAddresses.has(address));
  const groups = inBatches(due, mostInOne);
  const parts = Array.from({ length: usedParts.size + groups.length }, (_, index) => index + 1).filter(
    (part) => !usedParts.has(part),
  );
  const found = groups.map((group, index): Found => {
    const part = parts[index] ?? 0;
    const names = group.slice(0, 3).map(({ name }) => name);
    const others = group.length - names.length;
    const each = group.length === 1 ? "the address" : `each of the ${group.length} addresses`;
    return {
      key: `register-${part}`,
      company: `Data brokers, part ${part}`,
      title: `Ask ${names.join(", ")}${others > 0 ? ` and ${others} more` : ""} to delete your data`,
      facts: { part },
      plan: {
        title: `Ask ${group.length} data broker${group.length === 1 ? "" : "s"} to delete your data`,
        steps: [
          `Leave out everyone who got this request from you in the last ${quietDays} days`,
          `Send the email shown here from your Gmail to ${each} shown here. A sent email can't be taken back`,
          "The brokers answer to your inbox. Some may ask for more, and you decide whether to give it",
        ],
        openings: [{ type: "gmail-read" }, { type: "gmail-send", to: group.map(recipientOf), subject, text }],
        details,
      },
      seenAt: Date.now(),
    };
  });
  const keys = new Set(found.map(({ key }) => key));
  const over = before
    .filter(isFree)
    .map(({ facts }) => `register-${facts.part}`)
    .filter((key) => !keys.has(key));
  return { found, over };
};

export const askRegistered = async (
  work: Work,
  opening: Extract<Opening, { type: "gmail-send" }>,
): Promise<Result> => {
  const filled = opening.text.replace(/\{\{([a-z ]+)\}\}/g, (_all, name) => work.detail(name));
  const from = { name: work.detail("full name"), email: work.detail("email") };
  const end = Date.now() + longestSending;
  for (const { address, at } of await readAsked(work, opening.subject, from.email))
    work.noteAsked(address, at);
  const next = opening.to.filter(({ address }) => !wasAsked(work.asked(), address));
  const problems = new Set<string>();
  const refused: Recipient[] = [];
  let sent = 0;
  for (const recipient of next) {
    if (Date.now() > end) {
      problems.add("this took too long");
      break;
    }
    const letter = { to: recipient.address, subject: opening.subject, text: filled, from };
    const { problem, isRefused, isLast } = await sendMail(work, letter);
    if (problem) problems.add(problem);
    else if (isRefused) refused.push(recipient);
    else {
      work.noteAsked(recipient.address);
      sent += 1;
    }
    if (isLast) break;
  }
  const before = opening.to.length - next.length;
  const left = next.length - sent - refused.length;
  const went = [
    `The request went to ${sent} data broker${sent === 1 ? "" : "s"}`,
    ...(before > 0 ? [`${before} had it already`] : []),
    ...(refused.length > 0 ? [`The guard stopped ${refused.length}`] : []),
  ].join(". ");
  if (left > 0) {
    const reason = [...problems].join(", ");
    return {
      status: "failed",
      summary: `${went}. Still to ask: ${left} (${reason}). Try again later, and only these get it`,
    };
  }
  if (refused.length === 0) return { status: "done", summary: went };
  if (refused.length > mostRefused && refused.length === opening.to.length) {
    return {
      status: "failed",
      summary:
        "The guard stopped every email, so nothing was sent. The email itself holds a word from your details that this plan does not share",
    };
  }
  return {
    status: "needs-person",
    summary: went,
    asked: refused.map(({ address }) => address),
    steps: refused.map(({ name, address }) => ({
      reason: `Ask ${name} yourself. Its address or the email holds a word from your details that you did not approve, so the guard stopped it`,
      link: `mailto:${encodeURIComponent(address).replace("%40", "@")}?subject=${encodeURIComponent(opening.subject)}`,
    })),
  };
};
