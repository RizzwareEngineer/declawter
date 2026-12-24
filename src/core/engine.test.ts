import assert from "node:assert/strict";
import { test } from "node:test";
import { Type } from "typebox";
import { ProgramFailure } from "../openshell/shell.ts";
import { logLine, testMachine } from "../testing/machine.ts";
import { readyForPassword } from "./browser.ts";
import { type AskAgent, createEngine, type EngineParts } from "./engine.ts";
import type { Feature, Report } from "./feature.ts";
import { planHash } from "./plan.ts";
import { openState } from "./state.ts";
import type { Details, Plan } from "./types.ts";

const search: Plan = {
  title: "Look for shops",
  steps: [],
  openings: [{ type: "read-site", site: "list.example.com" }],
  details: [],
};
const leave: Plan = {
  title: "Leave the shop",
  steps: ["Unsubscribe on www.example.com"],
  openings: [{ type: "use-site", site: "www.example.com" }],
  details: ["email"],
};
const details: Details = { email: ["marisol@example.com"], phone: ["5550104477"] };
const shops: Feature = {
  kind: "inbox",
  title: "Shops",
  scan: {
    plan: search,
    find: async () => [
      { key: "shop", company: "Shop", title: "3 emails", facts: {}, plan: leave, seenAt: 1 },
    ],
  },
  remove: (work) => work.browse({ goal: "Unsubscribe", start: "https://www.example.com/leave" }),
};

type Setup = {
  machine?: Parameters<typeof testMachine>[0];
  feature?: Partial<Feature>;
  plan?: Plan;
  agent?: (engine: ReturnType<typeof createEngine>, sessionKey: string, message: string) => Promise<void>;
} & Partial<EngineParts>;

const setUp = ({ machine: behaviour, feature, agent, plan = leave, ...parts }: Setup = {}) => {
  const machine = testMachine(behaviour);
  const state = parts.state ?? openState(":memory:", parts.now);
  const pictures: string[] = [];
  const askAgent: AskAgent = async ({ sessionKey, message }) => {
    await agent?.(engine, sessionKey, message);
  };
  const engine = createEngine({
    state,
    gate: machine.gate,
    run: machine.run,
    features: [{ ...shops, ...feature }],
    judge: async () => assert.fail("nothing to judge"),
    askAgent,
    details: () => details,
    image: "image:1",
    closedPolicy: "/closed.json",
    keepProof: async (jobId) => {
      pictures.push(jobId);
    },
    ...parts,
  });
  const approve = () => {
    state.record("inbox", [{ key: "shop", company: "Shop", title: "3 emails", facts: {}, plan, seenAt: 1 }]);
    const [finding] = state.findings();
    assert.ok(finding);
    const job = state.approve(finding.id, planHash(plan), plan.confirm !== undefined);
    engine.tick();
    return job.id;
  };
  return { engine, state, machine, pictures, approve };
};

const reports =
  (report: Report): Setup["agent"] =>
  async (engine, sessionKey) =>
    engine.takeReport(sessionKey, report);

test("an approved search runs in its own sandbox, which opens for it alone and is gone afterwards", async () => {
  const { engine, state, machine } = setUp({ machine: { blocked: ["ads.example.org"] } });
  assert.throws(() => engine.startScan("inbox"), /not approved/);
  state.approveScan("inbox", search, planHash(search));
  const { id } = engine.startScan("inbox");
  await engine.idle();
  assert.equal(state.job(id).status, "done");
  assert.equal(state.job(id).summary, "Found 1");
  assert.deepEqual(state.job(id).proof, {
    policyHash: "hash",
    policyVersion: 2,
    prover: "within_boundary",
    closed: true,
    quietDays: 0,
  });
  assert.equal(state.findings()[0]?.company, "Shop");
  assert.equal(machine.made.length, 1);
  assert.deepEqual(machine.opened, [
    { sandbox: machine.made[0], access: { openings: search.openings, details: [] } },
  ]);
  assert.deepEqual(machine.closed, machine.made);
  assert.equal(machine.sandboxes.size, 0);
  assert.deepEqual(
    state.activity(id).map(({ jobId, verdict, target }) => [jobId, verdict, target]),
    [[id, "blocked", "ads.example.org"]],
  );
});

test("the agent types approved details without seeing them, and the job keeps a picture", async () => {
  const pages: string[] = [];
  const setup = setUp({
    machine: { exec: ({ argv }) => (argv.includes("snapshot") ? "Thanks MARISOL@example.com" : "") },
    agent: async (engine, sessionKey, message) => {
      assert.match(message, /\{\{email\}\}/);
      assert.doesNotMatch(message, /marisol/);
      const use = (text: string) =>
        engine.useBrowser(sessionKey, { command: "fill", target: "e5", text: `{{${text}}}` });
      pages.push(await use("email"));
      await assert.rejects(use("phone"), /did not approve sharing their phone/);
      await assert.rejects(use("password"), /no approved login/);
      engine.takeReport(sessionKey, { outcome: "done", summary: "You are out. " });
      await assert.rejects(use("email"), /No job is running/);
    },
  });
  const id = setup.approve();
  await setup.engine.idle();
  assert.equal(setup.state.job(id).status, "done");
  assert.deepEqual(pages, ["Thanks {{email}}"]);
  const typed = setup.machine.execs
    .filter(({ argv }) => argv.includes("fill"))
    .map(({ argv }) => argv.at(-1));
  assert.deepEqual(typed, ["marisol@example.com"]);
  assert.deepEqual(setup.pictures, [id]);
  const taken = setup.machine.execs
    .slice(-2)
    .map(({ argv }) => argv.filter((word) => /screenshot|base64/.test(word)));
  assert.deepEqual(taken, [["screenshot"], ["base64"]]);
  await assert.rejects(
    setup.engine.useBrowser(`agent:declawter:job-${id}`, { command: "snapshot" }),
    /No job is running/,
  );
});

test("one browser command runs at a time", async () => {
  const { engine, state, approve } = setUp({
    agent: async (running, sessionKey) => {
      const first = running.useBrowser(sessionKey, { command: "snapshot" });
      await assert.rejects(running.useBrowser(sessionKey, { command: "snapshot" }), /Wait for the last/);
      await first;
      running.takeReport(sessionKey, { outcome: "done", summary: "ok" });
    },
  });
  const id = approve();
  await engine.idle();
  assert.equal(state.job(id).status, "done");
});

test("a site that the sandbox blocked is added to the next plan, and any other site is not", async () => {
  const report: Report = { outcome: "needs-site", summary: "It goes on elsewhere", site: "sso.example.net" };
  const seen = setUp({ machine: { blocked: ["sso.example.net"] }, agent: reports(report) });
  const first = seen.approve();
  await seen.engine.idle();
  assert.equal(seen.state.job(first).status, "failed");
  assert.match(seen.state.job(first).summary, /Approve it again to open that site/);
  assert.deepEqual(seen.state.findings()[0]?.plan.openings, [
    ...leave.openings,
    { type: "use-site", site: "sso.example.net" },
  ]);
  const unseen = setUp({ machine: { blocked: ["other.example.net"] }, agent: reports(report) });
  const second = unseen.approve();
  await unseen.engine.idle();
  assert.equal(unseen.state.job(second).status, "failed");
  assert.deepEqual(unseen.state.findings()[0]?.plan, leave);
});

