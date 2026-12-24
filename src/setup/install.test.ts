import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Shell } from "../openshell/shell.ts";
import { setupSteps } from "./install.ts";

const refusal = "duplicate key: middleware";
const own = "[openshell]\nversion = 2\n\n[openshell.supervisor]\nmiddleware = []\n";

const computer = (t: TestContext, fails: (command: string) => boolean = () => false) => {
  const folder = mkdtempSync(join(tmpdir(), "declawter-setup-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const [root, home] = [join(folder, "repo"), join(folder, "home")];
  mkdirSync(join(root, "dist"), { recursive: true });
  mkdirSync(home);
  for (const name of ["package.json", "openclaw.plugin.json", "dist/guard.js"])
    writeFileSync(join(root, name), "{}");
  const settings = join(home, ".config", "openshell", "gateway.toml");
  const commands: string[] = [];
  const preflights: string[] = [];
  const inputs: string[] = [];
  const shell: Shell = async (argv, options) => {
    if (options?.input) inputs.push(options.input);
    const command = argv.join(" ");
    commands.push(command);
    if (command === "openshell-gateway config preflight") preflights.push(readFileSync(settings, "utf8"));
    return fails(command) ? { code: 1, stdout: "", stderr: refusal } : { code: 0, stdout: "", stderr: "" };
  };
  const setUp = async (google?: string) => {
    for (const [, step] of setupSteps({
      shell,
      root,
      home,
      wait: async () => undefined,
      ...(google ? { google } : {}),
    }))
      await step();
  };
  const write = (content: string) => {
    mkdirSync(join(settings, ".."), { recursive: true });
    writeFileSync(settings, content);
  };
  return { home, settings, commands, inputs, preflights, setUp, write };
};

const isPreflight = (command: string) => command === "openshell-gateway config preflight";

test("setup adds the guard to the settings of the gateway and keeps a copy of the old ones", async (t) => {
  const { settings, commands, preflights, setUp, write } = computer(t);
  write("[openshell]\nversion = 2\n");
  await setUp();
  assert.match(readFileSync(settings, "utf8"), /name = "declawter-guard"/);
  assert.deepEqual(preflights, [readFileSync(settings, "utf8")]);
  assert.equal(readFileSync(`${settings}.before-declawter`, "utf8"), "[openshell]\nversion = 2\n");
  assert.ok(commands.indexOf("systemctl --user restart openshell-gateway") > commands.findIndex(isPreflight));
  await setUp();
  assert.equal(readFileSync(`${settings}.before-declawter`, "utf8"), "[openshell]\nversion = 2\n");
});

test("settings that the gateway refuses are taken back, and setup says so, each time", async (t) => {
  const { settings, commands, preflights, setUp, write } = computer(t, isPreflight);
  write(own);
  for (const attempt of [1, 2]) {
    await assert.rejects(setUp(), (problem: Error) => {
      assert.match(problem.message, /Your old file is back in place/);
      assert.ok(problem.message.includes(refusal) && problem.message.includes(settings));
      return true;
    });
    assert.equal(readFileSync(settings, "utf8"), own);
    assert.equal(preflights.length, attempt);
    assert.match(preflights[attempt - 1] ?? "", /declawter-guard/);
  }
  assert.ok(!commands.includes("systemctl --user restart openshell-gateway"));
});

test("settings with which the gateway does not start are taken back, and the gateway starts with the old ones", async (t) => {
  const restart = "systemctl --user restart openshell-gateway";
  for (const broken of [restart, "openshell sandbox list --names"]) {
    let checked = false;
    const { settings, commands, setUp, write } = computer(t, (command) => {
      const fails = command === broken && (command === restart || checked);
      checked ||= command === "openshell sandbox list --names";
      return fails;
    });
    write(own);
    await assert.rejects(setUp(), /Your old file is back in place\. The reason is in: journalctl/);
    assert.equal(readFileSync(settings, "utf8"), own);
    assert.equal(commands.filter((command) => command === restart).length, 2);
    assert.ok(!commands.some((command) => command.startsWith("openclaw config")));
  }
});

test("setup starts the guard from the copy that it made, and links that copy into OpenClaw", async (t) => {
  const { home, commands, setUp } = computer(t);
  await setUp();
  const copy = join(home, ".declawter", "app");
  assert.ok(existsSync(join(copy, "dist", "guard.js")));
  const unit = readFileSync(join(home, ".config", "systemd", "user", "declawter-guard.service"), "utf8");
  assert.ok(unit.includes(JSON.stringify(join(copy, "dist", "guard.js"))));
  assert.ok(commands.includes("systemctl --user enable declawter-guard.service"));
  assert.equal(commands.at(-1), `openclaw plugins install --link --force --accept-capabilities ${copy}`);
});

test("setup turns the record of OpenShell on and gives the agent its two tools alone", async (t) => {
  const { commands, inputs, setUp } = computer(t);
  await setUp();
  assert.ok(commands.includes("openshell settings set --global --key ocsf_json_enabled --value true --yes"));
  const [settings = "{}"] = inputs;
  assert.deepEqual(JSON.parse(settings).agents.entries.declawter.tools.allow, [
    "declawter_browser",
    "declawter_report",
  ]);
});

test("a settings file that did not exist before is gone again after a refusal", async (t) => {
  const { settings, setUp } = computer(t, isPreflight);
  await assert.rejects(setUp(), /The new file is gone again/);
  assert.equal(existsSync(settings), false);
  assert.equal(existsSync(`${settings}.before-declawter`), false);
});

test("a missing program is found before anything changes", async (t) => {
  for (const program of ["systemctl", "openshell-gateway", "openshell-prover", "docker"]) {
    const { home, commands, setUp } = computer(t, (command) => command.startsWith(`${program} `));
    await assert.rejects(setUp(), new RegExp(`^Error: ${program} does not run on this computer`));
    assert.deepEqual(readdirSync(home), []);
    assert.ok(!commands.some((command) => /^npm|build|restart|enable/.test(command)), program);
  }
});

test("a gateway that does not answer is found before anything changes", async (t) => {
  const { home, commands, setUp } = computer(t, (command) => command === "openshell sandbox list --names");
  await assert.rejects(
    setUp(),
    /^Error: The OpenShell gateway does not answer\. .*journalctl --user -u openshell-gateway/,
  );
  assert.deepEqual(readdirSync(home), []);
  assert.ok(!commands.some((command) => /^npm|build|restart|enable/.test(command)));
});

test("a wrong client file from Google is found before anything runs", async (t) => {
  const { home, commands, setUp } = computer(t);
  await assert.rejects(setUp(join(home, "none.json")), /can't be read as a client file/);
  assert.deepEqual(commands, []);
  assert.deepEqual(readdirSync(home), []);
});
