import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { registerCsv } from "./register.ts";

type Answer = { code: number; body: unknown };
export type TestMail = {
  id: string;
  from: string;
  subject: string;
  at: number;
  labels?: string[];
  headers?: Record<string, string>;
  body?: string;
  html?: string;
  vanished?: boolean;
  refused?: boolean;
  staysInInbox?: boolean;
  busyAnswers?: Answer[];
};
type Payload = { mimeType: string; headers: { name: string; value: string }[]; body: { data: string } };

const form = `<!doctype html><title>Email choices</title><h1>Email choices</h1>
<form method="post" action="/leave"><label>Your email <input name="email" type="email" required></label>
<label><input type="radio" name="what" value="less" checked> Send me less</label>
<label><input type="radio" name="what" value="none"> Send me nothing</label>
<button>Save my choice</button></form>`;

export const startWorld = async (mail: TestMail[], port = 0, host = "127.0.0.1") => {
  const sendAnswers: (Answer | undefined)[] = [];
  const sent: string[] = [];
  const received: { method: string; url: string; body: string }[] = [];
  const trashed = new Set<string>();
  const files = { register: registerCsv(3) };
  const profile = { emailAddress: "marisol@example.com" };
  const server = createServer(async (request, response) => {
    const { method = "", url = "" } = request;
    const body = await text(request);
    const { pathname, searchParams } = new URL(url, "http://world");
    const json = (value: unknown, code = 200) => {
      response.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(value));
    };
    const page = (content: string, code = 200) => {
      response.writeHead(code, { "content-type": "text/html" }).end(content);
    };
    received.push({ method, url, body });
    const mailbox = "/gmail/v1/users/me/messages";
    if (method === "POST" && pathname === `${mailbox}/send`) {
      const { code, body: reply } = sendAnswers.shift() ?? { code: 200, body: undefined };
      if (code === 0) return response.destroy();
      if (code !== 200) return json(reply, code);
      const raw = Buffer.from(JSON.parse(body).raw, "base64url").toString("utf8");
      const header = (name: string) => new RegExp(`^${name}: (.*)$`, "m").exec(raw)?.[1]?.trim() ?? "";
      const id = `bbbb${String(sent.length).padStart(12, "0")}`;
      sent.push(raw);
      const labels = ["SENT"];
      mail.push({
        id,
        from: "",
        subject: header("Subject"),
        at: Date.now(),
        labels,
        headers: { To: header("To") },
      });
      return json(reply ?? { id, labelIds: labels });
    }
    if (method === "GET" && pathname === "/gmail/v1/users/me/profile") return json(profile);
    if (method === "GET" && pathname === mailbox) {
      const first = Number(searchParams.get("pageToken") ?? 0);
      const size = Math.min(Number(searchParams.get("maxResults")), 2);
      const query = searchParams.get("q") ?? "";
      const [, days, words = ""] = /^in:sent newer_than:(\d+)d subject:"(.*)"$/.exec(query) ?? [];
      const since = Date.now() - Number(days) * 24 * 60 * 60_000;
      const isAsked = ({ labels, subject, at }: TestMail) =>
        !query.startsWith("in:sent ") || (labels?.includes("SENT") && subject.includes(words) && at > since);
      const visible = mail.filter((one) => !trashed.has(one.id) && isAsked(one));
      const next = first + size < visible.length ? { nextPageToken: String(first + size) } : {};
      const messages = visible.slice(first, first + size).map(({ id }) => ({ id }));
      return json({ ...(messages.length > 0 ? { messages } : {}), ...next });
    }
    const [, id = "", action] = /\/messages\/([0-9a-f]+)(\/trash)?$/.exec(pathname) ?? [];
    const message = mail.find((candidate) => candidate.id === id);
    const busy = message?.busyAnswers?.shift();
    if (busy) return json(busy.body, busy.code);
    if (message?.refused) return json({}, 403);
    if (message?.staysInInbox && method === "POST" && action) return json({ id, labelIds: ["INBOX"] });
    if (message && method === "POST" && action) {
      trashed.add(id);
      return json({ id, labelIds: ["TRASH"] });
    }
    if (message && !message.vanished && method === "GET") {
      const isFull = searchParams.get("format") === "full";
      const asked = searchParams.getAll("metadataHeaders");
      const headers = Object.entries({ From: message.from, Subject: message.subject, ...message.headers })
        .filter(([name]) => isFull || asked.includes(name.toLowerCase()))
        .map(([name, value]) => ({ name, value }));
      const content = isFull ? (message.html ?? message.body ?? "") : "";
      const payload: Payload = {
        mimeType: message.html === undefined ? "text/plain" : "text/html",
        headers,
        body: { data: Buffer.from(content).toString("base64url") },
      };
      const labelIds = message.labels ?? ["INBOX", "UNREAD"];
      return json({ id, threadId: id, internalDate: String(message.at), labelIds, payload });
    }
    if (method === "GET" && pathname === "/data_broker_registry/registry.csv")
      return response.writeHead(200, { "content-type": "text/csv" }).end(files.register);
    if (method === "POST" && pathname === "/one-click") return page("ok");
    if (method === "GET" && pathname === "/choices") return page(form);
    if (method === "POST" && pathname === "/leave") {
      const choice = new URLSearchParams(body);
      return choice.get("what") === "none"
        ? page(`<h1>You are unsubscribed</h1><p>${choice.get("email")} gets no more email from us.</p>`)
        : page("<h1>You will get less email</h1>");
    }
    page("<h1>Not found</h1>", 404);
  });
  await new Promise<void>((settle) => server.listen(port, host, settle));
  return {
    port: (server.address() as AddressInfo).port,
    received,
    trashed,
    files,
    profile,
    sent,
    sendAnswers,
    close: () => server.close(),
  };
};
