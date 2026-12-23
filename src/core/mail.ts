import { type Static, Type } from "typebox";
import { Check, Parse } from "typebox/value";
import { isAddress } from "./common.ts";
import type { Work } from "./feature.ts";

const Message = Type.Object({
  id: Type.String(),
  thread: Type.String(),
  at: Type.Number(),
  labels: Type.Array(Type.String()),
  headers: Type.Record(Type.String(), Type.String()),
  text: Type.Optional(Type.String()),
});
export type Message = Static<typeof Message>;
const Found = Type.Object({ messages: Type.Array(Message), more: Type.Boolean() });
const Trashed = Type.Object({
  messages: Type.Array(
    Type.Object({ id: Type.String(), trashed: Type.Boolean(), problem: Type.Optional(Type.String()) }),
  ),
});

const Asked = Type.Object({
  account: Type.String(),
  asked: Type.Array(Type.Object({ address: Type.String(), at: Type.Number() })),
  more: Type.Boolean(),
});
const Sent = Type.Object({
  problem: Type.Optional(Type.String()),
  isRefused: Type.Optional(Type.Boolean()),
  isLast: Type.Optional(Type.Boolean()),
});
const Problem = Type.Object({ failed: Type.String() });
export type Letter = {
  to: string;
  subject: string;
  text: string;
  from: { name: string; email: string };
};

const mailTool = ["/usr/local/bin/node", "/opt/declawter/mail.mjs"];
const longest = 5 * 60_000;

const ask = async (work: Work, request: object) => {
  const input = JSON.stringify(request);
  const answer: unknown = JSON.parse(await work.run(mailTool, { input, timeoutMs: longest }));
  if (Check(Problem, answer)) throw new Error(answer.failed);
  return answer;
};

const longestSubject = 200;
const longestName = 100;
const longestHeader = 20_000;

const shorten = (headers: Message["headers"]) =>
  Object.fromEntries(
    Object.entries(headers)
      .filter(([name, value]) => name === "subject" || value.length <= longestHeader)
      .map(([name, value]) => [name, name === "subject" ? value.slice(0, longestSubject) : value]),
  );

export const readMail = async (work: Work, request: { search: string; most: number; body?: boolean }) => {
  const { messages, more } = Parse(Found, await ask(work, request));
  return { messages: messages.map((message) => ({ ...message, headers: shorten(message.headers) })), more };
};

export const trashMail = async (work: Work, ids: string[]) => {
  const { messages } = Parse(Trashed, await ask(work, { trash: ids }));
  const problems = new Set(messages.flatMap(({ problem }) => problem ?? []));
  return { trashed: messages.filter(({ trashed }) => trashed).length, problem: [...problems].join(", ") };
};

export const readAsked = async (work: Work, subject: string, from: string) => {
  if (!isAddress(from)) throw new Error("Your saved email address has an unexpected form");
  const { account, asked, more } = Parse(Asked, await ask(work, { asked: subject }));
  if (more) throw new Error("There is too much sent mail to see who has this email already");
  if (account.toLowerCase() !== from.toLowerCase()) {
    throw new Error("Your saved email address is not the one of the connected Gmail. Save that one first");
  }
  return asked;
};

export const sendMail = async (work: Work, letter: Letter): Promise<Static<typeof Sent>> => {
  try {
    return Parse(Sent, await ask(work, { send: letter }));
  } catch {
    work.signal.throwIfAborted();
    return { problem: "the mail program stopped", isLast: true };
  }
};

const quoted = /"((?:[^"\\]|\\.)*)"/g;
const nameThenAddress = /^((?:"(?:[^"\\]|\\.)*"|[^"])*)<([^<>]*)>\s*$/;
const oneAddress = /^[^\s<>"(),:;@]+@[\p{L}\p{N}.-]+$/u;

export const senderOf = (message: Message) => {
  const from = message.headers.from ?? "";
  const [, before = "", inside = from] = nameThenAddress.exec(from) ?? [];
  const address = inside.trim().toLowerCase();
  const isList = /<[^<>]*>\s*,/.test(before.replace(quoted, ""));
  if (isList || !oneAddress.test(address)) return { name: "", address: "" };
  const name = before
    .replace(quoted, (_all, text: string) => text.replace(/\\(.)/g, "$1"))
    .replace(/<[^<>]*>/g, " ")
    .trim();
  return { name: name.slice(0, longestName) || address, address };
};

export const signersOf = (message: Message) => {
  const report = (message.headers["authentication-results"] ?? "").replace(
    / header\.b="[A-Za-z0-9+/=]{1,16}"/g,
    "",
  );
  const quote = report.indexOf('"');
  const beforeQuote = quote < 0 ? report : report.slice(0, report.lastIndexOf(";", quote) + 1);
  const plain = beforeQuote.replace(/\([^()]*\)/g, "");
  const [server, ...results] = plain.split(";");
  if (server?.trim() !== "mx.google.com" || /[()]/.test(plain)) return [];
  return results.flatMap((result) => {
    const [, host] = /^\s*dkim=pass\s+header\.[id]=(?:[^\s@]*@)?([a-z0-9.-]+)(?:\s|$)/i.exec(result) ?? [];
    return host ? [host.toLowerCase()] : [];
  });
};