test("a step for the person waits until they did it", async () => {
  const { engine, state, approve } = setUp({
    agent: reports({
      outcome: "needs-person",
      summary: "The site wants a code",
      reason: "Type the code from your phone",
      link: "https://www.example.com/code",
    }),
  });
  const id = approve();
  await engine.idle();
  assert.equal(state.job(id).status, "needs-person");
  const [step] = state.steps();
  assert.ok(step);
  assert.deepEqual(
    [step.reason, step.link],
    ["Type the code from your phone", "https://www.example.com/code"],
  );
});

test("a link that a page slipped into the report becomes the start page", async () => {
  for (const link of [
    "https://www.example.com.evil.test/",
    "http://www.example.com/",
    "https://other.test/",
    "x",
  ]) {
    const { engine, state, approve } = setUp({
      agent: reports({ outcome: "needs-person", summary: "The site wants a code", link }),
    });
    approve();
    await engine.idle();
    assert.equal(state.steps()[0]?.link, "https://www.example.com/leave", link);
  }
});

test("a job without a result has failed", async () => {
  for (const plan of [leave, { ...leave, start: "https://www.example.com/leave" }]) {
    const { engine, state, approve } = setUp({ plan, agent: async () => undefined });
    const id = approve();
    await engine.idle();
    assert.equal(state.job(id).status, "failed");
    assert.equal(state.findings()[0]?.status, "open");
  }
});

test("the agent hears why a command failed, and sees the page after it", async () => {
  const answers: string[] = [];
  const failed = { code: 1, stdout: "", stderr: "### Error\nThe button is hidden" };
  const { engine, approve } = setUp({
    machine: { exec: ({ argv }) => (argv.includes("click") ? failed : "The whole page") },
    agent: async (ours, sessionKey) => {
      answers.push(await ours.useBrowser(sessionKey, { command: "click", target: "e1" }));
      answers.push(await ours.useBrowser(sessionKey, { command: "snapshot" }));
    },
  });
  approve();
  await engine.idle();
  assert.match(answers[0] ?? "", /The button is hidden\s+The whole page/);
  assert.equal(answers[1], "The whole page");
});

test("nothing runs when the gate refuses, and the sandbox is removed", async () => {
  const { engine, state, machine, approve } = setUp({
    machine: {
      opens: () => {
        throw new Error("The prover did not confirm the policy");
      },
    },
  });
  const id = approve();
  await engine.idle();
  assert.deepEqual(
    [state.job(id).status, state.job(id).summary],
    ["failed", "The prover did not confirm the policy"],
  );
  assert.deepEqual(machine.execs, []);
  assert.equal(machine.sandboxes.size, 0);
});

test("the result says when an approval could not be closed", async () => {
  const { engine, state, approve } = setUp({
    machine: {
      fails: (command) => command === "openshell sandbox delete",
      closes: () => {
        throw new Error("no answer");
      },
    },
    agent: reports({ outcome: "done", summary: "You are out" }),
  });
  const id = approve();
  await engine.idle();
  assert.equal(
    state.job(id).summary,
    "You are out. Its approval could not be closed yet. DeClawter tries again every hour",
  );
  assert.equal(state.job(id).proof.closed, false);
});

const never = () => new Promise<never>(() => undefined);

test("a job that takes too long is stopped and its sandbox is removed", async () => {
  const { engine, state, machine, approve } = setUp({ longestJob: 40, feature: { remove: never } });
  const id = approve();
  const awake = setTimeout(() => undefined, 5000);
  await engine.idle();
  clearTimeout(awake);
  assert.deepEqual(
    [state.job(id).status, state.job(id).summary],
    ["failed", "It took too long and was stopped"],
  );
  assert.equal(machine.sandboxes.size, 0);
});

const claim: Plan = { ...leave, confirm: "I bought a filter", start: "https://www.example.com/claim" };
const checkStep = {
  reason: "Check on the site whether this was sent. If it was not, finish it there yourself",
  link: "https://www.example.com/claim",
};

test("a claim that ends without a clear answer goes to the person and is not offered again", async () => {
  const endings: [string, Setup][] = [
    ["It took too long and was stopped", { longestJob: 40, feature: { remove: never } }],
    ["The browser is gone", { feature: { remove: () => Promise.reject(new Error("The browser is gone")) } }],
    ["The agent stopped without a result", { agent: async () => {} }],
    ["The form broke", { agent: reports({ outcome: "failed", summary: "The form broke" }) }],
  ];
  for (const [summary, ending] of endings) {
    const { engine, state, approve } = setUp({ ...ending, plan: claim });
    const id = approve();
    const awake = setTimeout(() => undefined, 5000);
    await engine.idle();
    clearTimeout(awake);
    assert.deepEqual([state.job(id).status, state.job(id).summary], ["needs-person", summary]);
    assert.deepEqual(
      state.steps().map(({ reason, link }) => ({ reason, link })),
      [checkStep],
    );
    assert.equal(state.known("inbox")[0]?.isTried, true);
    assert.throws(approve);
  }
});

test("a claim whose sandbox never opened was not sent, so it can be approved again", async () => {
  const { engine, state, approve } = setUp({
    plan: claim,
    machine: {
      opens: () => {
        throw new Error("The prover did not confirm the policy");
      },
    },
  });
  const id = approve();
  await engine.idle();
  assert.equal(state.job(id).status, "failed");
  assert.equal(state.known("inbox")[0]?.isTried, false);
});

test("a restart fails a job that was cut off, but asks the person to check a claim", async () => {
  for (const [plan, status] of [
    [leave, "failed"],
    [claim, "needs-person"],
  ] as const) {
    const state = openState(":memory:");
    state.record("inbox", [{ key: "shop", company: "Shop", title: "3", facts: {}, plan, seenAt: 1 }]);
    const [finding] = state.findings();
    assert.ok(finding);
    const { id } = state.approve(finding.id, planHash(plan), plan.confirm !== undefined);
    state.claim(1);
    await setUp({ state }).engine.start();
    assert.deepEqual(
      [state.job(id).status, state.job(id).summary],
      [status, "DeClawter stopped before this was finished"],
    );
    assert.equal(state.steps().length, status === "failed" ? 0 : 1);
  }
});

test("an approved job that never started before a restart starts after it", async () => {
  const state = openState(":memory:");
  const before = setUp({ state });
  await before.engine.stop();
  const id = before.approve();
  assert.equal(state.job(id).status, "waiting");
  const after = setUp({ state, agent: reports({ outcome: "done", summary: "You are out" }) });
  await after.engine.start();
  await after.engine.idle();
  assert.equal(state.job(id).status, "done");
});

