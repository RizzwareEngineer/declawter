import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { inspect } from "node:util";
import type { Login } from "../core/types.ts";
import type { Answer, Shell } from "../openshell/shell.ts";
import { createLogins } from "./onepassword.ts";

const username = "planted-username";
const password = "planted-password";
const token = "planted-token";
const planted = [username, password, token];
const profile = "declawter-login";

const folder = mkdtempSync(join(tmpdir(), "declawter-logins-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const tokenFile = join(folder, "token");
writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });

type Field = { purpose?: string; value?: string };
type Item = { id: string; title: string; urls?: { href: string }[]; fields?: Field[] };
const item = (id: string, ...addresses: string[]): Item => ({
  id,
  title: "Shop",
  urls: addresses.map((href) => ({ href })),
});
const shop = item("shop1", "https://www.example.com/signin");

type Provider = { name: string; type: string };
type World = {
  items?: Item[];
  full?: (item: Item) => unknown;
  providers?: Provider[];
  profiles?: string[];
  pageSize?: number;
  file?: string;
  answer?: (command: string, count: number) => Answer | Error | undefined;
};

const setUp = ({ items = [shop], full, file = tokenFile, answer, ...world }: World = {}) => {
  const providers = [...(world.providers ?? [])];
  const profiles = [...(world.profiles ?? [])];
  const calls: { argv: string[]; env: Record<string, string>; command: string }[] = [];
  const run: Shell = async (argv, options) => {
    const start = argv[0] === "env" ? argv.indexOf("op") : 0;
    const words = argv.slice(start);
    const command = words.slice(0, 3).join(" ");
    calls.push({ argv, env: options?.env ?? {}, command });
    await new Promise(setImmediate);
    const scripted = answer?.(command, calls.filter((call) => call.command === command).length);
    if (scripted instanceof Error) throw scripted;
    if (scripted) return scripted;
    const ok = (body: unknown = "") => ({
      code: 0,
      stdout: typeof body === "string" ? body : JSON.stringify(body),
      stderr: "",
    });
    const refused = { code: 1, stdout: "", stderr: "not found" };
    switch (command) {
      case "op item list":
        return ok(items);
      case "op item get": {
        const found = items.find(({ id }) => id === words[3]);
        if (!found) return refused;
        const fields = [
          { id: "username", purpose: "USERNAME", value: username },
          { id: "password", purpose: "PASSWORD", value: password },
          { id: "notesPlain", purpose: "NOTES" },
          { id: "other" },
        ];
        return ok(full ? full({ fields, ...found }) : { fields, ...found });
      }
      case "openshell profile list":
        return ok(profiles.map((id) => ({ id, source: "user", endpoints: [] })));
      case "openshell profile import":
        profiles.push(JSON.parse(readFileSync(words[4] ?? "", "utf8")).id);
        return ok();
      case "openshell provider list": {
        const size = world.pageSize ?? 100;
        return ok({
          next_page_token: providers.length > size ? "more" : "",
          providers: providers.slice(0, size),
        });
      }
      case "openshell provider create": {
        const name = words[words.indexOf("--name") + 1] ?? "";
        const type = words[words.indexOf("--type") + 1] ?? "";
        if (providers.some((known) => known.name === name) || !profiles.includes(type)) return refused;
        providers.push({ name, type });
        return ok();
      }
      case "openshell provider delete": {
        const place = providers.findIndex(({ name }) => name === words[3]);
        if (place < 0) return refused;
        providers.splice(place, 1);
        return ok();
      }
    }
    throw new Error(`The test does not know ${command}`);
  };
  const logins = createLogins({ run, tokenFile: file, vault: "DeClawter" });
  const count = (command: string) => calls.filter((call) => call.command === command).length;
  return { ...logins, providers, profiles, calls, count, items };
};

const loginOf = async (world: { list: () => Promise<Login[]> }) => {
  const [login] = await world.list();
  assert.ok(login);
  return login;
};

test("the vault is listed without asking for a value, and without the settings of 1Password Connect", async () => {
  const world = setUp({
    items: [shop, item("shop2", "https://www.example.com"), item("shop3", "https://example.org")],
  });
  const logins = await world.list();
  assert.deepEqual(
    logins.map(({ site }) => site),
    ["www.example.com", "www.example.com", "example.org"],
  );
  assert.equal(new Set(logins.map(({ name }) => name)).size, 3);
  for (const { name } of logins) assert.match(name, /^[a-z][a-z0-9-]{1,40}$/);
  assert.deepEqual(world.calls, [
    {
      argv: [
        ...["env", "-u", "OP_CONNECT_HOST", "-u", "OP_CONNECT_TOKEN"],
        ...["op", "item", "list", "--categories", "Login", "--vault", "DeClawter", "--format", "json"],
      ],
      env: { OP_SERVICE_ACCOUNT_TOKEN: token },
      command: "op item list",
    },
  ]);
});

