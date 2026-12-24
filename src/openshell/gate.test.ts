import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { closedPolicy, fakeOpenShell } from "./fake.ts";
import { createGate } from "./gate.ts";
import { type Access, networkFor, type Policy } from "./policy.ts";
import type { Shell } from "./shell.ts";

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

test("an approval opens several sites, each with its own guard", async () => {
  const shell = fakeOpenShell();
  const sites = ["example.com", "www.example.com", "account.example.com"];
  const openings = sites.map((site) => ({ type: "use-site" as const, site }));
  await createGate(shell.run).open("job-1", { openings, details: ["email"] });
  assert.deepEqual(
    Object.values(shell.state.policy.network_middlewares).map(({ endpoints }) => endpoints.include),
    sites.map((site) => [site]),
  );
});

test("an approval to send mail is proven with one path, and a live policy that sends without it is refused", async () => {
  const to = [{ name: "Example", address: "privacy@example.com" }];
  const send = { type: "gmail-send" as const, to, subject: "Request", text: "Hello" };
  const mail: Access = {
    openings: [{ type: "gmail-read" }, send],
    details: ["full name", "email"],
  };
  const shell = fakeOpenShell();
  await createGate(shell.run).open("job-1", mail);
  assert.deepEqual(shell.state.providers, ["declawter-gmail"]);
  const [proof] = shell.proven;
  const posts = (policy: Policy | undefined) =>
    Object.values(policy?.network_policies ?? {}).flatMap(({ endpoints = [] }) =>
      endpoints.flatMap(({ rules = [] }) =>
        rules.flatMap(({ allow }) => (allow.method === "POST" ? [allow.path] : [])),
      ),
    );
  for (const policy of [proof?.live, proof?.approved])
    assert.deepEqual(posts(policy), ["/gmail/v1/users/me/messages/send"]);
  const { network_policies } = networkFor(mail);
  const wider = fakeOpenShell({ onSet: (policy) => ({ ...policy, network_policies }) });
  const reads: Access = { openings: [{ type: "gmail-read" }], details: [] };
  await assert.rejects(createGate(wider.run).open("job-1", reads), /differs/);
  assert.ok(isClosed(wider));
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
  const gate = createGate(shell.run, undefined, 0);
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

test("a mailbox that was never connected is named, and any other failure keeps its words", async () => {
  const mail: Access = { openings: [{ type: "gmail-read" }], details: [] };
  for (const [known, message] of [
    ["dummy-site\n", /^Gmail is not connected\. The README of DeClawter says how/],
    ["dummy-site\ndeclawter-gmail\n", /provider attach|no answer/],
    [undefined, /provider attach|no answer/],
  ] as const) {
    const shell = fakeOpenShell({ fails: (command) => command.includes("provider attach") });
    const run: Shell = async (argv) =>
      argv.join(" ") === "openshell provider list --names"
        ? { code: known === undefined ? 1 : 0, stdout: known ?? "", stderr: "" }
        : shell.run(argv);
    await assert.rejects(createGate(run).open("job-1", mail), (problem: Error) => {
      assert.match(problem.message, message);
      return true;
    });
    assert.deepEqual(shell.state.policy.network_policies, {});
  }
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

test("a sandbox with rules that DeClawter does not know is refused", async () => {
  const odd = { ...closedPolicy, network_defaults: { action: "allow" } } as Policy;
  const shell = fakeOpenShell({ start: odd });
  await assert.rejects(createGate(shell.run).open("job-1", shop), /does not know: network_defaults/);
  assert.equal(shell.state.version, 1);
  const { include_workdir: _workdir, ...folders } = closedPolicy.filesystem_policy;
  const vague = { ...closedPolicy, filesystem_policy: folders } as Policy;
  await assert.rejects(createGate(fakeOpenShell({ start: vague }).run).open("job-1", shop), /folder rules/);
});

test("everything closes when the folders or any other rule changed while it opened", async () => {
  const changes: ((policy: Policy) => Policy)[] = [
    (policy) => ({ ...policy, landlock: { compatibility: "off" } }),
    (policy) => ({ ...policy, network_defaults: { action: "allow" } }) as Policy,
    (policy) => ({
      ...policy,
      filesystem_policy: { ...policy.filesystem_policy, read_write: ["/"] },
    }),
  ];
  for (const onSet of changes) {
    const shell = fakeOpenShell({ onSet });
    await assert.rejects(createGate(shell.run).open("job-1", shop), /differs/);
    assert.ok(isClosed(shell));
  }
});

test("a sandbox whose newest policy is not loaded is not opened", async () => {
  const shell = fakeOpenShell();
  shell.state.version = 2;
  await assert.rejects(createGate(shell.run, undefined, 0).open("job-1", shop), /has not loaded/);
  assert.deepEqual(shell.state.providers, []);
  assert.equal(shell.state.version, 2);
});

test("a new sandbox gets 120 tries to load its first policy", async () => {
  const shell = fakeOpenShell();
  shell.state.loaded = 0;
  let reads = 0;
  const run: typeof shell.run = async (argv) => {
    if (argv.includes("--rev") && ++reads === 120) shell.state.loaded = 1;
    return shell.run(argv);
  };
  const proof = await createGate(run, undefined, 0).open("job-1", shop);
  assert.equal(proof.prover, "within_boundary");
});

test("a stop ends the wait for a new sandbox, and nothing opens, also when it loads at that moment", async () => {
  for (const loaded of [0, 1]) {
    const shell = fakeOpenShell();
    shell.state.loaded = loaded;
    const stop = new AbortController();
    let reads = 0;
    const run: typeof shell.run = async (argv) => {
      if (argv.includes("--rev") && ++reads === 1) stop.abort(new Error("Stopped"));
      return shell.run(argv);
    };
    await assert.rejects(createGate(run, undefined, 0).open("job-1", shop, stop.signal), /Stopped/);
    assert.equal(reads, 1);
    assert.deepEqual(shell.state.providers, []);
    assert.equal(shell.state.version, 1);
  }
});

test("a closing that OpenShell did not load is written again", async () => {
  let loads = true;
  const shell = fakeOpenShell({ loads: () => loads });
  const gate = createGate(shell.run);
  await gate.open("job-1", shop);
  loads = false;
  await assert.rejects(gate.close("job-1"), /has not loaded/);
  loads = true;
  await gate.close("job-1");
  assert.ok(isClosed(shell));
});

test("a site that stays open after closing is reported", async () => {
  const start = { ...closedPolicy, ...networkFor(shop) };
  const stubborn = fakeOpenShell({ start });
  const run: typeof stubborn.run = async (argv) => {
    const answer = await stubborn.run(argv);
    if (argv[2] === "set") stubborn.state.policy = structuredClone(start);
    return answer;
  };
  await assert.rejects(createGate(run).close("job-1"), /is still open/);
});

test("a policy of an unknown version, or of another version than the live one, is refused", async () => {
  const later = { ...closedPolicy, version: 2 } as unknown as Policy;
  await assert.rejects(createGate(fakeOpenShell({ start: later }).run).open("job-1", shop), /unknown policy/);
  const shell = fakeOpenShell();
  const run: typeof shell.run = async (argv) => {
    const answer = await shell.run(argv);
    if (!argv.includes("--rev")) return answer;
    return { ...answer, stdout: JSON.stringify({ ...JSON.parse(answer.stdout), active_version: 9 }) };
  };
  await assert.rejects(createGate(run, undefined, 0).open("job-1", shop), /has not loaded/);
});

test("the logins of an approval may come in any order", async () => {
  const mailAndShop: Access = { ...shop, openings: [...shop.openings, { type: "gmail-read" }] };
  const shell = fakeOpenShell();
  await createGate(shell.run).open("job-1", {
    ...mailAndShop,
    login: { name: "alpha", site: "www.example.com" },
  });
  assert.deepEqual(shell.state.providers.toSorted(), ["alpha", "declawter-gmail"]);
});

test("turns that wait for one sandbox all run, also after one that failed", async () => {
  const shell = fakeOpenShell({ prover: { code: 1, result: "exceeds_boundary" } });
  const gate = createGate(shell.run);
  const [opened, closed] = await Promise.allSettled([gate.open("job-1", shop), gate.close("job-1")]);
  assert.deepEqual([opened.status, closed.status], ["rejected", "fulfilled"]);
  assert.ok(isClosed(shell));
  const other = fakeOpenShell();
  const second = createGate(other.run);
  const first = second.open("job-1", shop);
  const closing = second.close("job-1");
  await first;
  await Promise.all([closing, second.open("job-1", shop)]);
  assert.deepEqual(other.state.providers, ["example-login"]);
});

test("no policy file is left on the disk", async () => {
  const shell = fakeOpenShell();
  await createGate(shell.run).open("job-1", shop);
  const files = shell.calls.flat().filter((word) => word.endsWith(".json"));
  assert.ok(files.length >= 3);
  assert.deepEqual(
    files.filter((file) => existsSync(file)),
    [],
  );
});

test("a policy file is for this user alone while it lies on the disk", async () => {
  const shell = fakeOpenShell();
  const modes: number[] = [];
  const run: typeof shell.run = (argv) => {
    for (const file of argv.filter((word) => word.endsWith(".json"))) modes.push(statSync(file).mode & 0o777);
    return shell.run(argv);
  };
  await createGate(run).open("job-1", shop);
  assert.equal(modes.length, 3);
  if (process.platform !== "win32") assert.deepEqual([...new Set(modes)], [0o600]);
});

test("a sandbox starts with every site closed, and its folder rules hold or it does not start", () => {
  const closed = JSON.parse(readFileSync(new URL("../../sandbox/closed.json", import.meta.url), "utf8"));
  assert.deepEqual(closed, {
    version: 1,
    filesystem_policy: {
      include_workdir: false,
      read_only: ["/usr", "/lib", "/lib64", "/bin", "/etc", "/opt", "/proc", "/dev/urandom"],
      read_write: ["/sandbox", "/agent", "/tmp", "/dev/null", "/dev/shm"],
    },
    landlock: { compatibility: "hard_requirement" },
    network_policies: {},
  });
});
