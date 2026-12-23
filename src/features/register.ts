import { inBatches, isAddress } from "../core/common.ts";
import type { Work } from "../core/feature.ts";
import { sendMail } from "../core/mail.ts";
import type { Result } from "../core/state.ts";
import type { DetailName, Found, Opening } from "../core/types.ts";
import type { TestPlaces } from "../openshell/policy.ts";

export type Broker = { name: string; address: string; host: string };

const columns = {
  name: /^data broker name/i,
  website: /^data broker primary website/i,
  address: /^data broker primary contact email/i,
  honored: /^requests to delete.*complied in whole/is,
};
const mostInOne = 100;
const quietDays = 365;
const longestName = 80;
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

export const readRegister = (csv: string): Broker[] => {
  const [head = [], ...rows] = rowsOf(csv);
  const placeOf = (column: RegExp) => head.findIndex((title) => column.test(title.trim()));
  const [name, website, address, honored] = [
    placeOf(columns.name),
    placeOf(columns.website),
    placeOf(columns.address),
    placeOf(columns.honored),
  ];
  if ([name, website, address, honored].includes(-1)) throw new Error("The register has an unknown form");
  const brokers = rows.flatMap((row) => {
    const [mail = ""] = (row[address] ?? "")
      .toLowerCase()
      .split(/[\s,;<>()]+/)
      .filter(isAddress);
    const title = cleaned(row[name] ?? "");
    if (!mail || !title) return [];
    const count = Number((row[honored] ?? "").replace(/\D/g, ""));
    return [{ name: title, address: mail, host: hostOf(row[website] ?? ""), count }];
  });
  const seen = new Set<string>();
  return brokers
    .sort((a, b) => b.count - a.count || (a.address < b.address ? -1 : 1))
    .filter(({ address: mail }) => !seen.has(mail) && seen.add(mail))
    .map(({ count: _, ...broker }) => broker);
};

export const fetchRegister = async (work: Work, test?: TestPlaces) => {
  const { site } = registerFile(test);
  const link = `${test ? "http" : "https"}://${site}${path}`;
  const flags = ["--silent", "--show-error", "--fail", "--globoff", "--max-time", "60"];
  return readRegister(await work.run(["curl", ...flags, link], { timeoutMs: 90_000 }));
};

export const findRegistered = (brokers: Broker[]): Found[] =>
  inBatches(brokers, mostInOne).map((group, index) => {
    const first = index * mostInOne + 1;
    const names = group.slice(0, 3).map(({ name }) => name);
    const others = group.length - names.length;
    return {
      key: `register-${index + 1}`,
      company:
        group.length === 1 ? `Data broker ${first}` : `Data brokers ${first} to ${first + group.length - 1}`,
      title: `Ask ${names.join(", ")}${others > 0 ? ` and ${others} more` : ""} to delete your data`,
      facts: {
        brokers: group.map(({ name, address }) => `${name} (${address})`),
        letter: `Subject: ${subject}\n\n${text}`,
      },
      plan: {
        title: `Ask ${group.length} data broker${group.length === 1 ? "" : "s"} to delete your data`,
        steps: [
          "Look in your sent mail who got this request in the last 300 days, and leave them out",
          `Send the email shown here from your Gmail to each of the ${group.length} addresses shown here. A sent email can't be taken back`,
          "The brokers answer to your inbox. Some may ask for more, and you decide whether to give it",
        ],
        openings: [{ type: "gmail-read" }, { type: "gmail-send", to: group.map(({ address }) => address) }],
        details,
      },
      seenAt: Date.now(),
    };
  });

export const askRegistered = async (
  work: Work,
  { to }: Extract<Opening, { type: "gmail-send" }>,
): Promise<Result> => {
  const filled = details.reduce((letter, name) => letter.replace(`{{${name}}}`, work.detail(name)), text);
  const from = { name: work.detail("full name"), email: work.detail("email") };
  const { sent, before, problem } = await sendMail(work, { to, subject, text: filled, from });
  const left = to.length - sent - before;
  const went = `The request went to ${sent} data broker${sent === 1 ? "" : "s"}`;
  const already = before > 0 ? `. ${before} had it already` : "";
  if (left > 0) {
    return {
      status: "failed",
      summary: `${went}${already}. Still to ask: ${left} (${problem}). Try again later, and only these get it`,
    };
  }
  return { status: "done", summary: `${went}${already}`, quietDays };
};
