import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLog, readLog } from "./logs.ts";

const start = Date.parse("2026-12-23T11:26:06.000Z");
const line = (after: number, event: Record<string, unknown>) => {
  const time = start + after;
  return `${new Date(time).toISOString()} OCSF-JSON ${JSON.stringify({ time, ...event })}`;
};
const site = { domain: "www.example.com", port: 443 };
const http = (http_method: string, path: string, hostname = "www.example.com", port = 443) => ({
  http_method,
  url: { scheme: "https", hostname, path, port },
});
const event = (class_uid: number, action: string, type: string, more: Record<string, unknown>) => ({
  class_uid,
  action,
  dst_endpoint: site,
  firewall_rule: { name: "approved_1_use_site", type },
  ...more,
});
const summary = (...lines: string[]) =>
  parseLog(lines.join("\n")).map(({ verdict, method, target, reason }) => [verdict, method, target, reason]);

test("the sandbox log becomes a list of what was allowed and what was blocked, and why", () => {
  const unknown = { domain: "www.example.org" };
  assert.deepEqual(
    summary(
      line(0, { class_uid: 4007, action: "Allowed", dst_endpoint: { name: "ssh.sock" } }),
      line(1, event(4001, "Allowed", "opa", {})),
      line(2, event(4002, "Allowed", "l7", { http_request: http("POST", "/u/x?token=abc") })),
      line(3, event(4002, "Allowed", "middleware", { http_request: http("POST", "/u/x") })),
      line(4, event(4002, "Denied", "l7", { http_request: http("POST", "/u/y") })),
      line(5, {
        class_uid: 4001,
        action: "Denied",
        status_detail: "policy_dns_ineligible",
        dst_endpoint: unknown,
      }),
      line(
        8,
        event(4001, "Denied", "opa", {
          status_detail: "transparent_tcp_policy_denied",
          dst_endpoint: { ...unknown, ip: "198.18.0.4", port: 443 },
        }),
      ),
      line(9, event(4002, "Allowed", "l7", { http_request: http("GET", "/", "shop.example.com", 8899) })),
    ),
    [
      ["allowed", "POST", "www.example.com/u/x", ""],
      ["blocked", "POST", "www.example.com/u/y", "The site is approved, but not this request"],
      ["blocked", "CONNECT", "www.example.org", "The site is not approved"],
      ["allowed", "GET", "shop.example.com:8899/", ""],
    ],
  );
  assert.equal(parseLog(line(7, event(4001, "Denied", "opa", {})))[0]?.at, start + 7);
});

test("a blocked connection to a bare address names that address", () => {
  const dst_endpoint = { ip: "203.0.113.9", port: 443 };
  assert.deepEqual(summary(line(0, event(4001, "Denied", "opa", { dst_endpoint }))), [
    ["blocked", "CONNECT", "203.0.113.9", "The site is not approved"],
  ]);
});

test("a connection that the end of the approval cut says so", () => {
  const message =
    "L7 tunnel closed before inspection because policy changed: policy generation is stale [captured_generation:2 current_generation:3]";
  const dst_endpoint = { domain: "www.example.com", port: 443 };
  assert.deepEqual(summary(line(0, event(4001, "Denied", "opa", { message, dst_endpoint }))), [
    ["blocked", "CONNECT", "www.example.com", "The approval ended, so this open connection was cut"],
  ]);
});

test("after that cut the site is not called unapproved, and a refusal keeps its own reason", () => {
  const message = "L7 tunnel closed before inspection because policy changed: policy generation is stale";
  const other = { domain: "www.example.org", port: 443 };
  const http_request = http("POST", "/form");
  assert.deepEqual(
    summary(
      line(0, event(4002, "Allowed", "l7", { http_request })),
      line(1, event(4001, "Denied", "opa", { message })),
      line(1500, event(4001, "Denied", "opa", {})),
      line(1600, event(4001, "Denied", "opa", { dst_endpoint: other })),
      line(1700, event(4002, "Denied", "l7", { message, http_request })),
    ).map(([, , , reason]) => reason),
    [
      "",
      "The approval ended, so this open connection was cut",
      "The approval of this site had ended",
      "The site is not approved",
      "The site is approved, but not this request",
    ],
  );
});