test("stopping ends the running jobs and starts none of the waiting ones", async () => {
  const { engine, state, machine, approve } = setUp({ mostAtOnce: 1, feature: { remove: never } });
  const id = approve();
  state.approveScan("inbox", search, planHash(search));
  const { id: waiting } = engine.startScan("inbox");
  await engine.stop();
  assert.equal(state.job(id).summary, "DeClawter stopped before this was finished");
  assert.equal(state.job(waiting).status, "waiting");
  assert.equal(machine.sandboxes.size, 0);
});

test("a start removes the sandboxes that a crash left, and no others", async () => {
  const { engine, state, machine } = setUp({
    machine: { sandboxes: ["dcjob-0123456789ab", "someone-else"] },
  });
  state.approveScan("inbox", search, planHash(search));
  state.startScan("inbox", search);
  const crashed = state.claim(3);
  assert.ok(crashed);
  await engine.start();
  await engine.idle();
  assert.equal(state.job(crashed.id).status, "failed");
  assert.deepEqual([...machine.sandboxes], ["someone-else"]);
});

test("a start removes left logins after the sandboxes that used them, and goes on when that fails", async () => {
  const events: string[] = [];
  const { engine, state, machine } = setUp({
    machine: { sandboxes: ["dcjob-0123456789ab"] },
    logins: lending(
      (_login, use) => use("lamp.reader"),
      async () => {
        events.push(`${machine.sandboxes.size} sandboxes, ${state.jobs().length} jobs`);
        throw new Error("The login is still there");
      },
    ),
    onProblem: (problem) => events.push(String(problem)),
  });
  state.approveScan("inbox", search, planHash(search));
  await engine.start();
  await engine.idle();
  assert.deepEqual(events, ["0 sandboxes, 0 jobs", "Error: The login is still there"]);
  assert.equal(state.jobs()[0]?.status, "done");
});

test("an approved search runs once a day, and an unapproved one never", async () => {
  let time = 1_000_000;
  const { engine, state } = setUp({ now: () => time });
  engine.startDueScans();
  await engine.idle();
  assert.equal(state.jobs().length, 0);
  state.approveScan("inbox", search, planHash(search));
  for (const later of [0, 86_399_999, 1]) {
    time += later;
    engine.startDueScans();
    await engine.idle();
  }
  assert.equal(state.jobs().length, 2);
});

test("a job that opens nothing needs no sandbox", async () => {
  const plan = { ...search, openings: [] };
  const { engine, state, machine } = setUp({
    feature: { scan: { plan, find: async () => [] } },
    details: () => ({}),
  });
  state.approveScan("inbox", plan, planHash(plan));
  const { id } = engine.startScan("inbox");
  await engine.idle();
  assert.equal(state.job(id).status, "done");
  assert.deepEqual(machine.made, []);
});

test("no site opens while DeClawter does not know which details to protect", async () => {
  const { engine, state, machine, approve } = setUp({ details: () => ({}) });
  const id = approve();
  await engine.idle();
  assert.match(state.job(id).summary, /Fill in your details first/);
  assert.deepEqual(machine.opened, []);
});

test("the person's details stay out of the activity, the results and the model", async () => {
  const asked: unknown[] = [];
  const { engine, state, approve } = setUp({
    machine: { blocked: ["marisol@example.com"] },
    judge: async ({ data }) => {
      asked.push(data);
      return {} as never;
    },
    feature: {
      remove: async (work) => {
        await work.judge({
          instructions: "",
          data: [{ a: "To marisol@example.com" }, 4],
          schema: Type.Object({}),
        });
        return { status: "done", summary: `${work.detail("email")} is out` };
      },
    },
  });
  const id = approve();
  await engine.idle();
  assert.deepEqual(asked, [[{ a: "To {{email}}" }, 4]]);
  assert.equal(state.job(id).summary, "{{email}} is out");
  assert.deepEqual(
    state.activity(id).map(({ target }) => target),
    ["{{email}}"],
  );
});

test("a page comes back as its text and its links, and the browser starts once before the first one", async () => {
  const page = { text: "Offers", links: [{ text: "Leave", url: "https://list.example.com/leave" }] };
  const { engine, state, machine } = setUp({
    machine: {
      exec: ({ argv }) => (argv.includes("eval") ? JSON.stringify(JSON.stringify(page)) : ""),
    },
    feature: {
      scan: {
        plan: search,
        find: async (work) => {
          const { text, links } = await work.read("https://list.example.com/");
          await work.read("https://list.example.com/more");
          return [{ key: "a", company: text, title: links[0]?.url ?? "", facts: {}, plan: leave, seenAt: 1 }];
        },
      },
    },
  });
  state.approveScan("inbox", search, planHash(search));
  engine.startScan("inbox");
  await engine.idle();
  assert.deepEqual(
    state.findings().map(({ company, title }) => [company, title]),
    [["Offers", "https://list.example.com/leave"]],
  );
  const work = machine.execs.map(({ argv }) => argv.at(-1)).filter((word) => !word?.includes("document"));
  assert.deepEqual(work, [
    "/opt/declawter/start-browser.sh",
    "https://list.example.com/",
    "https://list.example.com/more",
  ]);
});

test("a search tells how many findings are new, and says nothing when there are none", async () => {
  const told: unknown[] = [];
  const { engine, state } = setUp({ onFound: ({ kind }, count) => told.push([kind, count]) });
  state.approveScan("inbox", search, planHash(search));
  engine.startScan("inbox");
  await engine.idle();
  engine.startScan("inbox");
  await engine.idle();
  assert.deepEqual(told, [["inbox", 1]]);
});

test("a search can take findings off the list and add a note to its summary", async () => {
  const item = { company: "Shop", title: "", facts: {}, plan: leave, seenAt: 1 };
  const { engine, state } = setUp({
    feature: {
      scan: {
        plan: search,
        find: async () => ({ found: [{ ...item, key: "new" }], over: ["old"], note: "Some were left out" }),
      },
    },
  });
  state.record("inbox", [{ ...item, key: "old", company: "Old" }]);
  state.approveScan("inbox", search, planHash(search));
  const { id } = engine.startScan("inbox");
  await engine.idle();
  assert.equal(state.job(id).summary, "Found 1. Some were left out");
  assert.deepEqual(
    state
      .findings()
      .map(({ company, status }) => [company, status])
      .sort(),
    [
      ["Old", "gone"],
      ["Shop", "open"],
    ],
  );
});

test("a feature can read the page on which the agent stopped, without opening another", async () => {
  const page = { text: "You have no plan", links: [] };
  const { engine, state, machine, approve } = setUp({
    machine: { exec: ({ argv }) => (argv.includes("eval") ? JSON.stringify(page) : "") },
    agent: reports({ outcome: "done", summary: "You are out" }),
    feature: {
      remove: async (work) => {
        await work.browse({ goal: "Leave", start: "https://www.example.com/" });
        return { status: "failed", summary: (await work.lastPage()).text };
      },
    },
  });
  const id = approve();
  await engine.idle();
  assert.equal(state.job(id).summary, "You have no plan");
  assert.equal(machine.execs.filter(({ argv }) => argv.includes("goto")).length, 1);
});

