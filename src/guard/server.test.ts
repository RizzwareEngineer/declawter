import assert from "node:assert/strict";
import { once } from "node:events";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { type ClientDuplexStream, credentials, type ServiceError, status } from "@grpc/grpc-js";
import { networkFor } from "../openshell/policy.ts";
import { contract } from "./contract.ts";
import { startGuard } from "./server.ts";

type Answer = Record<string, unknown> & {
  deny?: { diagnostics: { reason_code: string; findings?: { type: string; label: string }[] } };
  preflight_result?: { continue_without_body?: object; inspect?: { whole_body: { max_body_bytes: number } } };
  whole_body_result?: { unchanged?: object };
};
type Exchange = ClientDuplexStream<object, Answer>;

const email = "marisol.tenley@example.com";
const person = { "full name": "Marisol Tenley", email, phone: "555-013-4467" };
const toValue = (item: unknown): object => {
  if (Array.isArray(item)) return { listValue: { values: item.map((stringValue) => ({ stringValue })) } };
  if (item && typeof item === "object") return { structValue: struct(item as Record<string, unknown>) };
  return { stringValue: item };
};
const struct = (value: Record<string, unknown>) => ({
  fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toValue(item)])),
});

const setUp = async (t: TestContext, details: object | null = person) => {
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  const folder = mkdtempSync(join(tmpdir(), "declawter-guard-"));
  const detailsFile = join(folder, "details.json");
  const write = (content: string) => {
    writeFileSync(detailsFile, content);
    chmodSync(detailsFile, 0o600);
  };
  if (details) write(JSON.stringify(details));
  const guard = await startGuard({ port: 0, host: "127.0.0.1", detailsFile });
  const address = `127.0.0.1:${guard.port}`;
  const service = new contract.SupervisorMiddleware(address, credentials.createInsecure());
  const hooks = new contract.HttpHooks(address, credentials.createInsecure());
  t.after(() => {
    service.close();
    hooks.close();
    guard.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const ask = (method: string, message: object) =>
    new Promise<Record<string, unknown>>((settle, fail) => {
      type Call = (message: object, done: (error: ServiceError | null, answer?: Answer) => void) => void;
      (service as unknown as Record<string, Call>)[method]?.call(service, message, (error, answer) =>
        error ? fail(error) : settle(answer ?? {}),
      );
    });
  const start = (client: object, method: string) =>
    (client as Record<string, () => Exchange>)[method]?.call(client) as Exchange;
  const openSession = () => start(service, "EvaluateWebSocketSession");
  const open = () => {
    const stream = start(hooks, "EvaluateHttpRequestHook");
    const waiting: ((answer: Answer | undefined) => void)[] = [];
    const ready: (Answer | undefined)[] = [];
    const push = (answer: Answer | undefined) => {
      const next = waiting.shift();
      if (next) next(answer);
      else ready.push(answer);
    };
    stream.on("data", push);
    stream.on("error", () => push(undefined));
    stream.on("end", () => push(undefined));
    const answer = () =>
      ready.length > 0
        ? Promise.resolve(ready.shift())
        : new Promise<Answer | undefined>((settle, fail) => {
            const late = setTimeout(() => fail(new Error("The guard gave no answer in 5 seconds")), 5000);
            waiting.push((given) => {
              clearTimeout(late);
              settle(given);
            });
          });
    return { stream, answer };
  };
  return { ask, open, openSession, lines, write };
};

type Sent = {
  scheme?: string;
  limit?: number;
  allow?: string[];
  method?: string;
  host?: string;
  path?: string;
  query?: string;
  headers?: { name: string; value: string }[];
  declared?: number | null;
  modes?: string[];
  config?: object;
};
const preflight = (sent: Sent) => ({
  preflight: {
    request: {
      target: {
        scheme: sent.scheme ?? "https",
        host: sent.host ?? "shop.example.com",
        port: 443,
        method: sent.method ?? "POST",
        path: sent.path ?? "/form",
        query: sent.query ?? "",
      },
      headers: sent.headers ?? [],
    },
    config: sent.config ?? struct({ allow: sent.allow ?? [] }),
    permitted_body_modes: sent.modes ?? ["HTTP_BODY_MODE_WHOLE_BODY", "HTTP_BODY_MODE_DUPLEX"],
    limits: { max_whole_body_bytes: sent.limit ?? 262144 },
    ...(sent.declared === null ? {} : { declared_body_bytes: sent.declared ?? 0 }),
  },
});
const code = (answer: Answer | undefined) => answer?.deny?.diagnostics.reason_code;
const labels = (answer: Answer | undefined) =>
  answer?.deny?.diagnostics.findings?.map((finding) => finding.label);

type Guard = Awaited<ReturnType<typeof setUp>>;
const sendHead = async ({ open }: Guard, sent: Sent) => {
  const { stream, answer } = open();
  stream.write(preflight(sent));
  const first = await answer();
  stream.end();
  return first;
};
const sendBody = async ({ open }: Guard, sent: Sent, data: string | Buffer, trailers: object[] = []) => {
  const { stream, answer } = open();
  stream.write(preflight({ declared: Buffer.byteLength(data), ...sent }));
  assert.equal((await answer())?.preflight_result?.inspect?.whole_body.max_body_bytes, 262144);
  stream.write({ begin: {} });
  stream.write({ whole_body: { data: Buffer.from(data), trailers } });
  const verdict = await answer();
  stream.end();
  return verdict;
};

test("the guard describes itself as OpenShell expects", async (t) => {
  const { ask } = await setUp(t);
  const manifest = (await ask("Describe", {})) as Record<string, unknown> & { extension: object };
  assert.equal(manifest.name, "declawter-guard");
  assert.deepEqual(manifest.bindings, [
    {
      operation: "SUPERVISOR_MIDDLEWARE_OPERATION_HTTP_REQUEST",
      phase: "SUPERVISOR_MIDDLEWARE_PHASE_PRE_CREDENTIALS",
      max_payload_bytes: 262144,
    },
  ]);
  const { implementation_version, ...extension } = manifest.extension as Record<string, unknown>;
  assert.equal(implementation_version, manifest.service_version);
  assert.match(String(implementation_version), /^\d+\.\d+\.\d+$/);
  assert.deepEqual(extension, {
    protocol_version: { major: 1, minor: 0 },
    implementation_name: "declawter/guard",
    supported_capabilities: [
      "openshell.supervisor-middleware.contract",
      "openshell.supervisor-middleware.http-hooks",
    ],
    required_capabilities: ["openshell.supervisor-middleware.http-hooks"],
  });
});

test("only a config with known detail names is valid", async (t) => {
  const { ask } = await setUp(t);
  const valid = async (config?: object) =>
    (await ask("ValidateConfig", { config })) as Record<string, unknown>;
  for (const allow of [[], ["email", "full name"]])
    assert.equal((await valid(struct({ allow }))).valid, true, String(allow));
  const only = { path: "/u", query: "", body: "" };
  assert.equal((await valid(struct({ allow: [], only }))).valid, true);
  for (const config of [
    undefined,
    struct({}),
    struct({ allow: "email" }),
    struct({ allow: ["nickname"] }),
    struct({ allow: ["email"], also: "x" }),
    struct({ allow: [], only: {} }),
    struct({ allow: [], only: "/u" }),
    struct({ allow: [], only: { path: "/u", query: "" } }),
    struct({ allow: [], only: { ...only, also: "x" } }),
    { fields: { allow: { listValue: { values: [{ numberValue: 1 }] } } } },
  ]) {
    const answer = await valid(config);
    assert.ok(!answer.valid, JSON.stringify(config));
    assert.ok(answer.reason, JSON.stringify(config));
  }
});

test("the older request call is not implemented, and a WebSocket session ends", async (t) => {
  const { ask, openSession } = await setUp(t);
  await assert.rejects(ask("EvaluateHttpRequest", {}), { code: status.UNIMPLEMENTED });
  const session = openSession();
  session.resume();
  await once(session, "end");
});

test("an allowed detail passes and another one is denied", async (t) => {
  const guard = await setUp(t);
  assert.ok((await sendBody(guard, { allow: ["email"] }, `email=${email}`))?.whole_body_result?.unchanged);
  const denied = await sendBody(guard, { allow: ["email"] }, `email=${email}&phone=5550134467`);
  assert.equal(code(denied), "personal_data");
  assert.deepEqual(denied?.deny?.diagnostics.findings, [
    { type: "declawter.personal_data", label: "phone", count: 1, confidence: "high", severity: "high" },
  ]);
  assert.ok((await sendHead(guard, { path: "/clean" }))?.preflight_result?.continue_without_body);
  for (const sent of [
    { query: `e=${email}` },
    { path: `/u/${email}` },
    { headers: [{ name: "referer", value: `https://a.example.com/?e=${email}` }] },
  ])
    assert.deepEqual(labels(await sendHead(guard, sent)), ["email"]);
});

test("a body is read on GET, without a declared length and with its trailers", async (t) => {
  const guard = await setUp(t);
  assert.equal(code(await sendBody(guard, { method: "GET", declared: null }, email)), "personal_data");
  assert.equal(code(await sendBody(guard, {}, "x", [{ name: "x-end", value: email }])), "personal_data");
});

test("a name in the query and a city in the body are judged together", async (t) => {
  const guard = await setUp(t, { ...person, city: "Springfield" });
  const sent = { allow: ["full name"], query: "q=Marisol+Tenley" };
  assert.deepEqual(labels(await sendBody(guard, sent, "city=Springfield")), ["city"]);
  const inHeader = { allow: ["full name"], headers: [{ name: "x-note", value: "Marisol Tenley" }] };
  assert.deepEqual(labels(await sendBody(guard, inHeader, "city=Springfield")), ["city"]);
});

test("a request that the guard can't read is denied", async (t) => {
  const guard = await setUp(t);
  for (const data of [Buffer.from([0xff, 0xfe]), Buffer.from("a\0b")])
    assert.equal(code(await sendBody(guard, {}, data)), "cannot_inspect");
  let escaped = "a b";
  for (let level = 0; level < 6; level += 1) escaped = encodeURIComponent(escaped);
  assert.equal(code(await sendBody(guard, {}, escaped)), "cannot_inspect");
  assert.equal(code(await sendHead(guard, { query: escaped })), "cannot_inspect");
  for (const sent of [
    { declared: 262145 },
    { declared: 5, modes: [] },
    { declared: null, modes: ["HTTP_BODY_MODE_DUPLEX"] },
    { declared: 5, headers: [{ name: "content-encoding", value: "gzip" }] },
    { method: "GET", headers: [{ name: "sec-websocket-key", value: "x" }] },
    { config: struct({ allow: ["nickname"] }) },
  ])
    assert.equal(code(await sendHead(guard, sent)), "cannot_inspect", JSON.stringify(sent));
});

test("without known details, every request is denied until the file holds one", async (t) => {
  for (const details of [null, {}]) {
    const guard = await setUp(t, details);
    for (const sent of [
      {},
      { method: "GET", path: "/" },
      { query: "a=1" },
      { declared: 1 },
      { declared: null },
    ])
      assert.equal(code(await sendHead(guard, sent)), "cannot_inspect", JSON.stringify(sent));
    guard.write("not JSON");
    assert.equal(code(await sendHead(guard, {})), "cannot_inspect");
    guard.write(JSON.stringify(person));
    assert.ok((await sendHead(guard, { query: "a=1" }))?.preflight_result?.continue_without_body);
  }
});

test("a WebSocket is denied by its scheme and by its headers", async (t) => {
  const guard = await setUp(t);
  for (const sent of [
    { scheme: "ws" },
    { scheme: "wss" },
    { scheme: "WSS" },
    { headers: [{ name: "Sec-WebSocket-Key", value: "x" }] },
  ])
    assert.equal(code(await sendHead(guard, { method: "GET", ...sent })), "cannot_inspect");
  assert.ok((await sendHead(guard, { scheme: "http" }))?.preflight_result?.continue_without_body);
});

test("the body limit is the smaller one of the offered limit and our own", async (t) => {
  const guard = await setUp(t);
  for (const [limit, expected] of [
    [1000, 1000],
    [4_194_304, 262_144],
  ] as const) {
    const answer = await sendHead(guard, { declared: 5, limit });
    assert.equal(answer?.preflight_result?.inspect?.whole_body.max_body_bytes, expected);
  }
});

test("a cookie and an authorization header with a detail are denied", async (t) => {
  const guard = await setUp(t);
  for (const header of [
    { name: "cookie", value: `id=1; mail=${email}` },
    { name: "authorization", value: `Basic ${Buffer.from(`${email}:x`).toString("base64")}` },
  ])
    assert.deepEqual(labels(await sendHead(guard, { headers: [header] })), ["email"], header.name);
});

test("two streams at once don't mix", async (t) => {
  const { open } = await setUp(t);
  const [first, second] = [open(), open()];
  first.stream.write(preflight({ allow: ["email"], declared: 30 }));
  second.stream.write(preflight({ allow: ["phone"], declared: 30 }));
  await Promise.all([first.answer(), second.answer()]);
  for (const { stream } of [second, first]) stream.write({ whole_body: { data: Buffer.from(`e=${email}`) } });
  assert.ok((await first.answer())?.whole_body_result?.unchanged);
  assert.deepEqual(labels(await second.answer()), ["email"]);
  first.stream.end();
  second.stream.end();
});

test("a stream out of order is denied, and one that is cancelled leaves the guard working", async (t) => {
  const guard = await setUp(t);
  const early = guard.open();
  early.stream.write({ whole_body: { data: Buffer.from("x") } });
  assert.equal(code(await early.answer()), "cannot_inspect");

  const begun = guard.open();
  begun.stream.write({ begin: {} });
  assert.equal(code(await begun.answer()), "cannot_inspect");

  const second = guard.open();
  second.stream.write(preflight({ declared: 5 }));
  await second.answer();
  const lines = guard.lines.length;
  second.stream.write({ whole_body: { data: Buffer.from("x") } });
  second.stream.write({ whole_body: { data: Buffer.from(email) } });
  assert.ok((await second.answer())?.whole_body_result?.unchanged);
  assert.equal(await second.answer(), undefined);
  assert.equal(guard.lines.length, lines + 1);

  const twice = guard.open();
  twice.stream.write(preflight({ declared: 5 }));
  await twice.answer();
  twice.stream.write(preflight({ declared: 5 }));
  assert.equal(code(await twice.answer()), "cannot_inspect");

  const short = guard.open();
  short.stream.write(preflight({ declared: 5 }));
  await short.answer();
  short.stream.end();
  assert.equal(code(await short.answer()), "cannot_inspect");

  const cancelled = guard.open();
  cancelled.stream.write(preflight({ declared: 5 }));
  await cancelled.answer();
  cancelled.stream.cancel();
  assert.equal(await cancelled.answer(), undefined);

  const ended = guard.open();
  ended.stream.write(preflight({ declared: 5 }));
  await ended.answer();
  ended.stream.write({ session_end: { reason: "MIDDLEWARE_SESSION_END_REASON_CANCELLATION" } });
  assert.equal(await ended.answer(), undefined);

  assert.ok((await sendHead(guard, {}))?.preflight_result?.continue_without_body);
});

test("the log names the detail and never holds a value, a path or a query", async (t) => {
  const guard = await setUp(t);
  await sendHead(guard, { path: "/secret-path", query: `secret-query=${email}` });
  await sendHead(guard, { host: "marisol-tenley.shop.example.com", method: "MARISOL" });
  await sendBody(guard, { allow: ["email"] }, `email=${email}`);
  assert.deepEqual(
    guard.lines.map((line) => JSON.parse(line)),
    [
      { method: "POST", host: "shop.example.com", verdict: "personal_data", details: ["email"] },
      { method: "other", host: "withheld", verdict: "personal_data", details: ["full name"] },
      { method: "POST", host: "shop.example.com", verdict: "pass", details: [] },
    ],
  );
});

const link = { path: "/u/a@b", query: `who=${email}&t=1`, body: "List-Unsubscribe=One-Click" };
const exact = { path: "/u/a%40b", query: link.query, config: struct({ allow: [], only: link }) };

test("the one approved request passes, also when its link holds the address of the person", async (t) => {
  const guard = await setUp(t);
  assert.ok((await sendBody(guard, exact, link.body))?.whole_body_result?.unchanged);
  assert.ok((await sendBody(guard, { ...exact, path: link.path }, link.body))?.whole_body_result);
  const withoutDetails = await setUp(t, null);
  assert.ok((await sendBody(withoutDetails, exact, link.body))?.whole_body_result?.unchanged);
  const bodiless = { ...exact, config: struct({ allow: [], only: { ...link, body: "" } }) };
  assert.ok((await sendHead(guard, bodiless))?.preflight_result?.continue_without_body);
});

test("a request that differs in any part from the approved one is denied", async (t) => {
  const guard = await setUp(t);
  const heads: Sent[] = [
    { path: "/u/a@c" },
    { path: "/u/a%2540b" },
    { path: "/u/%" },
    { path: "/u%2Fa@b" },
    { path: "/u/./a@b" },
    { query: "" },
    { query: `${link.query}&more=1` },
    { query: link.query.replace("t=1", "t=2") },
    { query: link.query.replace("@", "%40") },
    { method: "PUT" },
  ];
  for (const change of heads) {
    const denied = await sendHead(guard, { ...exact, declared: 26, ...change });
    assert.equal(code(denied), "another_request", JSON.stringify(change));
  }
  assert.equal(code(await sendHead(guard, exact)), "another_request");
  for (const body of [
    "",
    `${link.body}&phone=1`,
    `${link.body}\n`,
    ` ${link.body}`,
    "list-unsubscribe=one-click",
  ]) {
    const denied = await sendBody(guard, { ...exact, declared: null }, body);
    assert.equal(code(denied), "another_request", body);
  }
});

test("the approved path is compared in one form", async (t) => {
  const guard = await setUp(t);
  const send = (approved: string, path: string) => {
    const opening = {
      type: "one-request",
      site: "www.example.com",
      path: approved,
      query: "",
      body: "",
    } as const;
    const { network_middlewares } = networkFor({ openings: [opening], details: [] });
    const config = struct({ ...network_middlewares["personal-details-1"]?.config });
    return sendHead(guard, { path, config });
  };
  for (const [approved, path] of [
    ["/a%2541", "/a%2541"],
    ["/a%41", "/aA"],
    ["/aA", "/a%41"],
    ["/caf%C3%A9", "/caf%c3%a9"],
  ] as const)
    assert.ok((await send(approved, path))?.preflight_result, `${approved} ${path}`);
  for (const [approved, path] of [
    ["/a%2541", "/a%41"],
    ["/a%2541", "/aA"],
    ["/a%41", "/a%2541"],
    ["/a/b", "/a%2Fb"],
    ["/a/b", "/a%2fb"],
    ["/a%252Fb", "/a%2Fb"],
    ["/a%252Fb", "/a/b"],
  ] as const)
    assert.equal(code(await send(approved, path)), "another_request", `${approved} ${path}`);
});

test("the approved body is not searched for personal details", async (t) => {
  const guard = await setUp(t);
  const body = `email=${email}&phone=5550134467`;
  const config = struct({ allow: [], only: { ...link, body } });
  assert.ok((await sendBody(guard, { ...exact, config }, body))?.whole_body_result?.unchanged);
});

test("the headers of the approved request are still searched for personal details", async (t) => {
  const guard = await setUp(t);
  const headers = [{ name: "x-note", value: email }];
  assert.equal(code(await sendHead(guard, { ...exact, declared: 26, headers })), "personal_data");
  const denied = await sendBody(guard, exact, link.body, headers);
  assert.equal(code(denied), "personal_data");
});
