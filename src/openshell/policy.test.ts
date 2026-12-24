import assert from "node:assert/strict";
import { test } from "node:test";
import type { Opening } from "../core/types.ts";
import { closedPolicy } from "./fake.ts";
import { type Access, networkFor, providersFor, reachOnly, type TestPlaces } from "./policy.ts";

const access = (...openings: Opening[]): Access => ({ openings, details: [] });
const only = (value: Access, test?: TestPlaces) => {
  const rules = Object.values(networkFor(value, test).network_policies);
  assert.equal(rules.length, 1);
  const site = rules[0]?.endpoints?.[0];
  assert.ok(site);
  return site;
};

const sendTo = (...addresses: string[]): Opening => ({
  type: "gmail-send",
  to: addresses.map((address) => ({ name: "Example", address })),
  subject: "Request",
  text: "Hello",
});

test("reading mail allows only reads of messages, with the mail login and no other request", () => {
  const site = only(access({ type: "gmail-read" }));
  assert.deepEqual([site.host, site.port], ["gmail.googleapis.com", 443]);
  assert.deepEqual(
    site.rules?.map(({ allow }) => `${allow.method} ${allow.path}`),
    [
      "GET /gmail/v1/users/me/profile",
      "GET /gmail/v1/users/me/messages",
      "GET /gmail/v1/users/me/messages/*",
    ],
  );
  assert.deepEqual(site.credential_binding, { provider: "declawter-gmail" });
});

test("trashing mail allows only the messages that were approved", () => {
  const site = only(access({ type: "gmail-trash", messages: ["18c1f0aa22b3c4d5"] }));
  assert.deepEqual(site.rules, [
    { allow: { method: "POST", path: "/gmail/v1/users/me/messages/18c1f0aa22b3c4d5/trash" } },
  ]);
});

test("a site that is not one exact public name is refused", () => {
  const bad = [
    "*.example.com",
    "example",
    "127.0.0.1",
    "169.254.169.254",
    "host.openshell.internal",
    "printer.local",
    "files.corp",
    "site.test",
    `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.${"e".repeat(20)}.com`,
    "example.com:8443",
    "example.com/path",
    "Example.com",
    "gmail.googleapis.com",
    "storage.googleapis.com",
    "",
  ];
  const reasons = /is not a (public site name|site to visit)/;
  for (const site of bad) {
    const openings: Opening[] = [
      { type: "use-site", site },
      { type: "read-site", site },
      { type: "read-file", site, path: "/a" },
      { type: "one-request", site, path: "/a", query: "", body: "" },
    ];
    for (const opening of openings)
      assert.throws(() => networkFor(access(opening)), reasons, `${opening.type} ${site}`);
  }
});

test("reading a site allows no request that changes something", () => {
  assert.equal(only(access({ type: "read-site", site: "www.example.com" })).access, "read-only");
});

test("each site gets the personal data guard, with only the approved details, and mail does not", () => {
  const network = networkFor({
    openings: [
      { type: "gmail-read" },
      { type: "use-site", site: "www.example.com" },
      { type: "read-site", site: "www.example.org" },
    ],
    details: ["full name", "email"],
  });
  assert.deepEqual(network.network_middlewares, {
    "personal-details-1": {
      middleware: "declawter-guard",
      order: 2,
      on_error: "fail_closed",
      config: { allow: ["email", "full name"] },
      endpoints: { include: ["www.example.com"] },
    },
    "personal-details-2": {
      middleware: "declawter-guard",
      order: 3,
      on_error: "fail_closed",
      config: { allow: ["email", "full name"] },
      endpoints: { include: ["www.example.org"] },
    },
  });
});

test("a login is bound to the approved site", () => {
  const login = { name: "example-login", site: "www.example.com" };
  const site = only({ ...access({ type: "use-site", site: "www.example.com" }), login });
  assert.deepEqual(site.credential_binding, { provider: "example-login" });
  assert.equal(site.request_body_credential_rewrite, true);
});

test("one request allows that path, and the guard gets the exact query and body", () => {
  const one = (path: string): Access =>
    access({ type: "one-request", site: "www.example.com", path, query: "token=a.b*", body: "stop=1" });
  assert.deepEqual(only(one("/unsubscribe")).rules, [{ allow: { method: "POST", path: "/unsubscribe" } }]);
  const guard = networkFor(one("/a%40b")).network_middlewares["personal-details-1"];
  assert.deepEqual(guard?.config, { allow: [], only: { path: "/a@b", query: "token=a.b*", body: "stop=1" } });
  assert.throws(() => networkFor(one("/**")), /exactly/);
});

