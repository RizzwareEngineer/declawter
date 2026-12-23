import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";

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
};
type Payload = { mimeType: string; headers: { name: string; value: string }[]; body: { data: string } };

const form = `<!doctype html><title>Email choices</title><h1>Email choices</h1>
<form method="post" action="/leave"><label>Your email <input name="email" type="email" required></label>
<label><input type="radio" name="what" value="less" checked> Send me less</label>
<label><input type="radio" name="what" value="none"> Send me nothing</label>
<button>Save my choice</button></form>`;

export const startWorld = async (mail: TestMail[], port = 0, host = "127.0.0.1") => {
  const received: { method: string; url: string; body: string }[] = [];
  const trashed = new Set<string>();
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
    if (method === "GET" && pathname === mailbox) {
      const first = Number(searchParams.get("pageToken") ?? 0);
      const size = Math.min(Number(searchParams.get("maxResults")), 2);
      const visible = mail.filter(({ id }) => !trashed.has(id));
      const next = first + size < visible.length ? { nextPageToken: String(first + size) } : {};
      return json({ messages: visible.slice(first, first + size).map(({ id }) => ({ id })), ...next });
    }
    const [, id = "", action] = /\/messages\/([0-9a-f]+)(\/trash)?$/.exec(pathname) ?? [];
    const message = mail.find((candidate) => candidate.id === id);
    if (message && method === "POST" && action) {
      trashed.add(id);
      return json({ id, labelIds: ["TRASH"] });
    }
    if (message && !message.vanished && method === "GET") {
      const headers = Object.entries({ From: message.from, Subject: message.subject, ...message.headers });
      const payload: Payload = {
        mimeType: message.html === undefined ? "text/plain" : "text/html",
        headers: headers.map(([name, value]) => ({ name, value })),
        body: { data: Buffer.from(message.html ?? message.body ?? "").toString("base64url") },
      };
      const labelIds = message.labels ?? ["INBOX", "UNREAD"];
      return json({ id, threadId: id, internalDate: String(message.at), labelIds, payload });
    }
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
    close: () => server.close(),
  };
};