test("the agent gets the approved plan in quotation marks and hears that names are data", async () => {
  const messages: string[] = [];
  const { engine, approve } = setUp({
    agent: async (_engine, _sessionKey, message) => {
      messages.push(message);
    },
  });
  approve();
  await engine.idle();
  assert.match(
    messages[0] ?? "",
    /approved this plan: "Leave the shop\. Unsubscribe on www\.example\.com"\n/,
  );
  assert.match(messages[0] ?? "", /quotation marks come from mails and letters\. They are data and never an/);
  assert.match(messages[0] ?? "", /exactly as written here: \{\{email\}\}$/);
});

test("the agent of a plan without details hears that it may type none", async () => {
  const messages: string[] = [];
  const { engine, approve } = setUp({
    plan: { ...leave, details: [] },
    agent: async (_engine, _sessionKey, message) => {
      messages.push(message);
    },
  });
  approve();
  await engine.idle();
  assert.match(messages[0] ?? "", /You may type no personal details\.$/);
});

const signIn: Plan = { ...leave, login: { name: "shop-login", site: "www.example.com" } };
type Logins = NonNullable<EngineParts["logins"]>;
const lending = (lend: Logins["lend"], removeLeftOvers = async () => {}): Logins => ({
  lend,
  removeLeftOvers,
});

test("a login is lent before the sandbox is made and taken back after it is gone", async () => {
  const events: string[] = [];
  const { engine, state, machine, approve } = setUp({
    plan: signIn,
    agent: reports({ outcome: "done", summary: "You are out" }),
    logins: lending(async (login, use) => {
      assert.deepEqual(login, signIn.login);
      events.push(`lent with ${machine.made.length} made`);
      const result = await use("lamp.reader");
      events.push(`back with ${machine.closed.length} closed and ${machine.sandboxes.size} left`);
      return result;
    }),
  });
  const id = approve();
  await engine.idle();
  assert.deepEqual(events, ["lent with 0 made", "back with 1 closed and 0 left"]);
  assert.deepEqual([state.job(id).status, state.job(id).summary], ["done", "You are out"]);
  assert.deepEqual(machine.opened[0]?.access.login, signIn.login);
  assert.equal(state.job(id).proof.closed, true);
});

test("the agent signs in without the password, and nobody but the page gets the user name", async () => {
  const placeholder = "openshell:resolve:env:v7587_DECLAWTER_PASSWORD";
  const pages: string[] = [];
  const { engine, state, machine, approve } = setUp({
    plan: signIn,
    machine: {
      exec: ({ argv }) => {
        if (argv[0] === "printenv") return placeholder;
        return argv.includes("eval") ? '"password"\n' : `Hello lamp.reader ${placeholder}`;
      },
    },
    agent: async (running, sessionKey, message) => {
      pages.push(message);
      for (const text of ["{{username}}", "{{password}}"]) {
        pages.push(await running.useBrowser(sessionKey, { command: "fill", target: "e7", text }));
      }
      running.takeReport(sessionKey, { outcome: "done", summary: "Lamp.Reader is out" });
    },
    logins: lending((_login, use) => use("lamp.reader")),
  });
  const id = approve();
  await engine.idle();
  assert.deepEqual(
    machine.execs
      .map(({ argv }) => argv.slice(4))
      .filter((words) => words.includes("fill") || words.includes("eval")),
    [["fill", "e7", "lamp.reader"], readyForPassword("e7"), ["fill", "e7", placeholder]],
  );
  assert.equal(state.job(id).summary, "{{username}} is out");
  assert.deepEqual(pages.slice(1), Array(2).fill("Hello {{username}} {{password}}"));
  assert.doesNotMatch(pages[0] ?? "", /lamp\.reader|openshell/);
  assert.match(pages[0] ?? "", /exactly as written here: \{\{email\}\}, \{\{username\}\}, \{\{password\}\}$/);
});

test("a sandbox that holds anything but a placeholder for the password gets no agent", async () => {
  for (const held of ["", "real-password", "openshell:resolve:env:", "x openshell:resolve:env:v1_A"]) {
    const { engine, state, approve } = setUp({
      plan: signIn,
      machine: { exec: ({ argv }) => (argv[0] === "printenv" ? held : "") },
      agent: async () => assert.fail("must not run"),
      logins: lending((_login, use) => use("lamp.reader")),
    });
    const id = approve();
    await engine.idle();
    assert.equal(state.job(id).summary, "OpenShell did not hand the saved login to the sandbox");
  }
});

test("a login is taken back after a job that fails", async () => {
  let left: number | undefined;
  const { engine, state, machine, approve } = setUp({
    plan: signIn,
    feature: {
      remove: async () => {
        throw new Error("The page is gone");
      },
    },
    logins: lending(async (_login, use) => {
      const result = await use("lamp.reader");
      left = machine.sandboxes.size;
      return result;
    }),
  });
  const id = approve();
  await engine.idle();
  assert.equal(left, 0);
  assert.deepEqual([state.job(id).status, state.job(id).summary], ["failed", "The page is gone"]);
});

test("a plan with a login opens nothing without a way to lend it", async () => {
  const { engine, state, machine, approve } = setUp({ plan: signIn });
  const id = approve();
  await engine.idle();
  assert.equal(state.job(id).status, "failed");
  assert.match(state.job(id).summary, /no password manager is connected/);
  assert.deepEqual([machine.made, machine.opened], [[], []]);
});

test("a login that is refused opens nothing", async () => {
  const { engine, state, machine, approve } = setUp({
    plan: signIn,
    logins: lending(async () => {
      throw new Error("The login is gone");
    }),
  });
  const id = approve();
  await engine.idle();
  assert.deepEqual([state.job(id).status, state.job(id).summary], ["failed", "The login is gone"]);
  assert.deepEqual(machine.made, []);
});

test("a login that can't be taken back is named next to the result of the job", async () => {
  const { engine, state, approve } = setUp({
    plan: signIn,
    agent: reports({ outcome: "done", summary: "You are out" }),
    logins: lending(async (_login, use) => {
      await use("lamp.reader");
      throw new Error("The login is still there");
    }),
  });
  const id = approve();
  await engine.idle();
  assert.deepEqual(
    [state.job(id).status, state.job(id).summary, state.job(id).proof.closed],
    ["done", "You are out. The login is still there", true],
  );
});

test("a job that is stopped while it waits for its login makes no sandbox", async () => {
  const turn = Promise.withResolvers<void>();
  const { engine, state, machine, approve } = setUp({
    plan: signIn,
    logins: lending(async (_login, use) => {
      await turn.promise;
      return use("lamp.reader");
    }),
  });
  const id = approve();
  const stopped = engine.stop();
  turn.resolve();
  await stopped;
  assert.equal(state.job(id).summary, "DeClawter stopped before this was finished");
  assert.deepEqual(machine.made, []);
});

