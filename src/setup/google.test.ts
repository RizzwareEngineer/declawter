import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { mailScope, readClient, signIn } from "./google.ts";

const client = { id: "the-client", secret: "the-client-secret" };

const google = async (t: TestContext, answer: { status?: number; body: unknown }) => {
  const asked: URLSearchParams[] = [];
  const server = createServer(async (request, reply) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    asked.push(new URLSearchParams(body));
    reply
      .writeHead(answer.status ?? 200, { "content-type": "application/json" })
      .end(JSON.stringify(answer.body));
  });
  await new Promise<void>((settle) => server.listen(0, "127.0.0.1", settle));
  t.after(() => server.close());
  const token = `http://127.0.0.1:${(server.address() as AddressInfo).port}/token`;
  return { asked, places: { signIn: "https://accounts.example.com/auth", token } };
};

const start = (places: { signIn: string; token: string }, timeoutMs?: number) => {
  let show: (address: string) => void = () => undefined;
  const shown = new Promise<string>((settle) => {
    show = settle;
  });
  const token = signIn({ client, places, show, ...(timeoutMs ? { timeoutMs } : {}) });
  token.catch(() => undefined);
  return { shown: shown.then((address) => new URL(address)), token };
};

const reach = (host: string, port: string) =>
  new Promise<void>((settle, fail) => {
    const socket = connect({ host, port: Number(port), timeout: 1000 });
    const end = (how: () => void) => () => {
      socket.destroy();
      how();
    };
    socket.on("connect", end(settle));
    for (const event of ["error", "timeout"])
      socket.on(
        event,
        end(() => fail(new Error("closed"))),
      );
  });

const comeBack = (address: URL, answer: Record<string, string>) => {
  const back = new URL(address.searchParams.get("redirect_uri") ?? "");
  back.search = new URLSearchParams({ state: address.searchParams.get("state") ?? "", ...answer }).toString();
  return fetch(back);
};

test("the sign-in asks for Gmail once and gives the lasting token", async (t) => {
  const { asked, places } = await google(t, { body: { refresh_token: "lasting", scope: mailScope } });
  const { shown, token } = start(places);
  const address = await shown;
  assert.equal(address.searchParams.get("scope"), mailScope);
  assert.equal(address.searchParams.get("access_type"), "offline");
  assert.equal(address.searchParams.get("code_challenge_method"), "S256");
  assert.doesNotMatch(address.href, /the-client-secret/);
  const page = await comeBack(address, { code: "one-time" });
  assert.match(await page.text(), /can read your mail now/);
  assert.equal(await token, "lasting");
  assert.equal(asked.length, 1);
  assert.equal(asked[0]?.get("code"), "one-time");
  assert.equal(asked[0]?.get("client_secret"), "the-client-secret");
  assert.ok((asked[0]?.get("code_verifier") ?? "").length >= 43);
});

test("an answer that this sign-in did not ask for is ignored", async (t) => {
  const { asked, places } = await google(t, { body: { refresh_token: "lasting", scope: mailScope } });
  const { shown, token } = start(places);
  const address = await shown;
  assert.equal((await comeBack(address, { code: "stolen", state: "other" })).status, 404);
  assert.equal(asked.length, 0);
  await comeBack(address, { code: "one-time" });
  assert.equal(await token, "lasting");
});

test("a broken request does not end the sign-in", async (t) => {
  const { places } = await google(t, { body: { refresh_token: "lasting", scope: mailScope } });
  const { shown, token } = start(places, 3000);
  const address = await shown;
  const { port } = new URL(address.searchParams.get("redirect_uri") ?? "");
  const status = await new Promise((settle, fail) => {
    get({ host: "127.0.0.1", port, path: "//" }, (answer) => settle(answer.resume().statusCode)).on(
      "error",
      fail,
    );
  });
  assert.equal(status, 404);
  await comeBack(address, { code: "one-time" });
  assert.equal(await token, "lasting");
});

test("a request on a connection that outlives the sign-in breaks nothing", async (t) => {
  const { places } = await google(t, { body: { refresh_token: "lasting", scope: mailScope } });
  const { shown, token } = start(places, 3000);
  const address = await shown;
  const { port } = new URL(address.searchParams.get("redirect_uri") ?? "");
  const late = connect({ host: "127.0.0.1", port: Number(port) });
  t.after(() => late.destroy());
  await new Promise<void>((settle) => late.write("GET /favicon.ico HTTP/1.1\r\n", () => settle()));
  await comeBack(address, { code: "one-time" });
  assert.equal(await token, "lasting");
  const answered = new Promise((settle) => late.on("data", (data) => settle(String(data).split("\r\n")[0])));
  late.write("Host: 127.0.0.1\r\n\r\n");
  assert.equal(await answered, "HTTP/1.1 404 Not Found");
});

test("the sign-in listens for this computer alone", async (t) => {
  const { places } = await google(t, { body: { refresh_token: "lasting", scope: mailScope } });
  const { shown, token } = start(places, 3000);
  const address = await shown;
  const { port } = new URL(address.searchParams.get("redirect_uri") ?? "");
  const others = Object.values(networkInterfaces()).flatMap((all) =>
    (all ?? []).filter(({ family, internal }) => family === "IPv4" && !internal),
  );
  const hosts = [...(process.platform === "linux" ? ["127.0.0.2"] : []), ...others.map((own) => own.address)];
  const answers = await Promise.allSettled(hosts.map((host) => reach(host, port)));
  await comeBack(address, { code: "one-time" });
  await token;
  assert.deepEqual(
    hosts.filter((_host, index) => answers[index]?.status === "fulfilled"),
    [],
  );
});

test("a refusal, a missing permission and a failed exchange give no token and no secret", async (t) => {
  const cases = [
    { back: { error: "access_denied" }, answer: { body: {} }, reason: /declined/ },
    {
      back: { code: "one-time" },
      answer: { body: { refresh_token: "lasting", scope: "openid" } },
      reason: /not ticked/,
    },
    {
      back: { code: "one-time" },
      answer: { status: 400, body: { error: "the-client-secret" } },
      reason: /gave no access \(400\)/,
    },
  ];
  for (const { back, answer, reason } of cases) {
    const { places } = await google(t, answer);
    const { shown, token } = start(places);
    const page = await comeBack(await shown, back as unknown as Record<string, string>);
    assert.match(await page.text(), /got no access/);
    await assert.rejects(token, (problem: Error) => {
      assert.match(problem.message, reason);
      assert.doesNotMatch(problem.message, /the-client-secret|lasting/);
      return true;
    });
  }
});

test("a sign-in that nobody finishes ends", async (t) => {
  const { places } = await google(t, { body: {} });
  await assert.rejects(start(places, 50).token, /Nobody finished/);
});

test("only a client file for a desktop app is read, and an error shows no secret", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "declawter-client-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, "client.json");
  writeFileSync(file, JSON.stringify({ installed: { client_id: "a", client_secret: "b", project_id: "c" } }));
  assert.deepEqual(readClient(file), { id: "a", secret: "b" });
  for (const content of ['{"web":{"client_id":"a","client_secret":"hidden"}}', '{"installed": hidden']) {
    writeFileSync(file, content);
    assert.throws(
      () => readClient(file),
      (problem: Error) => !problem.message.includes("hidden"),
    );
  }
  assert.throws(() => readClient(join(folder, "none.json")), /can't be read/);
});
