import { text as readAll } from "node:stream/consumers";

const origin = process.env.DECLAWTER_MAIL_URL ?? "https://gmail.googleapis.com";
const token = process.env.DECLAWTER_GMAIL_TOKEN ?? "openshell:resolve:env:DECLAWTER_GMAIL_TOKEN";
const mailbox = `${origin}/gmail/v1/users/me`;
const wanted = [
  "from",
  "reply-to",
  "subject",
  "list-unsubscribe",
  "list-unsubscribe-post",
  "list-id",
  "authentication-results",
];
const atOnce = 8;
const longestText = 12_000;
const pause = (time) => new Promise((settle) => setTimeout(settle, time));

const call = async (path, method = "GET") => {
  for (let attempt = 0; ; attempt++) {
    const answer = await fetch(`${mailbox}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (answer.ok) return answer.json();
    const problem = `Gmail answered ${answer.status}: ${(await answer.text()).slice(0, 300)}`;
    const busy = answer.status === 429 || answer.status >= 500 || problem.includes("rateLimitExceeded");
    if (!busy || attempt === 5) throw Object.assign(new Error(problem), { status: answer.status });
    await pause(500 * 2 ** attempt);
  }
};

const each = async (items, work) => {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
  return results;
};

const search = async (query, most) => {
  const ids = [];
  let page = "";
  do {
    const size = Math.min(500, most - ids.length);
    const answer = await call(
      `/messages?maxResults=${size}&q=${encodeURIComponent(query)}${page && `&pageToken=${encodeURIComponent(page)}`}`,
    );
    ids.push(...(answer.messages ?? []).map((message) => message.id));
    page = answer.nextPageToken ?? "";
  } while (page && ids.length < most);
  return { ids: ids.slice(0, most), more: page !== "" };
};

const parts = (part) => [part, ...(part?.parts ?? []).flatMap(parts)];
const decode = (part) => Buffer.from(part?.body?.data ?? "", "base64url").toString("utf8");
const entities = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  euro: "€",
  pound: "£",
  yen: "¥",
  "#128": "€",
};
const characterFor = (all, name) => {
  if (Object.hasOwn(entities, name)) return entities[name];
  if (!name.startsWith("#")) return all;
  const code = Number(name.slice(1).replace(/^x/i, "0x"));
  const exists = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
  return exists ? String.fromCodePoint(code) : all;
};
const withoutHidden = (html) => {
  const start = /<(style|script|title|template)\b|<!--/gi;
  const kept = [];
  let from = 0;
  for (let hidden = start.exec(html); hidden; hidden = start.exec(html)) {
    kept.push(html.slice(from, hidden.index));
    const [, tag] = hidden;
    const end = tag ? new RegExp(`</${tag}\\s*>`, "gi") : /-->/g;
    end.lastIndex = tag ? start.lastIndex : hidden.index + 2;
    if (!end.exec(html)) return kept.join(" ");
    from = end.lastIndex;
    start.lastIndex = from;
  }
  return [...kept, html.slice(from)].join(" ");
};
const strip = (html) =>
  withoutHidden(html)
    .replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)\b[^<>]*>/gi, "\n")
    .replace(/<[^<>]+>/g, " ")
    .replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, characterFor);
const textOf = (payload) => {
  const all = parts(payload).filter((part) => !part?.filename);
  const plain = all
    .filter((part) => part?.mimeType === "text/plain")
    .map(decode)
    .join("\n");
  const html = all
    .filter((part) => part?.mimeType === "text/html")
    .map(decode)
    .join("\n");
  const body = plain.trim().length > 40 || !html ? plain : strip(html);
  return body
    .replace(/\u034f|[\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim()
    .slice(0, longestText);
};

const read = async (id, body, names = wanted) => {
  const fields = names.map((name) => `&metadataHeaders=${name}`).join("");
  const message = await call(`/messages/${id}?format=${body ? "full" : `metadata${fields}`}`);
  const headers = {};
  for (const { name, value } of message.payload?.headers ?? []) {
    const key = name.toLowerCase();
    if (names.includes(key) && !(key in headers)) headers[key] = value;
  }
  return {
    id: message.id,
    thread: message.threadId,
    at: Number(message.internalDate),
    labels: message.labelIds ?? [],
    headers,
    ...(body ? { text: textOf(message.payload) } : {}),
  };
};

const trash = async (id) => {
  try {
    const message = await call(`/messages/${id}/trash`, "POST");
    return { id, trashed: (message.labelIds ?? []).includes("TRASH") };
  } catch (problem) {
    return { id, trashed: false, problem: problem.status ? `Gmail answered ${problem.status}` : "no answer" };
  }
};

const readIfThere = async (id, body, names) => {
  try {
    return [await read(id, body, names)];
  } catch (problem) {
    if (problem.status === 404) return [];
    throw problem;
  }
};

const mostSentBefore = 2000;
const encodedWords = (name) =>
  (name.match(/.{1,10}/gsu) ?? [])
    .map((piece) => `=?utf-8?B?${Buffer.from(piece).toString("base64")}?=`)
    .join(" ");
const written = ({ to, subject, text, from }) =>
  [
    `From: ${encodedWords(from.name)} <${from.email}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    ...text.split("\n"),
  ].join("\r\n");

const askedBefore = async (subject) => {
  const { emailAddress } = await call("/profile");
  const { ids, more } = await search(`in:sent newer_than:365d subject:"${subject}"`, mostSentBefore);
  const mails = more ? [] : await each(ids, (id) => readIfThere(id, false, ["to", "subject"]));
  const asked = mails
    .flat()
    .flatMap(({ at, headers }) =>
      headers.subject === subject && headers.to ? [{ address: headers.to, at }] : [],
    );
  return { account: emailAddress, asked, more };
};

const send = async (letter) => {
  const answer = await fetch(`${mailbox}/messages/send`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: Buffer.from(written(letter)).toString("base64url") }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => undefined);
  if (!answer) return { problem: "Gmail did not answer" };
  const { id, error, reason_code: reason } = await answer.json().catch(() => ({}));
  if (answer.ok) return id ? {} : { problem: "Gmail did not confirm an email" };
  if (answer.status === 429) return { problem: "Gmail takes no more email today", isLast: true };
  if (error === "middleware_denied" && reason === "personal_data") return { isRefused: true };
  if (typeof error === "string") return { problem: `OpenShell answered ${error}`, isLast: true };
  return { problem: `Gmail answered ${answer.status}`, isLast: [401, 403].includes(answer.status) };
};

const request = JSON.parse(await readAll(process.stdin));
const answer = async () => {
  if (request.send) return send(request.send);
  if (request.asked) return askedBefore(request.asked);
  if (request.trash) return { messages: await each(request.trash, trash) };
  const { ids, more } = await search(request.search, request.most);
  return { messages: (await each(ids, (id) => readIfThere(id, request.body === true))).flat(), more };
};
const tellable = (problem) => {
  if (!problem.status) throw problem;
  return { failed: `Gmail answered ${problem.status}` };
};
process.stdout.write(JSON.stringify(await answer().catch(tellable)));