test("a login keeps its name when its title changes, also to one without Latin letters", async () => {
  const before = await loginOf(setUp());
  const renamed = await loginOf(setUp({ items: [{ ...shop, title: "店舗" }] }));
  assert.deepEqual(renamed, before);
});

test("the site is the host of the first web address, and only a public one", async () => {
  const cases: [string[], string | undefined][] = [
    [["http://shop.example.com/a"], "shop.example.com"],
    [["shop.example.com/a"], "shop.example.com"],
    [["https://one.example.com", "https://two.example.com"], "one.example.com"],
    [["android://app", "https://two.example.com"], "two.example.com"],
    [["https://192.0.2.7/"], undefined],
    [["https://[2001:db8::1]/"], undefined],
    [["https://router.local/"], undefined],
    [["https://shop.example.com:8443/"], undefined],
    [["https://"], undefined],
    [[""], undefined],
    [[], undefined],
  ];
  for (const [addresses, site] of cases) {
    const [login] = await setUp({ items: [item("a", ...addresses)] }).list();
    assert.equal(login?.site, site, addresses.join());
  }
  assert.deepEqual(await setUp({ items: [{ id: "a", title: "No address" }] }).list(), []);
  assert.deepEqual(await setUp({ items: [] }).list(), []);
});

test("a missing token file gives no logins, and one that others can read is refused", async () => {
  const file = join(folder, "other-token");
  const world = setUp({ file });
  assert.deepEqual(await world.list(), []);
  await assert.rejects(
    world.lend({ name: "a", site: "www.example.com" }, async () => 1),
    /token file is missing/,
  );
  writeFileSync(file, "", { mode: 0o600 });
  await assert.rejects(world.list(), /empty/);
  writeFileSync(file, token);
  if (process.platform !== "win32") {
    chmodSync(file, 0o640);
    await assert.rejects(world.list(), /mode 0600/);
  }
  assert.equal(world.count("op item list"), 0);
});