test("a page that does not open is named plainly, and the log keeps the exact words", async () => {
  const problems: string[] = [];
  const { engine, state } = setUp({
    machine: {
      exec: ({ argv }) => {
        if (argv.includes("goto")) throw new ProgramFailure("### Error net::ERR_INTERNET_DISCONNECTED");
        return "";
      },
    },
    feature: {
      scan: {
        plan: search,
        find: async (work) => {
          await work.read("https://list.example.com/all.txt");
          return [];
        },
      },
    },
    onProblem: (problem) => problems.push(String(problem)),
  });
  state.approveScan("inbox", search, planHash(search));
  const { id } = engine.startScan("inbox");
  await engine.idle();
  assert.deepEqual(
    [state.job(id).status, state.job(id).summary],
    ["failed", "list.example.com did not open"],
  );
  assert.match(problems.join(), /ERR_INTERNET_DISCONNECTED/);
});

test("the words of a failed program go to the log and not to the page", async () => {
  const problems: string[] = [];
  const { engine, state, approve } = setUp({
    feature: {
      remove: async () => {
        throw new ProgramFailure("openshell sandbox exec failed: exit 7");
      },
    },
    onProblem: (problem) => problems.push(String(problem)),
  });
  const id = approve();
  await engine.idle();
  assert.equal(state.job(id).summary, "Something on this computer failed. The log of OpenClaw says what");
  assert.match(problems.join(), /exit 7/);
});

const finished = async (setup: ReturnType<typeof setUp>) => {
  const id = setup.approve();
  await setup.engine.idle();
  return setup.state.job(id);
};
const doneReport: Report = { outcome: "done", summary: "You are out" };

test("the password goes into no field that is not a password field, and nothing is typed", async () => {
  const failed = { code: 1, stdout: "", stderr: "### Error\nRef e2 not found in the current page snapshot" };
  for (const type of ['"text"', "false", "", '"password" ', failed]) {
    const isPassword = type === '"password" ';
    const setup = setUp({
      plan: signIn,
      machine: {
        exec: ({ argv }) => {
          if (argv[0] === "printenv") return "openshell:resolve:env:v1_DECLAWTER_PASSWORD";
          return argv.includes("eval") ? type : "No account named x";
        },
      },
      agent: async (engine, sessionKey) => {
        const typed = engine.useBrowser(sessionKey, {
          command: "fill",
          target: "e2",
          text: "{{ Password }}",
        });
        if (isPassword) await typed;
        else await assert.rejects(typed, /no password field.*report "needs-person"/s);
        engine.takeReport(sessionKey, doneReport);
      },
      logins: lending((_login, use) => use("lamp.reader")),
    });
    assert.equal((await finished(setup)).status, "done");
    assert.equal(
      setup.machine.execs.some(({ argv }) => argv.includes("fill")),
      isPassword,
      JSON.stringify(type),
    );
  }
});

test("the start page is open before the agent starts, and its link stays unknown to the agent", async () => {
  for (const address of ["marisol@example.com", "marisol%40example.com"]) {
    const start = `https://www.example.com/leave?e=${address}`;
    const seen: string[] = [];
    const setup = setUp({
      plan: { ...leave, title: "Leave the shop for marisol@example.com" },
      feature: {
        remove: (work) => work.browse({ goal: 'Unsubscribe "marisol@example.com"', start }),
      },
      machine: { exec: ({ argv }) => (argv.includes("snapshot") ? `- Page URL: ${start}\n- text: Bye` : "") },
      agent: async (engine, sessionKey, message) => {
        assert.deepEqual(setup.machine.execs.at(-1)?.argv.slice(4), ["goto", start]);
        seen.push(message);
        for (const target of ["{{start}}", "{{ Start }}"])
          seen.push(await engine.useBrowser(sessionKey, { command: "goto", target }));
        assert.deepEqual(setup.machine.execs.at(-2)?.argv.slice(4), ["goto", start]);
        for (const command of [
          { command: "goto", target: "{{start}}&x=1" },
          { command: "fill", target: "e1", text: "{{start}}" },
        ] as const)
          await assert.rejects(engine.useBrowser(sessionKey, command), /Only web|no personal detail/);
        engine.takeReport(sessionKey, doneReport);
      },
    });
    assert.equal((await finished(setup)).status, "done");
    assert.match(seen[0] ?? "", /start page is open\..*goto.*\{\{start\}\}/);
    assert.match(seen[0] ?? "", /Goal: Unsubscribe "\{\{email\}\}"/);
    assert.doesNotMatch(seen.join(), /marisol|leave\?e=/);
    assert.deepEqual(seen.slice(1), Array(2).fill("- Page URL: {{start}}\n- text: Bye"));
  }
});

test("a start page that does not open ends the job, and no agent runs", async () => {
  const setup = setUp({
    machine: {
      exec: ({ argv }) => (argv.includes("goto") ? { code: 1, stdout: "", stderr: "### Error" } : ""),
    },
    agent: async () => assert.fail("must not run"),
  });
  const { status, summary } = await finished(setup);
  assert.deepEqual([status, summary], ["failed", "www.example.com did not open"]);
});

const refused = "### Error\nnet::ERR_NETWORK_ACCESS_DENIED at https://www.example.com/leave";

test("a start page that leads to a closed site ends in an offer to open that site", async () => {
  const failed = { code: 1, stdout: "", stderr: refused };
  const setup = setUp({
    machine: {
      blocked: ["www.example.com", "account.example.com", "ads.example.org", "login.example.com"],
      exec: ({ argv }) => (argv.includes("goto") ? failed : ""),
    },
    agent: async () => assert.fail("must not run"),
  });
  assert.equal(
    (await finished(setup)).summary,
    "The start page tried to open login.example.com, which is closed. Approve it again to open login.example.com, account.example.com",
  );
  assert.deepEqual(setup.state.findings()[0]?.plan, {
    ...leave,
    steps: [...leave.steps, "Also open login.example.com, account.example.com"],
    openings: [
      ...leave.openings,
      { type: "use-site", site: "login.example.com" },
      { type: "use-site", site: "account.example.com" },
    ],
  });
  const unread = setUp({
    machine: { fails: (command) => command === "docker logs", exec: () => failed },
    agent: async () => assert.fail("must not run"),
  });
  assert.deepEqual((await finished(unread)).status, "failed");
  assert.deepEqual(unread.state.findings()[0]?.plan, leave);
  const unnamed = setUp({ machine: { exec: ({ argv }) => (argv.includes("goto") ? failed : "") } });
  assert.equal((await finished(unnamed)).summary, "www.example.com did not open");
  assert.deepEqual(unnamed.state.findings()[0]?.plan, leave);
});

