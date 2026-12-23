import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeOpenShell } from "./fake.ts";
import { createGate } from "./gate.ts";
import type { Access, Policy } from "./policy.ts";

const shop: Access = {
  openings: [{ type: "use-site", site: "www.example.com" }],
  details: ["email"],
  login: "example-login",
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
