import assert from "node:assert/strict";
import { test } from "node:test";
import { closedPolicy, fakeOpenShell } from "./fake.ts";
import { createGate } from "./gate.ts";
import { type Access, networkFor, type Policy } from "./policy.ts";

const shop: Access = {
  openings: [{ type: "use-site", site: "www.example.com" }],
  details: ["email"],
  login: { name: "example-login", site: "www.example.com" },
};
const isClosed = ({ state }: ReturnType<typeof fakeOpenShell>) =>
  Object.keys(state.policy.network_policies).length === 0 &&
  Object.keys(state.policy.network_middlewares).length === 0 &&
  state.providers.length === 0;

test("an approval opens its site and its login, and returns the proof", async () => {
  const shell = fakeOpenShell();
  const proof = await createGate(shell.run).open("job-1", shop);
  assert.deepEqual(proof, { policyHash: "hash-2", policyVersion: 2, prover: "within_boundary" });
  assert.deepEqual(shell.state.providers, ["example-login"]);
  assert.deepEqual(Object.keys(shell.state.policy.network_policies), ["approved_1_use_site"]);
  assert.deepEqual(shell.state.policy.filesystem_policy.read_write, ["/sandbox", "/tmp"]);
});

test("closing removes every site and every login", async () => {
  const shell = fakeOpenShell();
  const gate = createGate(shell.run);
  await gate.open("job-1", shop);
  await gate.close("job-1");
  assert.ok(isClosed(shell));
  await gate.close("job-1");
  assert.ok(isClosed(shell));
});

test("a sandbox that is open for something else is not opened again, and stays as it is", async () => {
  const shell = fakeOpenShell();
  const gate = createGate(shell.run);
  await gate.open("job-1", shop);
  await assert.rejects(gate.open("job-1", shop), /already open/);
  assert.deepEqual(shell.state.providers, ["example-login"]);
});

test("everything closes when the prover does not say that the policy is within the approval", async () => {
  const answers = [
    { code: 1, result: "exceeds_boundary" },
    { code: 3, result: "unsupported" },
    { code: 0, result: "exceeds_boundary" },
    { code: 1, result: "within_boundary" },
    { code: 0 },
  ];
  for (const prover of answers) {
    const shell = fakeOpenShell({ prover });
    await assert.rejects(createGate(shell.run).open("job-1", shop), /prover/);
    assert.ok(isClosed(shell), JSON.stringify(prover));
  }
});

test("everything closes when the live policy lost the guard or gained a site", async () => {
  const changes: ((policy: Policy) => Policy)[] = [
    (policy) => ({ ...policy, network_middlewares: {} }),
    (policy) => ({
      ...policy,
      network_policies: {
        ...policy.network_policies,
        extra: structuredClone(Object.values(policy.network_policies)[0] ?? {}),
      },
    }),
    (policy) => {
      const changed = structuredClone(policy);
      for (const guard of Object.values(changed.network_middlewares)) guard.on_error = "fail_open";
      return changed;
    },
  ];
  for (const onSet of changes) {
    const shell = fakeOpenShell({ onSet });
    await assert.rejects(createGate(shell.run).open("job-1", shop));
    assert.ok(isClosed(shell));
  }
});

test("a refused approval changes nothing in the sandbox", async () => {
  const shell = fakeOpenShell();
  await assert.rejects(
    createGate(shell.run).open("job-1", { openings: [{ type: "use-site", site: "*.com" }], details: [] }),
  );
  assert.deepEqual(shell.calls, []);
});

test("a sandbox with an open site or a left-over login is not opened, and stays as it is", async () => {
  const open = fakeOpenShell({
    start: { ...closedPolicy, network_policies: { other: { endpoints: [], binaries: [] } } },
  });
  await createGate(open.run).open("job-1", shop);
  const site = fakeOpenShell({ start: { ...closedPolicy, ...networkFor(shop) } });
  await assert.rejects(createGate(site.run).open("job-1", shop), /already open/);
  assert.equal(site.state.version, 1);
  const login = fakeOpenShell();
  login.state.providers.push("other-login");
  await assert.rejects(createGate(login.run).open("job-1", shop), /already open/);
  assert.deepEqual(login.state.providers, ["other-login"]);
});