test("a token file that can't be opened is not taken for a missing one", {
  skip: process.platform === "win32",
}, async () => {
  await assert.rejects(setUp({ file: join(tokenFile, "token") }).list(), /can't be opened/);
});

test("a login is lent for the work and is gone afterwards", async () => {
  const world = setUp();
  const login = await loginOf(world);
  const result = await world.lend(login, async (name) => {
    assert.equal(name, username);
    assert.deepEqual(world.providers, [{ name: login.name, type: profile }]);
    return "done";
  });
  assert.equal(result, "done");
  assert.deepEqual(world.providers, []);
  const made = world.calls.find(({ command }) => command === "openshell provider create");
  assert.deepEqual(made?.argv, [
    ...["openshell", "provider", "create", "--name", login.name, "--type", profile],
    ...["--credential", "DECLAWTER_PASSWORD"],
  ]);
  assert.deepEqual(made?.env, { DECLAWTER_PASSWORD: password });
});

test("a login is gone after work that throws, and a failed removal is told next to it", async () => {
  const fails = async () => {
    throw new Error("The work broke");
  };
  const world = setUp();
  const login = await loginOf(world);
  await assert.rejects(world.lend(login, fails), { message: "The work broke" });
  assert.deepEqual(world.providers, []);
  const stuck = setUp({
    answer: (command) =>
      command === "openshell provider delete" ? { code: 1, stdout: "", stderr: "busy" } : undefined,
  });
  const removal = "The login for www.example.com could not be removed from OpenShell";
  await assert.rejects(stuck.lend(login, fails), { message: `The work broke. ${removal}` });
  stuck.providers.length = 0;
  await assert.rejects(
    stuck.lend(login, async () => "done"),
    { message: removal },
  );
});

test("a failed removal of a login is tried twice more", async () => {
  for (const [failures, isGone] of [
    [2, true],
    [3, false],
  ] as const) {
    const busy = { code: 1, stdout: "", stderr: "busy" };
    const world = setUp({
      answer: (command, count) =>
        command === "openshell provider delete" && count <= failures ? busy : undefined,
    });
    const login = await loginOf(world);
    const lent = world.lend(login, async () => "done");
    if (isGone) assert.equal(await lent, "done");
    else await assert.rejects(lent, /could not be removed from OpenShell/);
    assert.equal(world.providers.length, isGone ? 0 : 1);
    assert.equal(world.count("openshell provider delete"), 3);
  }
});

test("a login counts as removed only when the whole list of OpenShell shows it", async () => {
  const world = setUp({
    providers: [{ name: "mine", type: "mine" }],
    pageSize: 1,
    answer: (command) =>
      command === "openshell provider delete" ? { code: 1, stdout: "", stderr: "busy" } : undefined,
  });
  const login = await loginOf(world);
  await assert.rejects(
    world.lend(login, async () => "done"),
    { message: "The login for www.example.com could not be removed from OpenShell" },
  );
});

test("a login that a crash left is also tried twice more", async () => {
  const world = setUp({
    providers: [{ name: `login-${"a".repeat(24)}`, type: profile }],
    answer: (command, count) =>
      command === "openshell provider delete" && count <= 2 ? { code: 1, stdout: "", stderr: "" } : undefined,
  });
  await world.removeLeftOvers();
  assert.deepEqual(world.providers, []);
});

test("a login that OpenShell took although it reported a failure is removed", async () => {
  const world: ReturnType<typeof setUp> = setUp({
    answer: (command) => {
      if (command !== "openshell provider create") return undefined;
      world.providers.push({ name: login.name, type: profile });
      return { code: 124, stdout: "", stderr: "" };
    },
  });
  const login = await loginOf(world);
  await assert.rejects(
    world.lend(login, async () => assert.fail("must not run")),
    /did not take the login/,
  );
  assert.deepEqual(world.providers, []);
});

test("a login that OpenShell never took leaves only that reason, and the profile is asked for again", async () => {
  const refused = { code: 1, stdout: "", stderr: "" };
  const world = setUp({
    answer: (command, count) =>
      (command === "openshell profile import" || command === "openshell provider create") && count === 1
        ? refused
        : undefined,
  });
  const login = await loginOf(world);
  const lend = () => world.lend(login, async () => "done");
  await assert.rejects(lend(), { message: "OpenShell did not take the profile for logins" });
  await assert.rejects(lend(), { message: "OpenShell did not take the login for www.example.com" });
  assert.equal(await lend(), "done");
});

test("a login that a crash left is replaced, and a stranger's with its name is not", async () => {
  const { name, site } = await loginOf(setUp());
  const world = setUp({ providers: [{ name, type: profile }] });
  assert.equal(await world.lend({ name, site }, async () => "done"), "done");
  assert.equal(world.count("openshell provider delete"), 2);
  const stranger = { name, type: "someone-else" };
  const other = setUp({ providers: [stranger] });
  await assert.rejects(
    other.lend({ name, site }, async () => "done"),
    /did not take the login/,
  );
  assert.deepEqual(other.providers, [stranger]);
});

test("a login whose item is gone, has another site or lacks a value is refused", async () => {
  const login = await loginOf(setUp());
  const never = async () => assert.fail("must not run");
  const refuses = async (world: World, reason: RegExp) => {
    const made = setUp(world);
    await assert.rejects(made.lend(login, never), reason);
    assert.equal(made.count("openshell provider create"), 0);
  };
  await refuses({ items: [] }, /no longer in 1Password/);
  await refuses(
    { full: (found) => ({ ...found, urls: [{ href: "https://example.net" }] }) },
    /another web address/,
  );
  await refuses({ full: (found) => ({ ...found, urls: [] }) }, /another web address/);
  await refuses({ full: (found) => ({ ...found, id: "shop2" }) }, /did not give the login/);
  await refuses({ full: (found) => ({ ...found, fields: undefined }) }, /did not give the login/);
  const user = { purpose: "USERNAME", value: username };
  const secret = { purpose: "PASSWORD", value: password };
  for (const fields of [[user], [secret], [user, { ...secret, value: "" }], [user, secret, secret]]) {
    await refuses({ full: (found) => ({ ...found, fields }) }, /needs one username and one password/);
  }
});

test("two jobs with one login take turns", async () => {
  const world = setUp();
  const login = await loginOf(world);
  const events: string[] = [];
  const job = (name: string) =>
    world.lend(login, async () => {
      events.push(`${name} starts`);
      await new Promise((done) => setTimeout(done, 5));
      assert.equal(world.providers.length, 1);
      events.push(`${name} ends`);
    });
  await Promise.all([job("first"), job("second")]);
  assert.deepEqual(events, ["first starts", "first ends", "second starts", "second ends"]);
  assert.deepEqual(world.providers, []);
});

test("the profile has one credential and no sites, and is imported once", async () => {
  const world = setUp({ items: [shop, item("shop2", "https://example.org")] });
  const logins = await world.list();
  await Promise.all(logins.map((login) => world.lend(login, async () => "done")));
  await world.lend(await loginOf(world), async () => "done");
  assert.equal(world.count("openshell profile import"), 1);
  const file = world.calls.find(({ command }) => command === "openshell profile import")?.argv[4] ?? "";
  const { id, credentials, endpoints } = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(id, profile);
  assert.equal(endpoints, undefined);
  assert.deepEqual(
    credentials.map((credential: { env_vars: string[] }) => credential.env_vars),
    [["DECLAWTER_PASSWORD"]],
  );
});

test("only the logins that a crash left are removed", async () => {
  const { name } = await loginOf(setUp({ items: [item("old", "https://example.org")] }));
  const others = [
    { name: "declawter-gmail", type: "declawter-gmail" },
    { name: "login-of-mine", type: profile },
    { name: `login-${"a".repeat(24)}`, type: "someone-else" },
  ];
  const world = setUp({ providers: [{ name, type: profile }, ...others] });
  const lent = await loginOf(world);
  await world.lend(lent, async () => {
    await world.removeLeftOvers();
    assert.deepEqual(world.providers, [...others, { name: lent.name, type: profile }]);
  });
  assert.deepEqual(world.providers, others);
});

test("a left-over login is also removed when a job used that login before", async () => {
  const world = setUp();
  const login = await loginOf(world);
  await world.lend(login, async () => "done");
  world.providers.push({ name: login.name, type: profile });
  await world.removeLeftOvers();
  assert.deepEqual(world.providers, []);
});

test("a left-over login that can't be removed is told, and holds back no other", async () => {
  const [stuck, other] = ["a", "b"].map((letter) => ({ name: `login-${letter.repeat(24)}`, type: profile }));
  assert.ok(stuck && other);
  const world = setUp({
    providers: [stuck, other],
    answer: (command, count) =>
      command === "openshell provider delete" && count <= 3 ? { code: 1, stdout: "", stderr: "" } : undefined,
  });
  await assert.rejects(world.removeLeftOvers(), /did not remove the logins/);
  assert.deepEqual(world.providers, [stuck]);
});

test("left-over logins on later pages are removed, or it says that it could not look", async () => {
  const left = ["a", "b", "c"].map((letter) => ({ name: `login-${letter.repeat(24)}`, type: profile }));
  const world = setUp({ providers: left, pageSize: 1 });
  await world.removeLeftOvers();
  assert.deepEqual(world.providers, []);
  const hidden = setUp({ providers: [{ name: "mine", type: "mine" }, ...left], pageSize: 1 });
  await assert.rejects(hidden.removeLeftOvers(), /did not remove the logins/);
});

test("no value reaches an argument, an error or a result, whichever command fails and however", async () => {
  const told = planted.join(" ");
  const failures: [string, Answer | Error][] = [
    ["a refusal", { code: 1, stdout: told, stderr: told }],
    ["no JSON", { code: 0, stdout: told, stderr: told }],
    ["another shape", { code: 0, stdout: JSON.stringify({ told, id: told, fields: told }), stderr: told }],
    ["a crash", new Error(told, { cause: told })],
  ];
  const commands = [
    "op item list",
    "op item get",
    "openshell profile list",
    "openshell profile import",
    "openshell provider list",
    "openshell provider create",
    "openshell provider delete",
  ];
  const { name } = await loginOf(setUp());
  for (const command of commands) {
    for (const [how, failure] of failures) {
      const world = setUp({
        providers: [{ name, type: profile }],
        answer: (asked) => (asked === command ? failure : undefined),
      });
      const results = await Promise.allSettled([
        world.list(),
        world.lend({ name, site: "www.example.com" }, async () => "done"),
        world.removeLeftOvers(),
      ]);
      const where = `${command}: ${how}`;
      assert.ok(world.count(command) > 0, where);
      if (failure instanceof Error || failure.code !== 0) {
        assert.ok(
          results.some(({ status }) => status === "rejected"),
          where,
        );
      }
      const seen = inspect([results, world.calls.map(({ argv }) => argv)], { depth: 20, showHidden: true });
      for (const value of planted) assert.ok(!seen.includes(value), `${where} shows ${value}`);
    }
  }
});