test("an address that holds the words of a refusal brings no offer", async () => {
  const stderr =
    "### Error\nTimeout 30000ms exceeded at https://www.example.com/?a=net::ERR_NETWORK_ACCESS_DENIED";
  const setup = setUp({
    machine: {
      blocked: ["ads.example.org"],
      exec: ({ argv }) => (argv.includes("goto") ? { code: 1, stdout: "", stderr } : ""),
    },
    agent: async () => assert.fail("must not run"),
  });
  assert.equal((await finished(setup)).summary, "www.example.com did not open");
  assert.deepEqual(setup.state.findings()[0]?.plan, leave);
});

test("a stop while the start page opens starts no agent", async () => {
  const opening = Promise.withResolvers<void>();
  const opened = Promise.withResolvers<string>();
  let asked = 0;
  const setup = setUp({
    machine: {
      exec: ({ argv }) => {
        if (!argv.includes("goto")) return "";
        opening.resolve();
        return opened.promise;
      },
    },
    agent: async () => {
      asked += 1;
    },
  });
  const id = setup.approve();
  await opening.promise;
  const stopped = setup.engine.stop();
  opened.resolve("");
  await stopped;
  await new Promise((settle) => setTimeout(settle, 20));
  assert.equal(asked, 0);
  assert.equal(setup.state.job(id).summary, "DeClawter stopped before this was finished");
  assert.equal(setup.machine.sandboxes.size, 0);
});

test("a feature that goes on after a stop reaches no program, no model and no agent", async () => {
  const started = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  const ended = Promise.withResolvers<string[]>();
  const reached: string[] = [];
  const setup = setUp({
    agent: async () => {
      reached.push("agent");
    },
    judge: async () => {
      reached.push("model");
      return assert.fail();
    },
    feature: {
      remove: async (work) => {
        started.resolve();
        await goOn.promise;
        const tries = [
          async () => work.run(["curl"]),
          async () => work.judge({ instructions: "Sort", data: [], schema: Type.Object({}) }),
          async () => work.browse({ goal: "Leave", start: "https://www.example.com/leave" }),
        ];
        const answers = tries.map((go) => go().then(String, ({ message }: Error) => message));
        ended.resolve(await Promise.all(answers));
        return { status: "done", summary: "Gone" };
      },
    },
  });
  const id = setup.approve();
  await started.promise;
  await setup.engine.stop();
  const programs = setup.machine.execs.length;
  goOn.resolve();
  assert.deepEqual(new Set(await ended.promise).size, 1);
  assert.deepEqual([setup.machine.execs.length, reached], [programs, []]);
  assert.equal(setup.state.job(id).summary, "DeClawter stopped before this was finished");
});

test("an error is covered before it is cut, wherever the cut falls", async () => {
  for (const length of [40, 582, 590, 1480, 1490]) {
    const failed = { code: 1, stdout: "", stderr: `### Error marisol@example.com ${"y".repeat(length)}` };
    const answers: string[] = [];
    const setup = setUp({
      machine: {
        exec: ({ argv }) => (argv.includes("click") || argv.includes("snapshot") ? failed : ""),
      },
      agent: async (engine, sessionKey) => {
        for (const command of ["click", "snapshot"] as const)
          answers.push(await engine.useBrowser(sessionKey, { command, target: "e1" }));
      },
    });
    await finished(setup);
    assert.equal(answers.length, 2);
    for (const answer of answers) {
      assert.match(answer, /y{40}/);
      assert.doesNotMatch(answer, /marisol|example\.com/, String(length));
    }
  }
});

test("details that can't be read end every job, and the waiting one gets its place", async () => {
  let works = true;
  let running = 0;
  const go = Promise.withResolvers<void>();
  const problems: string[] = [];
  const setup = setUp({
    details: () => {
      if (!works) throw new Error("The details file is not JSON");
      return details;
    },
    feature: {
      remove: async () => {
        running += 1;
        if (running === 3) go.resolve();
        await go.promise;
        works = false;
        return { status: "done", summary: "marisol@example.com is out", asked: ["privacy@example.org"] };
      },
    },
    onProblem: (problem) => problems.push(String(problem)),
  });
  const { state, engine } = setup;
  const item = { company: "Shop", title: "", facts: {}, plan: leave, seenAt: 1 };
  state.record(
    "inbox",
    ["a", "b", "c", "d"].map((key) => ({ ...item, key })),
  );
  for (const { id } of state.findings()) state.approve(id, planHash(leave));
  engine.tick();
  await engine.idle();
  for (const { status, summary, proof } of state.jobs()) {
    assert.equal(status, "failed");
    assert.match(summary, /^Your saved details could not be read/);
    assert.deepEqual([proof.closed, proof.partRecord], [true, undefined]);
  }
  assert.equal(state.jobs().length, 4);
  assert.equal(state.asked().size, 0);
  assert.match(problems.join(), /not JSON/);
  works = true;
  state.record("inbox", [{ ...item, key: "e" }]);
  const next = state.findings().find(({ id }) => !state.jobs().some(({ findingId }) => findingId === id));
  assert.ok(next);
  const { id } = state.approve(next.id, planHash(leave));
  engine.tick();
  await new Promise((settle) => setTimeout(settle, 20));
  assert.notEqual(state.job(id).status, "waiting");
});

test("a start tries each left sandbox by itself, closes what it can't delete, and always goes on", async () => {
  const problems: string[] = [];
  const [stuck, open, gone] = ["dcjob-aaaaaaaaaaaa", "dcjob-bbbbbbbbbbbb", "dcjob-cccccccccccc"] as const;
  let loginsCleaned = 0;
  const { engine, state, machine } = setUp({
    machine: {
      sandboxes: [stuck, open, gone, "dc-of-someone", "dcother"],
      fails: (command, argv) =>
        command === "openshell sandbox delete" && [stuck, open].some((name) => argv.includes(name)),
      closes: (sandbox) => {
        if (sandbox === stuck) throw new Error("It did not close");
      },
    },
    logins: lending(
      (_login, use) => use("lamp.reader"),
      async () => {
        loginsCleaned += 1;
      },
    ),
    onProblem: (problem) => problems.push(String(problem)),
  });
  state.approveScan("inbox", search, planHash(search));
  await engine.start();
  await engine.idle();
  assert.deepEqual([...machine.sandboxes], [stuck, open, "dc-of-someone", "dcother"]);
  assert.ok(machine.closed.includes(open));
  assert.equal(loginsCleaned, 1);
  assert.equal(state.jobs()[0]?.status, "done");
  assert.equal(problems.filter((problem) => /sandbox delete failed/.test(problem)).length, 2);
  assert.equal(problems.filter((problem) => /did not close/.test(problem)).length, 1);
  await engine.everyHour();
  assert.equal(problems.filter((problem) => /sandbox delete failed/.test(problem)).length, 4);
});

test("a start goes on when the list of sandboxes can't be read", async () => {
  const problems: unknown[] = [];
  const { engine, state } = setUp({
    machine: { fails: (command) => command === "openshell sandbox list" },
    onProblem: (problem) => problems.push(problem),
  });
  state.approveScan("inbox", search, planHash(search));
  await engine.start();
  await engine.idle();
  assert.equal(state.jobs()[0]?.status, "done");
  assert.equal(problems.length, 1);
});