test("a sandbox whose own folder rules are open is refused before anything changes", async () => {
  const folders = { ...closedPolicy.filesystem_policy, include_workdir: true };
  const shell = fakeOpenShell({ start: { ...closedPolicy, filesystem_policy: folders } });
  await assert.rejects(createGate(shell.run).open("job-1", shop), /folder rules/);
  assert.equal(shell.state.version, 1);
  assert.deepEqual(shell.state.providers, []);
});

test("a login that appears while a sandbox opens closes everything", async () => {
  const shell = fakeOpenShell({
    onSet: (policy) => {
      shell.state.providers.push("other-login");
      return policy;
    },
  });
  await assert.rejects(createGate(shell.run).open("job-1", shop), /login that was not approved/);
  assert.ok(isClosed(shell));
});

test("a login that brings a site of its own closes everything", async () => {
  const loginOpens = networkFor(shop).network_policies.approved_1_use_site?.endpoints ?? [];
  const shell = fakeOpenShell({ loginOpens });
  await assert.rejects(createGate(shell.run).open("job-1", shop), /differs/);
  assert.ok(isClosed(shell));
});

test("the prover compares the live policy, with its folders, to the approval", async () => {
  const shell = fakeOpenShell({
    onSet: (policy) => ({
      ...policy,
      network_policies: {
        ...policy.network_policies,
        extra: networkFor(shop).network_policies.approved_1_use_site ?? {},
      },
    }),
  });
  await assert.rejects(createGate(shell.run).open("job-1", shop), /differs/);
  const [{ live, approved } = assert.fail()] = shell.proven;
  assert.deepEqual(Object.keys(live.network_policies), ["approved_1_use_site", "extra"]);
  assert.deepEqual(Object.keys(approved.network_policies), ["approved_1_use_site"]);
  assert.deepEqual(live.filesystem_policy, closedPolicy.filesystem_policy);
  assert.deepEqual(approved.filesystem_policy, closedPolicy.filesystem_policy);
});

test("a policy that the sandbox did not load counts neither as open nor as closed", async () => {
  let loads = false;
  const shell = fakeOpenShell({ loads: () => loads });
  const gate = createGate(shell.run);
  await assert.rejects(gate.open("job-1", shop), /has not loaded.*has not loaded/s);
  await assert.rejects(gate.close("job-1"), /has not loaded/);
  loads = true;
  shell.state.loaded = shell.state.version;
  await gate.open("job-1", shop);
  loads = false;
  await assert.rejects(gate.close("job-1"), /has not loaded/);
});

test("closing goes on after a failure, takes away what it can, and reports each failure", async () => {
  let broken = "";
  const shell = fakeOpenShell({ fails: (command) => broken !== "" && command.includes(broken) });
  const gate = createGate(shell.run);
  await gate.open("job-1", shop);
  shell.state.providers.unshift("a-stuck-login");
  broken = "detach job-1 a-stuck-login";
  await assert.rejects(gate.close("job-1"), /did not close/);
  assert.deepEqual(shell.state.providers, ["a-stuck-login"]);
  assert.deepEqual(shell.state.policy.network_policies, {});
  shell.state.providers.push("example-login");
  broken = "policy get";
  await assert.rejects(gate.close("job-1"), /did not close/);
  assert.deepEqual(shell.state.providers, []);
});

test("a login that can't be taken away after a failed opening is reported with the first problem", async () => {
  const shell = fakeOpenShell({
    prover: { code: 1, result: "exceeds_boundary" },
    fails: (command) => command.includes("provider detach"),
  });
  await assert.rejects(createGate(shell.run).open("job-1", shop), /prover.*did not close/s);
});

test("two openings of one sandbox at the same time open it once", async () => {
  const shell = fakeOpenShell();
  const gate = createGate(shell.run);
  const other: Access = { openings: [{ type: "use-site", site: "www.example.org" }], details: [] };
  const [first, second] = await Promise.allSettled([gate.open("job-1", shop), gate.open("job-1", other)]);
  assert.deepEqual([first.status, second.status], ["fulfilled", "rejected"]);
  assert.deepEqual(shell.state.providers, ["example-login"]);
  await Promise.all([gate.close("job-1"), gate.open("job-1", other)]);
  assert.deepEqual(shell.state.providers, []);
  assert.deepEqual(Object.keys(shell.state.policy.network_policies), ["approved_1_use_site"]);
});