test("a request that the guard or the login check stops is listed once, as blocked", () => {
  const post = { http_request: http("POST", "/form") };
  const personal = { ...post, status_detail: "middleware_denied:personal-details:personal_data" };
  const unread = { ...post, status_detail: "middleware_denied:personal-details:cannot_inspect" };
  const changed = { ...post, status_detail: "middleware_denied:personal-details:another_request" };
  const login = { http_request: { http_method: "POST" }, status_detail: "credential_endpoint_mismatch" };
  const allowed = event(4002, "Allowed", "l7", post);
  assert.deepEqual(
    summary(
      line(0, allowed),
      line(5, event(4002, "Denied", "middleware", personal)),
      line(10, allowed),
      line(15, event(4002, "Denied", "middleware", unread)),
      line(20, allowed),
      line(25, event(4002, "Denied", "credential-binding", login)),
      line(30, allowed),
      line(35, event(4002, "Denied", "middleware", changed)),
    ),
    [
      ["blocked", "POST", "www.example.com/form", "It held a personal detail that you did not approve"],
      ["blocked", "POST", "www.example.com/form", "The personal data guard could not read it"],
      ["blocked", "POST", "www.example.com/form", "It used a login outside its own site"],
      ["blocked", "POST", "www.example.com/form", "It was not the exact request that you approved"],
    ],
  );
});

test("a WebSocket on an approved site is not called a site that is not approved", () => {
  const status_detail = "HTTP upgrade is not supported for REST endpoints; use a separate protocol";
  assert.match(summary(line(0, event(4001, "Denied", "l7", { status_detail })))[0]?.[3] ?? "", /WebSocket/);
});

test("the same block is listed again only when a second has passed", () => {
  const denied = event(4002, "Denied", "l7", { http_request: http("GET", "/a") });
  const other = event(4002, "Denied", "l7", { http_request: http("PUT", "/a") });
  assert.equal(summary(line(0, denied), line(999, denied)).length, 1);
  assert.equal(summary(line(0, denied), line(1000, denied)).length, 2);
  assert.equal(summary(line(0, denied), line(1, other)).length, 2);
});

test("a refusal marks its own request, also when others ran beside it or the guard was slow", () => {
  const got = (path: string) => event(4002, "Allowed", "l7", { http_request: http("GET", path) });
  const status_detail = "middleware_denied:personal-details:personal_data";
  const guard = event(4002, "Denied", "middleware", { http_request: http("GET", "/a"), status_detail });
  const personal = "It held a personal detail that you did not approve";
  assert.deepEqual(summary(line(0, got("/a")), line(1, got("/b")), line(1500, guard)), [
    ["blocked", "GET", "www.example.com/a", personal],
    ["allowed", "GET", "www.example.com/b", ""],
  ]);
  assert.deepEqual(summary(line(0, got("/a")), line(1, got("/a")), line(2, guard)), [
    ["allowed", "GET", "www.example.com/a", ""],
    ["blocked", "GET", "www.example.com/a", personal],
  ]);
  const post = { http_request: http("POST", "/a") };
  assert.equal(summary(line(0, event(4002, "Allowed", "l7", post)), line(1, guard)).length, 2);
});

test("a refusal without a path is its own line when more than one request fits", () => {
  const got = (path: string) => event(4002, "Allowed", "l7", { http_request: http("GET", path) });
  const status_detail = "credential_endpoint_mismatch";
  const refused = event(4002, "Denied", "credential-binding", {
    http_request: { http_method: "GET" },
    status_detail,
  });
  assert.deepEqual(summary(line(0, got("/login")), line(1, got("/logo")), line(2, refused)), [
    ["allowed", "GET", "www.example.com/login", ""],
    ["allowed", "GET", "www.example.com/logo", ""],
    ["blocked", "GET", "www.example.com", "It used a login outside its own site"],
  ]);
});

test("a request that the policy refuses never changes an earlier one that went out", () => {
  const http_request = http("GET", "/a");
  const lines = [
    event(4002, "Allowed", "l7", { http_request }),
    event(4002, "Denied", "l7", { http_request }),
  ];
  assert.deepEqual(
    summary(...lines.map((entry, index) => line(index, entry))).map(([verdict]) => verdict),
    ["allowed", "blocked"],
  );
});

test("an event is read whatever the length of its time, and one without a site is a problem", () => {
  const entry = event(4002, "Allowed", "l7", { http_request: http("GET", "/") });
  const body = JSON.stringify({ time: start, ...entry });
  for (const time of [
    "2026-12-23T11:26:06Z",
    "2026-12-23T11:26:06.123456789Z",
    "2026-12-23T11:26:06+00:00",
  ]) {
    assert.equal(summary(`${time} OCSF-JSON ${body}\r`).length, 1, time);
  }
  const unread: string[] = [];
  const nowhere = line(0, { class_uid: 4001, action: "Denied" });
  assert.deepEqual(
    parseLog(nowhere, (problem) => unread.push(problem.message)),
    [],
  );
  assert.equal(unread.length, 1);
});