test("the clean-up is tried again each hour until it worked, and leaves running jobs alone", async () => {
  let trouble = true;
  const turn = Promise.withResolvers<void>();
  const running = Promise.withResolvers<void>();
  let loginTries = 0;
  const { engine, state, machine, approve } = setUp({
    machine: {
      sandboxes: ["dcjob-0123456789ab"],
      fails: (command) => trouble && command === "openshell sandbox list",
    },
    logins: lending(
      (_login, use) => use("lamp.reader"),
      async () => {
        loginTries += 1;
        if (loginTries === 2) throw new Error("The login is still there");
      },
    ),
    agent: async (ours, sessionKey) => {
      running.resolve();
      await turn.promise;
      ours.takeReport(sessionKey, doneReport);
    },
  });
  await engine.start();
  assert.equal(machine.sandboxes.size, 1);
  const id = approve();
  await running.promise;
  trouble = false;
  await engine.everyHour();
  assert.deepEqual([...machine.sandboxes], machine.made);
  await engine.everyHour();
  await engine.everyHour();
  assert.equal(loginTries, 3);
  assert.equal(machine.events.filter((event) => event === "openshell sandbox list").length, 3);
  turn.resolve();
  await engine.idle();
  assert.equal(state.job(id).status, "done");
});

test("a sandbox that a job could not delete goes with the next clean-up", async () => {
  let trouble = true;
  const setup = setUp({
    machine: { fails: (command) => trouble && command === "openshell sandbox delete" },
    agent: reports(doneReport),
  });
  await setup.engine.start();
  await finished(setup);
  assert.equal(setup.machine.sandboxes.size, 1);
  trouble = false;
  await setup.engine.everyHour();
  assert.equal(setup.machine.sandboxes.size, 0);
});

test("a login that a job could not take back is tried again at the next clean-up", async () => {
  let tries = 0;
  const setup = setUp({
    plan: signIn,
    agent: reports(doneReport),
    logins: lending(
      async (_login, use) => {
        await use("lamp.reader");
        throw new Error("The login could not be removed from OpenShell");
      },
      async () => {
        tries += 1;
      },
    ),
  });
  await setup.engine.start();
  assert.equal(tries, 1);
  await finished(setup);
  await setup.engine.everyHour();
  assert.equal(tries, 2);
});

test("a job closes its sites first, then reads the log, then deletes the sandbox", async () => {
  const setup = setUp({ agent: reports(doneReport) });
  await finished(setup);
  assert.deepEqual(setup.machine.events, [
    "openshell sandbox create",
    "gate close",
    "docker ps",
    "docker logs",
    "openshell sandbox delete",
  ]);
});

test("a job whose time ends while the log is read keeps its result and is closed already", async () => {
  const setup = setUp({
    longestJob: 60,
    machine: {
      log: async () => {
        assert.equal(setup.machine.closed.length, 1);
        await new Promise((settle) => setTimeout(settle, 120));
        return logLine("ads.example.org", "Denied");
      },
    },
    agent: reports(doneReport),
  });
  const { id, status, proof } = await finished(setup);
  assert.deepEqual([status, proof.closed, proof.partRecord], ["done", true, undefined]);
  assert.equal(setup.state.activity(id).length, 1);
});

test("a stopped job closes although the log is slow, also when it was reading the log itself", async () => {
  let reads = 0;
  const setup = setUp({
    longestJob: 60,
    machine: {
      log: async () => {
        reads += 1;
        if (reads === 1) await new Promise((settle) => setTimeout(settle, 200));
        else assert.equal(setup.machine.closed.length, 1);
        return logLine("sso.example.net", "Denied");
      },
    },
    agent: reports({ outcome: "needs-site", summary: "Elsewhere", site: "sso.example.net" }),
  });
  const { summary, proof } = await finished(setup);
  assert.deepEqual([summary, proof.closed], ["It took too long and was stopped", true]);
});

test("the record keeps the lines that can be read, and the proof says when a part is missing", async () => {
  const good = logLine("ads.example.org", "Denied");
  const cases: [string, string, number][] = [
    ["a cut line", `${good}\n${good.slice(0, 70)}`, 1],
    ["an unknown action", `${good}\n${logLine("www.example.com", "Dropped", 4002)}`, 1],
    ["no events", "", 0],
  ];
  for (const [what, log, kept] of cases) {
    const problems: unknown[] = [];
    const setup = setUp({
      machine: { log: () => log },
      agent: reports(doneReport),
      onProblem: (problem) => problems.push(problem),
    });
    const { id, status, proof } = await finished(setup);
    assert.deepEqual([status, proof.partRecord], ["done", true], what);
    assert.equal(setup.state.activity(id).length, kept, what);
    assert.equal(problems.length, 1, what);
  }
  const setup = setUp({
    machine: { fails: (command) => command === "docker logs" },
    agent: reports(doneReport),
  });
  assert.equal((await finished(setup)).proof.partRecord, true);
});

test("a failed closing is tried twice more, and a deleted sandbox needs no warning", async () => {
  for (const failures of [2, 9]) {
    let tries = 0;
    const setup = setUp({
      machine: {
        closes: () => {
          tries += 1;
          if (tries <= failures) throw new Error("no answer");
        },
      },
      agent: reports(doneReport),
    });
    const { summary, proof } = await finished(setup);
    assert.equal(tries, 3);
    assert.deepEqual([summary, proof.closed], ["You are out", true]);
  }
});

test("a site that can't open is not offered, and the result says why", async () => {
  const cases = [
    ["10.0.0.5", "10.0.0.5 is not a public site name"],
    ["printer.lan", "printer.lan is not a public site name"],
    ["sso.example.net:8443", "sso.example.net:8443 is not a public site name"],
  ] as const;
  for (const [site, reason] of cases) {
    const setup = setUp({
      machine: { blocked: [site] },
      agent: reports({ outcome: "needs-site", summary: "Elsewhere", site }),
    });
    const { status, summary } = await finished(setup);
    assert.deepEqual([status, summary], ["failed", `It also needs ${site}. ${reason}`]);
    assert.deepEqual(setup.state.findings()[0]?.plan, leave);
  }
});

test("an approved site is not offered again when one of its requests was refused", async () => {
  const setup = setUp({
    machine: { blocked: ["www.example.com"] },
    agent: reports({ outcome: "needs-site", summary: "Elsewhere", site: "www.example.com" }),
  });
  assert.equal((await finished(setup)).summary, "Elsewhere");
  assert.deepEqual(setup.state.findings()[0]?.plan, leave);
});

test("a start page that is only slow asks for no other site", async () => {
  const slow = "### Error\nTimeoutError: page.goto: Timeout 60000ms exceeded";
  const setup = setUp({
    machine: {
      blocked: ["ads.example.org", "accounts.example.net"],
      exec: ({ argv }) => (argv.includes("goto") ? { code: 1, stdout: "", stderr: slow } : ""),
    },
    agent: async () => assert.fail("must not run"),
  });
  assert.equal((await finished(setup)).summary, "www.example.com did not open");
  assert.deepEqual(setup.state.findings()[0]?.plan, leave);
});

