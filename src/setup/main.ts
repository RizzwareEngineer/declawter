import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { app } from "../app.ts";
import { shell, succeed } from "../openshell/shell.ts";
import { image } from "../plugin/places.ts";
import { connectGmail } from "./gmail.ts";
import { readClient, signIn } from "./google.ts";
import { guardService, guardUnit, openclawSettings, withGuard } from "./machine.ts";

const root = resolve(import.meta.dirname, "../..");
const own = join(homedir(), `.${app.id}`);
const plugin = join(own, "app");
const settingsFile = join(homedir(), ".config", "openshell", "gateway.toml");
const long = 15 * 60_000;

const run = (argv: string[], input?: string) =>
  succeed(shell, argv, { timeoutMs: long, ...(input === undefined ? {} : { input }) });

const save = (file: string, content: string) => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, content, { mode: 0o600 });
};

const checkTools = async () => {
  const tools = [
    ["openshell", "--version"],
    ["openshell-prover", "--version"],
    ["openclaw", "--version"],
    ["docker", "version"],
  ];
  for (const argv of tools) {
    await run(argv).catch(() => {
      throw new Error(`${argv[0]} does not run on this computer. The README says how to install it`);
    });
  }
};

const buildPlugin = async () => {
  await run(["npm", "--prefix", root, "run", "build"]);
  rmSync(plugin, { recursive: true, force: true });
  mkdirSync(plugin, { recursive: true, mode: 0o700 });
  chmodSync(own, 0o700);
  cpSync(join(root, "dist"), join(plugin, "dist"), { recursive: true });
  cpSync(join(root, "openclaw.plugin.json"), join(plugin, "openclaw.plugin.json"));
  const { devDependencies, dependencies, peerDependencies, scripts, ...kept } = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  );
  writeFileSync(join(plugin, "package.json"), JSON.stringify(kept, null, 2));
};

const startGuard = async () => {
  save(
    join(homedir(), ".config", "systemd", "user", guardUnit),
    guardService(process.execPath, join(plugin, "dist", "guard.js")),
  );
  await run(["systemctl", "--user", "daemon-reload"]);
  await run(["systemctl", "--user", "enable", guardUnit]);
  await run(["systemctl", "--user", "restart", guardUnit]);
  const settings = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : undefined;
  const wanted = withGuard(settings);
  if (wanted !== settings) {
    if (settings !== undefined) save(`${settingsFile}.before-${app.id}`, settings);
    save(settingsFile, wanted);
  }
  await run(["openshell-gateway", "config", "preflight"]);
  await run(["systemctl", "--user", "restart", "openshell-gateway"]);
  for (let attempt = 0; ; attempt++) {
    const ready = await run(["openshell", "sandbox", "list", "--names"]).then(
      () => true,
      () => false,
    );
    if (ready) break;
    if (attempt === 30) throw new Error("The OpenShell gateway did not start with the guard");
    await new Promise((settle) => setTimeout(settle, 1000));
  }
  await run([
    "openshell",
    "settings",
    "set",
    "--global",
    "--key",
    "ocsf_json_enabled",
    "--value",
    "true",
    "--yes",
  ]);
};

const installPlugin = async () => {
  await run(["openclaw", "config", "patch", "--stdin"], JSON.stringify(openclawSettings));
  await run(["openclaw", "plugins", "install", "--link", "--force", "--accept-capabilities", plugin]);
};

const { values } = parseArgs({ options: { google: { type: "string" } } });

const connect = async (file: string) => {
  const client = readClient(resolve(file));
  const refreshToken = await signIn({
    client,
    show: (address) => console.log(`\nOpen this address and allow Gmail for ${app.name}:\n\n${address}\n`),
  });
  await connectGmail(shell, client, refreshToken);
};

const steps: [string, () => Promise<unknown>][] = [
  ["Check the tools", checkTools],
  ["Build the plugin", buildPlugin],
  ["Build the sandbox image", () => run(["docker", "build", "--tag", image, join(root, "sandbox")])],
  ["Start the personal data guard", startGuard],
  ["Install the plugin in OpenClaw", installPlugin],
];
const { google } = values;
if (google) steps.push(["Connect Gmail", () => connect(google)]);

try {
  for (const [name, step] of steps) {
    process.stdout.write(`${name} … `);
    await step();
    console.log("done");
  }
  console.log(`\n${app.name} is ready. Restart OpenClaw and open its page.`);
} catch (problem) {
  console.log("failed");
  console.error(problem instanceof Error ? problem.message : problem);
  process.exitCode = 1;
}