test("a very long address is cut", () => {
  const long = event(4002, "Allowed", "l7", { http_request: http("GET", `/${"a".repeat(5000)}`) });
  assert.equal(parseLog(line(0, long))[0]?.target.length, 300);
});

test("text that a program wrote is not read as an event, and a broken event is not hidden", () => {
  const real = line(0, event(4002, "Allowed", "l7", { http_request: http("GET", "/") }));
  const forged = `x${line(1, event(4002, "Allowed", "l7", { http_request: http("GET", "/forged") }))}`;
  assert.equal(summary(real, forged).length, 1);
  for (const cut of [60, 40, 38, 33]) {
    const unread: string[] = [];
    const kept = parseLog([real.slice(0, cut), real].join("\n"), ({ message }) => unread.push(message));
    assert.equal(kept.length, 1);
    assert.deepEqual(unread, ["1 of 2 events of OpenShell could not be read"], String(cut));
  }
});

test("only the known words count as allowed or blocked, and any other word is told", () => {
  const get = { http_request: http("GET", "/") };
  const words = ["Blocked", "Dropped", "Unknown", "allowed", ""];
  const lines = words.map((word, index) => line(index, event(4002, word, "l7", get)));
  const strange = [
    line(6, event(4001, "Dropped", "opa", {})),
    line(7, event(4002, "Allowed", "l7", { ...get, time: "soon" })),
    `${new Date(start).toISOString()} OCSF-JSON null`,
    `${new Date(start).toISOString()} OCSF-JSON {}`,
  ];
  const real = line(9, event(4002, "Allowed", "l7", get));
  for (const odd of [...lines, ...strange]) {
    const unread: Error[] = [];
    const kept = parseLog([odd, real].join("\n"), (problem) => unread.push(problem));
    assert.deepEqual(
      kept.map(({ at, verdict }) => [at, verdict]),
      [[start + 9, "allowed"]],
      odd,
    );
    assert.equal(unread.length, 1, odd);
  }
  const quiet: Error[] = [];
  const opened = line(1, { class_uid: 4001, dst_endpoint: site });
  parseLog([opened, real].join("\n"), (problem) => quiet.push(problem));
  assert.deepEqual(quiet, []);
});

test("a log without events is a problem, not an empty report", () => {
  assert.throws(() => parseLog("OCSF NET:OPEN ALLOWED www.example.com"), /no structured events/);
  assert.throws(() => parseLog(""), /no structured events/);
});

test("the log comes from the one supervisor of that sandbox", async () => {
  const log = line(0, event(4002, "Allowed", "l7", { http_request: http("GET", "/") }));
  const answer = (containers: string, code = 0, found = 0) => {
    const asked: string[][] = [];
    const run = async (argv: string[]) => {
      asked.push(argv);
      return argv[1] === "ps"
        ? { code: found, stdout: containers, stderr: "" }
        : { code, stdout: "", stderr: log };
    };
    return { asked, read: () => readLog(run, "dcjob-1") };
  };
  const one = answer("abc\n");
  assert.equal((await one.read()).length, 1);
  assert.ok(one.asked[0]?.includes("label=openshell.ai/sandbox-name=dcjob-1"));
  assert.ok(one.asked[0]?.includes("label=openshell.ai/isolation-role=supervisor"));
  await assert.rejects(answer("abc\n", 0, 1).read(), /not found/);
  assert.deepEqual(one.asked[1], ["docker", "logs", "abc"]);
  await assert.rejects(answer("").read(), /not found/);
  await assert.rejects(answer("abc\ndef\n").read(), /not found/);
  await assert.rejects(answer("abc\n", 1).read(), /could not be read/);
});

test("an approved site that did not answer is not in the list, because nothing was blocked", () => {
  const unanswered = event(4001, "Denied", "dns", { status_detail: "policy_dns_upstream_nxdomain" });
  const refused = event(4001, "Denied", "dns", { status_detail: "policy_dns_not_allowed" });
  assert.deepEqual(summary(line(0, unanswered)), []);
  assert.equal(summary(line(0, refused))[0]?.[0], "blocked");
});
