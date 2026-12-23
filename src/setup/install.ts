import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { app } from "../app.ts";
import { type Shell, succeed } from "../openshell/shell.ts";
import { image } from "../plugin/places.ts";
import { connectGmail } from "./gmail.ts";
import { type Client, readClient, signIn } from "./google.ts";
import { guardService, guardUnit, openclawSettings, withGuard } from "./machine.ts";

const long = 15 * 60_000;

const save = (file: string, content: string) => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, content, { mode: 0o600 });
};

type Step = [name: string, work: () => Promise<unknown>];
type Parts = { shell: Shell; root: string; home: string; google?: string };

export const setupSteps = ({ shell, root, home, google }: Parts): Step[] => {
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

  const addGuard = async () => {
    const settings = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : undefined;
    const wanted = withGuard(settings);
    if (wanted !== settings) {
      if (settings !== undefined) save(`${settingsFile}.before-${app.id}`, settings);
      save(settingsFile, wanted);
    }
    try {
      await run(["openshell-gateway", "config", "preflight"]);
    } catch (problem) {
      if (wanted === settings) throw problem;
      if (settings === undefined) rmSync(settingsFile);
      else save(settingsFile, settings);
      const now = settings === undefined ? "The new file is gone again" : "Your old file is back in place";
      const reason = problem instanceof Error ? problem.message : String(problem);
      throw new Error(`OpenShell refused ${settingsFile} with the guard in it. ${now}. ${reason}`);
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
