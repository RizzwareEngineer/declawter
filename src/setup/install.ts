import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { app } from "../app.ts";
import { messageOf } from "../core/common.ts";
import { type Shell, succeed } from "../openshell/shell.ts";
import { image } from "../plugin/places.ts";
import { connectGmail } from "./gmail.ts";
import { type Client, readClient, signIn } from "./google.ts";
import { guardService, guardUnit, openclawSettings, withGuard } from "./machine.ts";

const long = 15 * 60_000;
const gatewayUnit = "openshell-gateway";
const journal = `journalctl --user -u ${gatewayUnit} -n 20`;

const save = (file: string, content: string) => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, content, { mode: 0o600 });
};

type Step = [name: string, work: () => Promise<unknown>];
type Parts = {
  shell: Shell;
  root: string;
  home: string;
  google?: string;
  wait?: (milliseconds: number) => Promise<unknown>;
};

export const setupSteps = ({ shell, root, home, google, wait = setTimeout }: Parts): Step[] => {
  const own = join(home, `.${app.id}`);
  const plugin = join(own, "app");
  const settingsFile = join(home, ".config", "openshell", "gateway.toml");

  const run = (argv: string[], input?: string) =>
    succeed(shell, argv, { timeoutMs: long, ...(input === undefined ? {} : { input }) });

  const checkTools = async () => {
    const tools = [
      ["openshell", "--version"],
      ["openshell-prover", "--version"],
      ["openshell-gateway", "--help"],
      ["openclaw", "--version"],
      ["docker", "version"],
      ["systemctl", "--user", "show-environment"],
    ];
    for (const argv of tools) {
      await run(argv).catch(() => {
        throw new Error(`${argv[0]} does not run on this computer. The README says what setup needs`);
      });
    }
    await run(["openshell", "sandbox", "list", "--names"]).catch(() => {
      throw new Error(
        `The OpenShell gateway does not answer. The reason is in: ${journal}. If you installed Docker just now, restart the computer first`,
      );
    });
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

  const restartGateway = async () => {
    await run(["systemctl", "--user", "restart", gatewayUnit]);
    for (let attempt = 0; ; attempt++) {
      if ((await shell(["openshell", "sandbox", "list", "--names"])).code === 0) return;
      if (attempt === 30) throw new Error("The OpenShell gateway did not start");
      await wait(1000);
    }
  };

  const addGuard = async () => {
    const settings = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : undefined;
    const wanted = withGuard(settings);
    if (wanted !== settings) {
      if (settings !== undefined) save(`${settingsFile}.before-${app.id}`, settings);
      save(settingsFile, wanted);
    }
    let restarted = false;
    try {
      await run(["openshell-gateway", "config", "preflight"]);
      restarted = true;
      await restartGateway();
    } catch (problem) {
      if (wanted === settings) throw problem;
      if (settings === undefined) rmSync(settingsFile);
      else save(settingsFile, settings);
      if (restarted) await run(["systemctl", "--user", "restart", gatewayUnit]).catch(() => undefined);
      const now = settings === undefined ? "The new file is gone again" : "Your old file is back in place";
      throw new Error(
        `OpenShell did not accept ${settingsFile} with the guard in it. ${now}. The reason is in: ${journal}. ${messageOf(problem)}`,
      );
    }
  };

  const startGuard = async () => {
    save(
      join(home, ".config", "systemd", "user", guardUnit),
      guardService(process.execPath, join(plugin, "dist", "guard.js")),
    );
    await run(["systemctl", "--user", "daemon-reload"]);
    await run(["systemctl", "--user", "enable", guardUnit]);
    await run(["systemctl", "--user", "restart", guardUnit]);
    await addGuard();
    await run([
      ...["openshell", "settings", "set", "--global", "--key", "ocsf_json_enabled"],
      ...["--value", "true", "--yes"],
    ]);
  };

  const installPlugin = async () => {
    await run(["openclaw", "config", "patch", "--stdin"], JSON.stringify(openclawSettings));
    await run(["openclaw", "plugins", "install", "--link", "--force", "--accept-capabilities", plugin]);
  };

  let client: Client | undefined;
  const readGoogle = async (file: string) => {
    client = readClient(resolve(file));
  };
  const connect = async () => {
    if (!client) throw new Error("The client file from Google was not read");
    const refreshToken = await signIn({
      client,
      show: (address) => console.log(`\nOpen this address and allow Gmail for ${app.name}:\n\n${address}\n`),
    });
    await connectGmail(shell, client, refreshToken);
  };

  const steps: Step[] = [
    ["Check the tools", checkTools],
    ["Build the plugin", buildPlugin],
    ["Build the sandbox image", () => run(["docker", "build", "--tag", image, join(root, "sandbox")])],
    ["Start the personal data guard", startGuard],
    ["Install the plugin in OpenClaw", installPlugin],
  ];
  if (!google) return steps;
  return [
    ["Read the client file from Google", () => readGoogle(google)],
    ...steps,
    ["Connect Gmail", connect],
  ];
};