test("sending mail allows one path of Gmail, and no other opening gives that path", () => {
  const path = "/gmail/v1/users/me/messages/send";
  const send = access(sendTo("privacy@example.com", "privacy@example.org"));
  const site = only(send);
  assert.equal(site.host, "gmail.googleapis.com");
  assert.deepEqual(site.rules, [{ allow: { method: "POST", path } }]);
  assert.deepEqual(site.credential_binding, { provider: "declawter-gmail" });
  assert.deepEqual(providersFor(send), ["declawter-gmail"]);
  const others: Opening[] = [
    { type: "gmail-read" },
    { type: "gmail-trash", messages: ["18c1f0aa22b3c4d5"] },
    { type: "read-site", site: "www.example.com" },
    { type: "read-file", site: "www.example.com", path },
    { type: "use-site", site: "www.example.com" },
    { type: "one-request", site: "www.example.com", path, query: "", body: "" },
  ];
  for (const opening of others) {
    const { host, rules = [] } = only(access(opening));
    const sends = rules.some(({ allow }) => allow.method === "POST" && allow.path === path);
    assert.ok(host !== site.host || !sends, opening.type);
  }
});

test("a list of addresses that is empty, doubled or holds more than plain addresses is refused", () => {
  const lists = [
    [],
    [""],
    ["a@example.com,b@example.com"],
    ["a@example.com\r\nBcc: b@example.com"],
    ["A <a@example.com>"],
    ["a@example.com", "A@example.com"],
  ];
  for (const to of lists)
    assert.throws(() => networkFor(access(sendTo(...to))), /address/, JSON.stringify(to));
});

test("the guard reads each mail that goes out, with only the approved details", () => {
  const network = networkFor({
    openings: [{ type: "gmail-read" }, sendTo("privacy@example.com")],
    details: ["full name", "email"],
  });
  assert.deepEqual(network.network_middlewares, {
    "personal-details-1": {
      middleware: "declawter-guard",
      order: 2,
      on_error: "fail_closed",
      config: { allow: ["email", "full name"] },
      endpoints: { include: ["gmail.googleapis.com"] },
    },
  });
});

test("a file is read from its exact path and nothing is sent there", () => {
  const file = (path: string) => access({ type: "read-file", site: "www.example.com", path });
  assert.deepEqual(only(file("/list.csv")).rules, [{ allow: { method: "GET", path: "/list.csv" } }]);
  assert.deepEqual(networkFor(file("/list.csv")).network_middlewares["personal-details-1"]?.config, {
    allow: [],
  });
  for (const path of ["/**", "/a/../b"]) assert.throws(() => networkFor(file(path)), Error, path);
});

test("an approval that opens nothing is refused", () => {
  assert.throws(() => networkFor(access()), /at least one/);
});

test("the local test site opens only when it is named as a test site", () => {
  const value = access({ type: "use-site", site: "host.openshell.internal:8899" });
  assert.throws(() => networkFor(value));
  const site = only(value, { sites: ["host.openshell.internal:8899"] });
  assert.deepEqual([site.host, site.port], ["host.openshell.internal", 8899]);
});

test("each kind of access is enforced, for its own program only", () => {
  const programs = (opening: Opening) =>
    Object.values(networkFor(access(opening)).network_policies)[0]?.binaries?.map(({ path }) => path);
  const site = "www.example.com";
  const cases: [Opening, string][] = [
    [{ type: "gmail-read" }, "/usr/local/bin/node"],
    [{ type: "gmail-trash", messages: ["18c1f0aa22b3c4d5"] }, "/usr/local/bin/node"],
    [sendTo("privacy@example.com"), "/usr/local/bin/node"],
    [{ type: "read-file", site, path: "/u" }, "/usr/bin/curl"],
    [{ type: "read-site", site }, "/opt/browsers/**"],
    [{ type: "use-site", site }, "/opt/browsers/**"],
    [{ type: "one-request", site, path: "/u", query: "", body: "" }, "/usr/bin/curl"],
  ];
  for (const [opening, program] of cases) {
    assert.deepEqual(programs(opening), [program], opening.type);
    assert.equal(only(access(opening)).enforcement, "enforce");
    assert.equal(only(access(opening)).protocol, "rest");
  }
  assert.equal(only(access({ type: "use-site", site })).access, "read-write");
});

