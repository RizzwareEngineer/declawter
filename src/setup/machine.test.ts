import assert from "node:assert/strict";
import { test } from "node:test";
import { guardService, openclawSettings, withGuard } from "./machine.ts";

test("the gateway settings get the guard once and keep what stands there", () => {
  const fresh = withGuard(undefined);
  assert.match(fresh, /^\[openshell\]\nversion = 2\n/);
  assert.match(fresh, /name = "declawter-guard"\ngrpc_endpoint = "http:\/\/127\.0\.0\.1:50551"/);
  assert.match(fresh, /^timeout = "5s"$/m);
  assert.equal(withGuard(fresh), fresh);
  const own = '[openshell]\nversion = 2\n\n[openshell.gateway]\nname = "mine"\n';
  const both = withGuard(own);
  assert.ok(both.startsWith(own.trimEnd()));
  assert.equal(both.match(/declawter-guard/g)?.length, 1);
});

test("the guard starts before the gateway and comes back after a crash", () => {
  const unit = guardService("/opt/my node/node", "/srv/a%b/guard.js");
  assert.match(unit, /^Before=openshell-gateway\.service$/m);
  assert.match(unit, /^ExecStart="\/opt\/my node\/node" "\/srv\/a%%b\/guard\.js"$/m);
  assert.match(unit, /^Restart=always$/m);
});

test("the plugin is on, its agent gets its two tools and nothing else, and other agents stay as they are", () => {
  assert.deepEqual(openclawSettings.plugins.entries.declawter, {
    enabled: true,
    subagent: { allowModelOverride: true },
  });
  assert.deepEqual(openclawSettings.agents.entries.declawter.tools, {
    allow: ["declawter_browser", "declawter_report"],
  });
  assert.deepEqual(openclawSettings.agents.entries.declawter.sandbox, { mode: "off" });
  assert.deepEqual(Object.keys(openclawSettings), ["plugins", "agents"]);
  assert.deepEqual(Object.keys(openclawSettings.agents), ["entries"]);
});
