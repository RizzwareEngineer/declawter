import assert from "node:assert/strict";
import { test } from "node:test";
import type { Opening } from "../core/types.ts";
import { type Access, networkFor } from "./policy.ts";

const access = (...openings: Opening[]): Access => ({ openings, details: [] });
const only = (value: Access) => {
  const rules = Object.values(networkFor(value).network_policies);
  assert.equal(rules.length, 1);
  const site = rules[0]?.endpoints?.[0];
  assert.ok(site);
  return site;
};

test("reading mail allows only reads of messages, with the mail login and no other request", () => {
  const site = only(access({ type: "gmail-read" }));
  assert.equal(site.host, "gmail.googleapis.com");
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

test("a message id that could widen the rule is refused", () => {
  for (const id of ["*", "../send", "18c1f0aa22b3c4d5/../../send", ""]) {
    assert.throws(() => networkFor(access({ type: "gmail-trash", messages: [id] })), /unexpected form/);
  }
  assert.throws(() => networkFor(access({ type: "gmail-trash", messages: [] })), /no message/);
});

test("a site that is not one exact public name is refused", () => {
  const bad = [
    "*.example.com",
    "example",
    "127.0.0.1",
    "169.254.169.254",
    "host.openshell.internal",
    "printer.local",
    "example.com:8443",
    "example.com/path",
    "Example.com",
    "gmail.googleapis.com",
    "storage.googleapis.com",
    "",
  ];
  for (const site of bad) {
    assert.throws(() => networkFor(access({ type: "use-site", site })), Error, site);
    assert.throws(() => networkFor(access({ type: "read-site", site })), Error, site);
  }
});

test("reading a site allows no request that changes something", () => {
  assert.equal(only(access({ type: "read-site", site: "www.example.com" })).access, "read-only");
});

test("a site gets the personal data guard, with only the approved details, and mail does not", () => {
  const network = networkFor({
    openings: [{ type: "gmail-read" }, { type: "use-site", site: "www.example.com" }],
    details: ["full name", "email"],
  });
  assert.deepEqual(network.network_middlewares, {
    "personal-details": {
      middleware: "declawter-guard",
      on_error: "fail_closed",
      config: { allow: ["email", "full name"] },
      endpoints: { include: ["www.example.com"] },
    },
  });
});

test("a login is bound to the approved site", () => {
  const site = only({ ...access({ type: "use-site", site: "www.example.com" }), login: "example-login" });
  assert.deepEqual(site.credential_binding, { provider: "example-login" });
  assert.equal(site.request_body_credential_rewrite, true);
});

test("one request allows that path and that query, and a link with a pattern in it is refused", () => {
  const one = (path: string, query: Record<string, string>): Access =>
    access({ type: "one-request", site: "www.example.com", path, query });
  assert.deepEqual(only(one("/unsubscribe", { token: "a.b=c-d" })).rules, [
    { allow: { method: "POST", path: "/unsubscribe", query: { token: "a.b=c-d" } } },
  ]);
  assert.throws(() => networkFor(one("/**", {})), /exactly/);
  assert.throws(() => networkFor(one("/unsubscribe", { token: "*" })), /exactly/);
});

test("an approval that opens nothing is refused", () => {
  assert.throws(() => networkFor(access()), /at least one/);
});

test("the local test site opens only when it is named as a test site", () => {
  const value = access({ type: "use-site", site: "host.openshell.internal:8899" });
  assert.throws(() => networkFor(value));
  const site = only({ ...value, testSites: ["host.openshell.internal:8899"] });
  assert.deepEqual([site.host, site.port], ["host.openshell.internal", 8899]);
});