test("a login is refused without its own open site, for mail, or under an odd name", () => {
  const site = "www.example.com";
  const other = "www.example.org";
  const wrong: Access[] = [
    { ...access({ type: "use-site", site }), login: { name: "example-login", site: other } },
    { ...access({ type: "read-site", site }), login: { name: "example-login", site } },
    { ...access({ type: "gmail-read" }), login: { name: "example-login", site } },
    { ...access({ type: "use-site", site }), login: { name: "declawter-gmail", site } },
    { ...access({ type: "use-site", site }), login: { name: "--all", site } },
  ];
  for (const value of wrong) assert.throws(() => networkFor(value), /login/, JSON.stringify(value));
});

test("with two open sites only the site of the login gets the login", () => {
  const network = networkFor({
    ...access({ type: "use-site", site: "www.example.com" }, { type: "use-site", site: "www.example.org" }),
    login: { name: "example-login", site: "www.example.org" },
  });
  assert.deepEqual(
    Object.values(network.network_policies).map(({ endpoints }) => endpoints?.[0]?.credential_binding),
    [undefined, { provider: "example-login" }],
  );
});

test("an approval that names a site twice is refused", () => {
  const site = "www.example.com";
  assert.throws(() => networkFor(access({ type: "read-site", site }, { type: "use-site", site })), /once/);
});

test("mail and a site each bring the login that they need", () => {
  const login = { name: "example-login", site: "www.example.com" };
  const both = access({ type: "gmail-read" }, { type: "use-site", site: "www.example.com" });
  assert.deepEqual(providersFor({ ...both, login }), ["declawter-gmail", "example-login"]);
  assert.deepEqual(providersFor(access({ type: "read-site", site: "www.example.com" })), []);
  assert.deepEqual(providersFor(both, { sites: [], mail: "host.openshell.internal:8898" }), []);
});

test("with a test mailbox no mail work opens the real Gmail or gets its login", () => {
  const work: Opening[] = [
    { type: "gmail-read" },
    { type: "gmail-trash", messages: ["18c1f0aa22b3c4d5"] },
    sendTo("privacy@example.com"),
  ];
  for (const opening of work) {
    const site = only(access(opening), { sites: [], mail: "host.openshell.internal:8898" });
    assert.deepEqual([site.host, site.port], ["host.openshell.internal", 8898], opening.type);
    assert.equal(site.credential_binding, undefined, opening.type);
  }
});

test("a link is allowed as it is read, and one with a hidden step or a pattern is refused", () => {
  const one = (path: string) =>
    access({ type: "one-request", site: "www.example.com", path, query: "", body: "" });
  assert.equal(only(one("/u/a%40b")).rules?.[0]?.allow.path, "/u/a@b");
  assert.equal(only(one("/")).rules?.[0]?.allow.path, "/");
  const refused = ["", "u", "/a/../b", "/a/%2e%2e/b", "/./a", "/a%2Fb", "/a%2", "/a%00"];
  const patterns = ["/*", "/a?", "/[a", "/a]", "/{a", "/a}", "/!a", "/a%5Cb", "/%2A%2A"];
  for (const path of [...refused, ...patterns]) assert.throws(() => networkFor(one(path)), Error, path);
});

test("a message id is a short row of hex characters and nothing else, and a list of them is never empty", () => {
  assert.throws(() => networkFor(access({ type: "gmail-trash", messages: [] })), /no message/);
  const ids = ["18c1f0aa22b3c4d5/", "18c1f0aa.22b3c4", "18C1F0AA22B3C4D5", "1".repeat(33), "1234567", ""];
  ids.push("*", "*".repeat(16), "18c1f0aa*", "*18c1f0aa22b3c4d5", "../send", "18c1f0aa22b3c4d5/../../send");
  for (const id of ids) {
    assert.throws(() => networkFor(access({ type: "gmail-trash", messages: [id] })), /unexpected form/, id);
  }
});

test("the prover sees every folder, program and site, without what it does not know", () => {
  const network = networkFor({
    ...access({ type: "use-site", site: "www.example.com" }),
    login: { name: "example-login", site: "www.example.com" },
  });
  const reach = reachOnly({ ...closedPolicy, ...network, process: { run_as_user: "sandbox" } });
  assert.deepEqual(reach.landlock, closedPolicy.landlock);
  assert.deepEqual(reach.process, { run_as_user: "sandbox" });
  assert.deepEqual(reach.filesystem_policy, closedPolicy.filesystem_policy);
  assert.deepEqual(reach.network_policies, {
    approved_1_use_site: {
      binaries: [{ path: "/opt/browsers/**" }],
      endpoints: [
        {
          host: "www.example.com",
          port: 443,
          protocol: "rest",
          enforcement: "enforce",
          access: "read-write",
        },
      ],
    },
  });
});