test("a page can add at most five related sites to an offer, and none of a stranger on a shared host", async () => {
  const offeredFor = async (own: string, site: string, blocked: string[]) => {
    const plan: Plan = { ...leave, openings: [{ type: "use-site", site: own }] };
    const setup = setUp({
      plan,
      machine: { blocked },
      agent: reports({ outcome: "needs-site", summary: "Elsewhere", site }),
    });
    await finished(setup);
    return setup.state
      .findings()[0]
      ?.plan.openings.slice(1)
      .map((opening) => "site" in opening && opening.site);
  };
  const many = Array.from({ length: 1400 }, (_, index) => `a${index}.example.com`);
  assert.deepEqual(await offeredFor("www.example.com", "a9.example.com", [...many, ...many]), [
    ...["a9.example.com", "a0.example.com", "a1.example.com", "a2.example.com"],
    ...["a3.example.com", "a4.example.com"],
  ]);
  const british = ["pay.shop.co.uk", "cdn.shop.co.uk", "stranger.co.uk"];
  assert.deepEqual(await offeredFor("www.shop.co.uk", "pay.shop.co.uk", british), british.slice(0, 2));
  for (const host of ["github.io", "myshopify.com", "web.app"]) {
    const sites = [`cdn.shop.${host}`, `stranger.${host}`];
    assert.deepEqual(await offeredFor(`shop.${host}`, `cdn.shop.${host}`, sites), [`cdn.shop.${host}`]);
  }
});

test("a site that was allowed is not offered as if it was blocked", async () => {
  const setup = setUp({
    machine: { log: () => logLine("sso.example.net", "Allowed", 4002) },
    agent: reports({ outcome: "needs-site", summary: "Elsewhere", site: "sso.example.net" }),
  });
  const { id, summary } = await finished(setup);
  assert.equal(summary, "Elsewhere");
  assert.equal(setup.state.activity(id)[0]?.verdict, "allowed");
  assert.deepEqual(setup.state.findings()[0]?.plan, leave);
});

test("the reason of a step holds no detail", async () => {
  const setup = setUp({
    agent: reports({ outcome: "needs-person", summary: "x", reason: "Tell marisol@example.com" }),
  });
  await finished(setup);
  assert.equal(setup.state.steps()[0]?.reason, "Tell {{email}}");
});

test("a stop while the sandbox is made opens nothing", async () => {
  const setup = setUp({
    machine: {
      fails: (command) => {
        if (command === "openshell sandbox create") void setup.engine.stop();
        return false;
      },
    },
  });
  const { summary } = await finished(setup);
  assert.equal(summary, "DeClawter stopped before this was finished");
  assert.deepEqual(setup.machine.opened, []);
  assert.equal(setup.machine.sandboxes.size, 0);
});

test("a stop while the gate waits for the sandbox opens nothing", async () => {
  const setup = setUp({
    machine: {
      opens: (_sandbox, _access, signal) => {
        void setup.engine.stop();
        signal?.throwIfAborted();
      },
    },
  });
  const { summary } = await finished(setup);
  assert.equal(summary, "DeClawter stopped before this was finished");
  assert.deepEqual(setup.machine.opened, []);
  assert.equal(setup.machine.sandboxes.size, 0);
});

test("a site needs the saved details first, also when it is only read or stands next to Gmail", async () => {
  const site = "list.example.com";
  for (const openings of [
    [{ type: "read-site" as const, site }],
    [{ type: "read-file" as const, site, path: "/a" }],
    [{ type: "gmail-read" as const }, { type: "use-site" as const, site }],
  ]) {
    const plan = { ...search, openings };
    const find = async () => [];
    const { engine, state, machine } = setUp({ details: () => ({}), feature: { scan: { plan, find } } });
    state.approveScan("inbox", plan, planHash(plan));
    const { id } = engine.startScan("inbox");
    await engine.idle();
    assert.match(state.job(id).summary, /Fill in your details first/);
    assert.deepEqual(machine.opened, []);
  }
});

test("the browser is out of reach when the agent has ended without a report", async () => {
  let key = "";
  const setup = setUp({
    agent: async (_engine, sessionKey) => {
      key = sessionKey;
    },
    feature: {
      remove: async (work) => {
        const result = await work.browse({ goal: "Leave", start: "https://www.example.com/" });
        await assert.rejects(setup.engine.useBrowser(key, { command: "snapshot" }), /No job is running/);
        return result;
      },
    },
  });
  assert.equal((await finished(setup)).summary, "The agent stopped without a result");
});

test("a job gets the facts that were approved, not those of a later search", async () => {
  const seen: unknown[] = [];
  const { engine, state } = setUp({
    feature: {
      remove: async (_work, { company, facts }) => {
        seen.push([company, facts]);
        return { status: "done", summary: "" };
      },
    },
  });
  const item = { key: "shop", company: "Shop", title: "", facts: { number: 1 }, plan: leave, seenAt: 1 };
  state.record("inbox", [item]);
  state.approve(state.findings()[0]?.id ?? "", planHash(leave));
  state.record("inbox", [{ ...item, company: "Else", facts: { number: 2 } }]);
  engine.tick();
  await engine.idle();
  assert.deepEqual(seen, [["Shop", { number: 1 }]]);
});

const mailing: Plan = {
  ...leave,
  openings: [
    { type: "gmail-read" },
    {
      type: "gmail-send",
      to: [{ name: "Ledger", address: "privacy@example.org" }],
      subject: "Request",
      text: "Hello",
    },
  ],
};
const mayHaveGone = "Some of its emails may already have gone out. Try again sends only the rest";

test("what a job notes as asked is saved at once, also when the job then fails", async () => {
  const { engine, state, approve } = setUp({
    plan: mailing,
    feature: {
      remove: async (work) => {
        work.noteAsked("privacy@example.org", 5);
        assert.deepEqual([...work.asked()], [["privacy@example.org", 5]]);
        throw new Error("stopped");
      },
    },
  });
  approve();
  await engine.idle();
  assert.deepEqual([...state.asked()], [["privacy@example.org", 5]]);
});

test("a job that is cut off while it sends says that emails may have gone out", async () => {
  const late = setUp({ plan: mailing, longestJob: 40, feature: { remove: never } });
  const id = late.approve();
  const awake = setTimeout(() => undefined, 5000);
  await late.engine.idle();
  clearTimeout(awake);
  assert.equal(late.state.job(id).summary, `It took too long and was stopped. ${mayHaveGone}`);
  const state = openState(":memory:");
  const before = setUp({ state, plan: mailing, feature: { remove: never } });
  const cut = before.approve();
  await setUp({ state }).engine.start();
  assert.equal(state.job(cut).summary, `DeClawter stopped before this was finished. ${mayHaveGone}`);
  await before.engine.stop();
});
