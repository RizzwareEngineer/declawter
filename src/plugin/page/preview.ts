import { readFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import type { Feature } from "../../core/feature.ts";
import { findingId } from "../../core/plan.ts";
import { openState, type Result } from "../../core/state.ts";
import type { Details, Found, Kind, Opening, Plan } from "../../core/types.ts";
import { createInbox } from "../../features/inbox.ts";
import { createPostal } from "../../features/postal.ts";
import { createSubscriptions } from "../../features/subscriptions.ts";
import { mergeDetails } from "../files.ts";
import { pageFrom } from "../limits.ts";
import { partOf } from "../split.ts";
import { createViews } from "../views.ts";
import { browserContract } from "./client.ts";

const [port = "4173", pictureFile = "node_modules/openclaw/dist/control-ui/apple-touch-icon.png"] =
  process.argv.slice(2);
const day = 24 * 60 * 60_000;
const pause = (time: number) => new Promise((settle) => setTimeout(settle, time));
const use = (site: string): Opening => ({ type: "use-site", site });
const planOf = (title: string, steps: string[], openings: Opening[], more: Partial<Plan> = {}): Plan => ({
  title,
  steps,
  openings,
  details: openings.some(({ type }) => type === "use-site") ? ["email"] : [],
  ...more,
});
const search = (kind: Kind, title: string, step: string, site: string): Feature => ({
  kind,
  title,
  scan: {
    plan: planOf(`${title} each day`, [step], [{ type: "read-site", site }]),
    find: async () => [],
  },
  remove: async () => ({ status: "done", summary: "" }),
});
const features = [
  createInbox(),
  createSubscriptions({ logins: () => [] }),
  createPostal(),
  search("settlement", "Class actions", "Read the public lists of open cases", "cases.example.org"),
  search("broker", "Data brokers", "Read the public list of brokers", "brokers.example.org"),
];

const found = (company: string, title: string, facts: Found["facts"], plan: Plan): Found => ({
  key: company,
  company,
  title,
  facts,
  plan,
  seenAt: Date.now() - day,
});
const subscription = (
  company: string,
  price: number,
  more: Found["facts"] = {},
  title = "last charged December 3",
) => {
  const site = `${company.toLowerCase().replace(/[^a-z]/g, "") || "shop"}.example.com`;
  const steps = [
    `Sign in on ${site} with your email. If it asks for a password or a code, you get the page`,
    `Cancel ${company}. You may lose access and an old price`,
    "Refuse every offer to stay: no new price, no pause, no cheaper plan",
  ];
  const yearly = Math.round(price * 1200) / 100;
  const proof = [{ subject: `Your ${company} receipt`, at: Date.now() - 20 * day }];
  const facts = { price, currency: "USD", period: "month", yearly, proof, link: `https://${site}/`, ...more };
  const plan = planOf(`Cancel ${company} on ${site}`, steps, [use(site)]);
  return found(company, `$${price} a month, ${title}`, facts, plan);
};
const sender = (company: string, emails: number) => {
  const site = `mail.${company.toLowerCase().replace(/[^a-z]/g, "") || "shop"}.example.com`;
  const messages = Array.from({ length: emails }, (_, index) => `${index}`.padStart(8, "0"));
  const request: Opening = { type: "one-request", site, path: "/u", query: "u=me%40example.com", body: "" };
  const steps = [
    `Send one unsubscribe request to ${site}`,
    `Move ${emails} emails to the trash. Gmail keeps them there for 30 days`,
  ];
  const kind = company === "Saffron Table" ? "newsletter" : "marketing";
  const facts = {
    kind,
    emails,
    subjects: ["Last chance: 40% off", "We miss you", "Your picks for the week"],
  };
  const title = `${emails} emails in 60 days, ${Math.round(emails * 0.8)} unread`;
  const plan = planOf(`Unsubscribe from ${company} and trash ${emails} emails`, steps, [
    request,
    { type: "gmail-trash", messages },
  ]);
  return found(company, title, facts, plan);
};
const complaint =
  "Hello,\n\nMy subscription to Northlight Gym was cancelled on October 2. On December 1 I was charged $49.00 again. Please refund this charge and confirm that the subscription has ended.\n\nThank you";
const home = {
  "street address": ["1 Example Street"],
  city: ["Springfield"],
  state: ["Oregon"],
  "zip code": ["00000"],
};
const letterPlan = planOf(
  "Stop paper mail from Harbor & Pine",
  [
    "Open harborpine.example.com and find how to stop mail to your postal address",
    "Send your full name, street address, city, state, zip code and email",
  ],
  [use("harborpine.example.com")],
  { details: ["full name", "street address", "city", "state", "zip code", "email"] },
);
const letter = found(
  "Harbor & Pine",
  "Catalog by post from Harbor & Pine",
  { address: "PO Box 1, Example City", number: "A 1204" },
  letterPlan,
);
const claim = planOf(
  "File a claim in the Brightwater case",
  ["Open the official claim page", "Send your name, email and address"],
  [use("brightwater.example.org")],
  {
    details: ["full name", "email", "street address"],
    start: "https://brightwater.example.org/claim?from=list",
    confirm:
      "I bought a Brightwater water filter between 2021 and 2024. The name, email and postal address that I saved in DeClawter are mine",
  },
);
const broker = planOf(
  "Remove your record from PeopleLedger",
  ["Find your record", "Send the removal form"],
  [use("peopleledger.example.net")],
  {
    details: ["full name", "email", "city", "state"],
    login: { name: "ledger", site: "peopleledger.example.net" },
  },
);
const registered = Array.from({ length: 100 }, (_, at) => `Sample Broker ${at + 1}`);
const addresses = registered.map((_, at) => `privacy@broker${at + 1}.example.com`);
const deletion =
  "Subject: Request to delete my personal data\n\nHello,\n\nPlease delete all personal data that you hold about me.\n\nName: {{full name}}\nEmail: {{email}}\nState: {{state}}\n\nThank you";
const ask = planOf(
  "Ask 100 data brokers to delete your data",
  [
    "Look in your sent mail who got this request in the last 300 days, and leave them out",
    "Send the email shown here from your Gmail to each of the 100 addresses shown here",
  ],
  [{ type: "gmail-read" }, { type: "gmail-send", to: addresses }],
  { details: ["full name", "email", "state"] },
);
const full: Partial<Record<Kind, Found[]>> = {
  subscription: [
    subscription("Northlight Gym", 49, { complaint }, "charged again on December 1, after you cancelled"),
    subscription("Fernwood Cloud", 19.99, { priceBefore: 14.99 }, "up from $14.99, last charged December 3"),
    subscription("Papertrail News", 17),
    subscription("Lumen Streaming", 15.49, { trialEnds: Date.now() + 3 * day }, "once the trial ends"),
    subscription("Otter Audio", 10.99),
    subscription("Kiteworks Fonts", 8),
  ],
  settlement: [
    found(
      "Brightwater Filters",
      "Up to $60 for each buyer, no proof needed, claim by January 5",
      {
        deadline: Date.now() + 13 * day,
        question: "Did you buy a Brightwater water filter between 2021 and 2024?",
        reach: "wide",
        sources: ["cases.example.org", "claims.example.com"],
        caseUrl: "https://cases.example.org/brightwater",
      },
      claim,
    ),
    found(
      "Pinecrest Hospital Data Breach",
      "Up to $450, proof needed for more than $50, claim by February 11",
      {
        deadline: Date.now() + 50 * day,
        question: "Did Pinecrest Hospital write to you about its data breach in 2024?",
        reach: "narrow",
        sources: ["claims.example.com"],
        caseUrl: "https://claims.example.com/pinecrest",
      },
      { ...claim, title: "File a claim in the Pinecrest case" },
    ),
  ],
  broker: [
    found("PeopleLedger", "Shows your name, city and relatives to anyone", {}, broker),
    found(
      "Data brokers 1 to 100",
      `Ask ${registered.slice(0, 3).join(", ")} and 97 more to delete your data`,
      { brokers: registered.map((name, at) => `${name} (${addresses[at]})`), letter: deletion },
      ask,
    ),
  ],
  inbox: [
    ["Marigold Home", 61],
    ["Trailhead Outfitters", 48],
    ["Cobalt Travel", 37],
    ["Juniper & Rye", 22],
    ["Saffron Table", 14],
    ["Atlas Eyewear", 9],
  ].map(([company, emails]) => sender(String(company), Number(emails))),
};
const odd = [
  sender("מכון הדוגמה 🎉", 12),
  { ...sender("Long", 5), title: "A very long title that goes on ".repeat(7).slice(0, 200) },
];
const past = [
  "Quill Box",
  "Sundial Deals",
  "Mapleway Rewards",
  "Pixel Pantry",
  "Rosewater Beauty",
  "Beacon Loans",
  "Tidepool Toys",
].map((company) => sender(company, 20));
const results: Record<string, Result> = {
  "Otter Audio": { status: "failed", summary: "The page did not confirm the cancellation" },
  "Papertrail News": {
    status: "needs-person",
    summary: "It sent a code to your phone",
    steps: [
      {
        reason: "Type the code from your phone and confirm the cancellation",
        link: "https://papertrailnews.example.com/cancel",
      },
    ],
  },
};

const createWorld = (scene: string) => {
  const state = openState(":memory:");
  const pages = new Set<ServerResponse>();
  const changed = () => {
    for (const page of pages) page.write("data: {}\n\n");
  };
  let details: Details =
    scene === "first"
      ? {}
      : { email: ["me@example.com"], "full name": ["Alex Example"], ...(scene === "empty" ? {} : home) };
  const finish = (id: string, result: Result) => {
    const { plan } = state.job(id);
    const at = Date.now();
    const sites = plan.openings.map((opening) => ("site" in opening ? opening.site : "gmail.googleapis.com"));
    const allowed = sites.flatMap((site, place) =>
      Array.from({ length: 5 + place * 9 }, (_, index) => ({
        at: at - 900 * index - place,
        verdict: "allowed" as const,
        method: index % 4 ? "GET" : "POST",
        target: `${site}/${["", "account", "account/plan", "style.css"][index % 4]}`,
        reason: "",
      })),
    );
    const blocked = plan.openings.some(({ type }) => type === "use-site")
      ? ["metrics.example.net/collect", "ads.example.net/pixel"].map((target, index) => ({
          at: at - 500 * index,
          verdict: "blocked" as const,
          method: "POST",
          target,
          reason: index ? "It held a personal detail that you did not approve" : "The site is not approved",
        }))
      : [];
    state.addActivity(id, [...allowed, ...blocked]);
    const proof = plan.openings.length > 0 ? { prover: "within_boundary", closed: true } : {};
    state.finish(id, { quietDays: 90, ...result, proof });
  };
  const record = (kind: Kind, items: Found[]) => state.record(kind, items);
  const approve = (kind: Kind, items: Found[]) => {
    for (const { key, plan } of items)
      state.approve(findingId(kind, key), viewOf(kind, key), plan.confirm !== undefined);
  };
  const views = createViews({
    state,
    features,
    details: () => details,
    hasPicture: (id) => state.job(id).findingId !== null && state.job(id).status !== "running",
  });
  const viewOf = (kind: Kind, key: string) =>
    views.findings().find(({ id }) => id === findingId(kind, key))?.plan.hash ?? "";
  const drain = (result: (company: string) => Result) => {
    for (let job = state.claim(99); job; job = state.claim(99))
      finish(job.id, result(job.findingId ? state.finding(job.findingId).company : ""));
  };
  if (scene !== "first") {
    for (const { kind, scan } of features) {
      if (!scan || (scene === "full" && kind === "broker")) continue;
      state.approveScan(
        kind,
        scan.plan,
        views.overview().searches.find((one) => one.kind === kind)?.plan.hash ?? "",
      );
      state.startScan(kind, scan.plan);
    }
    for (let job = state.claim(99); job; job = state.claim(99))
      finish(job.id, {
        status: "done",
        summary: `Found ${scene === "empty" ? 0 : (full[job.kind]?.length ?? 0)}`,
      });
    const old = subscription("Velvet Radio", 9.99);
    record("subscription", [old]);
    record("inbox", past);
    approve("subscription", [old]);
    approve("inbox", past);
    drain((company) => ({
      status: "done",
      summary:
        company === "Velvet Radio"
          ? "Cancelled. Access ends January 3"
          : `${company} accepted the unsubscribe request`,
    }));
  }
  if (scene === "full" || scene === "many")
    for (const [kind, items] of Object.entries(full)) record(kind as Kind, items);
  if (scene === "many")
    record("inbox", [
      ...odd,
      ...Array.from({ length: 290 }, (_, index) => sender(`Sender ${index + 1}`, 1 + (index % 40))),
    ]);
  if (scene === "full") {
    approve("subscription", full.subscription?.slice(2, 3) ?? []);
    drain((company) => results[company] ?? { status: "done", summary: "" });
  }
  const work = async () => {
    for (let job = state.claim(3); job; job = state.claim(3)) {
      const { id, findingId: subject } = job;
      changed();
      const company = subject ? state.finding(subject).company : "";
      void pause(1500 + Math.random() * 1500).then(() => {
        finish(
          id,
          results[company] ?? { status: "done", summary: subject ? "The page confirms it" : "Found 0" },
        );
        changed();
        return work();
      });
    }
  };
  const answers: Record<string, (input: never) => unknown> = {
    overview: views.overview,
    findings: ({ from }: { from: number }) => pageFrom(views.findings(), from),
    steps: ({ from }: { from: number }) => pageFrom(views.steps(), from),
    jobs: ({ from }: { from: number }) => pageFrom(views.jobs(), from),
    activity: ({ jobId, from }: { jobId: string; from: number }) => pageFrom(views.activity(jobId), from),
    picture: ({ part }: { part: number }) => {
      const { text: png, parts } = partOf(readFileSync(pictureFile).toString("base64"), part);
      return { png, parts };
    },
    approve: ({ items }: { items: { id: string; hash: string; confirmed: boolean }[] }) => {
      const refused = items.flatMap(({ id, hash, confirmed }) => {
        try {
          if (state.finding(id).company === "Kiteworks Fonts")
            record("subscription", [subscription("Kiteworks Fonts", 9, {}, "a new price")]);
          state.approve(id, hash, confirmed);
          return [];
        } catch (problem) {
          return [{ id, reason: (problem as Error).message }];
        }
      });
      return { refused };
    },
    "approve-search": ({ kind, hash }: { kind: Kind; hash: string }) => {
      const plan = features.find((feature) => feature.kind === kind)?.scan?.plan;
      if (plan) state.approveScan(kind, plan, hash);
      if (plan) state.startScan(kind, plan);
    },
    search: ({ kind }: { kind: Kind }) =>
      features.flatMap((one) =>
        one.kind === kind && one.scan ? [state.startScan(kind, one.scan.plan)] : [],
      ),
    dismiss: ({ id }: { id: string }) => state.dismiss(id),
    restore: ({ id }: { id: string }) => state.restore(id),
    "finish-step": ({ id }: { id: string }) => state.finishStep(id),
    "save-details": ({ details: more }: { details: Details }) => {
      details = mergeDetails(details, more);
    },
    "read-letter": async () => {
      await pause(2500);
      record("postal", [letter]);
      return { id: findingId("postal", letter.key) };
    },
  };
  const answer = async (action: string, input: unknown) => {
    try {
      const result = (await answers[action]?.(input as never)) ?? {};
      if (browserContract.operations[action as "approve"]?.kind === "action") void work().then(changed);
      return { ok: true, result };
    } catch (problem) {
      return { ok: false, error: (problem as Error).message };
    }
  };
  return { pages, answer };
};

const light =
  "--bg:#faf9f7;--bg-elevated:#fff;--text-strong:#211e1a;--muted:#6e6960;--border-strong:#d6d0c5;--accent:#bd4531;--accent-foreground:#fff;--card:#fff;--text:#403c35;--border:#e8e4dc;--secondary:#f4f1ec;--bg-hover:#efebe4;--primary:#bd4531;--primary-foreground:#fff";
const dark =
  "--bg:#0e1015;--bg-elevated:#191c24;--text-strong:#f4f4f5;--muted:#8b8b94;--border-strong:#2e3040;--accent:#ff5c5c;--accent-foreground:#0e1015;--card:#161920;--text:#bcbcc0;--border:#1e2028;--secondary:#1c1f28;--bg-hover:#1f2330;--primary:#d13c3c;--primary-foreground:#fff";
const shell = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Preview</title><link rel="stylesheet" href="/fonts/instrument-sans.css"><style>:root{${light};--font-body:"Instrument Sans",sans-serif;color-scheme:light}:root.dark{${dark};color-scheme:dark}body{margin:0;padding:16px 20px 32px;background:var(--bg)}dialog{width:min(760px,calc(100vw - 24px));padding:0;border:1px solid var(--border-strong);border-radius:14px;background:var(--bg-elevated)}dialog::backdrop{background:#0008}#toast{position:fixed;top:16px;right:16px;padding:12px 16px;border-radius:8px;background:var(--text-strong);color:var(--bg);font:14px var(--font-body)}#toast:empty{display:none}</style><main></main><div id="toast" role="status"></div><script type="module">
import plugin from "/page.js";
const scene = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", scene.get("theme") === "dark");
const signal = new AbortController().signal, listeners = new Set(), events = new Set(), connection = { connected: true };
const world = scene.get("state") + Math.random();
new EventSource("/events?world=" + world).onmessage = () => events.forEach((tell) => tell({}));
window.connect = (connected) => { connection.connected = connected; listeners.forEach((tell) => tell()); };
const host = { pluginId: plugin.id, signal, connection,
  request: async (_method, { actionId, payload }) => (await fetch("/request?world=" + world, { method: "POST", body: JSON.stringify([actionId, payload]) })).json(),
  onEvent: (_name, tell) => (events.add(tell), () => events.delete(tell)),
  subscribe: (tell) => (listeners.add(tell), () => listeners.delete(tell)),
  components: { mountDialog: (container, { label, content, onCancel }) => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", label); dialog.append(content); container.append(dialog);
    dialog.oncancel = (event) => { event.preventDefault(); onCancel(); }; dialog.showModal();
    return { update() {}, dispose: () => { dialog.close(); dialog.remove(); } }; } },
  ui: { registerNavigation: () => () => {}, showToast: ({ message }) => { toast.textContent = message; setTimeout(() => (toast.textContent = ""), 4000); },
    registerPage: ({ mount }) => mount(document.querySelector("main"), { host, signal, presented: true, props: {} }) } };
plugin.activate(host);
</script></html>`;

const bundle = async () =>
  (
    await build({
      entryPoints: [fileURLToPath(new URL("index.ts", import.meta.url))],
      bundle: true,
      format: "esm",
      write: false,
    })
  ).outputFiles[0]?.text;
const worlds = new Map<string, ReturnType<typeof createWorld>>();
createServer(async (request, response) => {
  const url = new URL(request.url ?? "", "http://preview");
  const key = url.searchParams.get("world") ?? "";
  if (key && !worlds.has(key)) worlds.set(key, createWorld(/^[a-z]+/.exec(key)?.[0] ?? "full"));
  const world = worlds.get(key);
  const send = (type: string, body: unknown) => response.writeHead(200, { "content-type": type }).end(body);
  if (url.pathname === "/page.js") return send("text/javascript", await bundle());
  if (/^\/fonts\/[a-z-]+\.(css|woff2)$/.test(url.pathname))
    return send(
      url.pathname.endsWith("css") ? "text/css" : "font/woff2",
      readFileSync(`node_modules/openclaw/dist/control-ui${url.pathname}`),
    );
  if (url.pathname === "/events")
    return world?.pages.add(response.writeHead(200, { "content-type": "text/event-stream" }));
  if (url.pathname === "/request")
    return send(
      "application/json",
      JSON.stringify(await world?.answer(...(JSON.parse(await text(request)) as [string, unknown]))),
    );
  send("text/html", shell);
}).listen(Number(port), () =>
  console.log(`http://localhost:${port}/?state=full (or first, empty, many; add &theme=dark)`),
);
