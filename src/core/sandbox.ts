import type { Gate } from "../openshell/gate.ts";
import { readLog } from "../openshell/logs.ts";
import { inTries, ProgramFailure, type Shell, succeed } from "../openshell/shell.ts";
import { browserCommand } from "./browser.ts";
import { messageOf } from "./common.ts";
import type { Details, Job } from "./types.ts";

export type SandboxParts = {
  gate: Gate;
  run: Shell;
  details: () => Details;
  image: string;
  closedPolicy: string;
};

export const minute = 60_000;
const prefix = "dcjob-";
export const sandboxFor = (jobId: string) => `${prefix}${jobId.replaceAll("-", "").slice(0, 12)}`;
export const outputOf = (problem: unknown) =>
  problem instanceof ProgramFailure ? problem.output : messageOf(problem);

export const createSandboxes = (
  parts: SandboxParts,
  succeeded: (work: Promise<unknown>) => Promise<boolean>,
) => {
  const { gate, run } = parts;

  const inside = async (
    sandbox: string,
    argv: string[],
    options: { input?: string; timeoutMs?: number; env?: Record<string, string> } = {},
  ) => {
    const env = {
      HOME: "/sandbox",
      PLAYWRIGHT_BROWSERS_PATH: "/opt/browsers",
      NO_UPDATE_NOTIFIER: "1",
      ...options.env,
    };
    return succeed(
      run,
      [
        "openshell",
        "sandbox",
        "exec",
        "-n",
        sandbox,
        "--no-login-shell",
        ...Object.entries(env).flatMap(([name, value]) => ["--env", `${name}=${value}`]),
        "--",
        ...argv,
      ],
      { input: options.input ?? "", timeoutMs: options.timeoutMs ?? minute },
    );
  };

  const remove = (sandbox: string) => succeed(run, ["openshell", "sandbox", "delete", sandbox]);

  const close = (sandbox: string) => inTries(() => gate.close(sandbox));

  const removeSandboxes = async (active: ReadonlyMap<string, unknown>) => {
    const names = await succeed(run, ["openshell", "sandbox", "list", "--names", "--page-size", "1000"]);
    const inUse = [...active.keys()].map(sandboxFor);
    const left = names
      .split("\n")
      .map((name) => name.trim())
      .filter((name) => name.startsWith(prefix) && !inUse.includes(name));
    const removed = await Promise.all(
      left.map(async (sandbox) => {
        if (await succeeded(remove(sandbox))) return true;
        await succeeded(close(sandbox));
        return false;
      }),
    );
    return removed.every(Boolean);
  };

  const picture = async (sandbox: string) => {
    await inside(sandbox, browserCommand(["screenshot", "--filename=/tmp/proof.png"]));
    return Buffer.from(await inside(sandbox, ["base64", "-w0", "/tmp/proof.png"]), "base64");
  };

  const closedSites = async ({ plan }: Job, sandbox: string) => {
    const approved = plan.openings.flatMap((opening) => ("site" in opening ? [opening.site] : []));
    return (await readLog(run, sandbox)).flatMap(({ verdict, target }) => {
      const site = target.split("/")[0] ?? "";
      return verdict === "blocked" && !approved.includes(site) ? [site] : [];
    });
  };

  const openSandbox = async ({ plan }: Job, sandbox: string, signal: AbortSignal) => {
    const visits = plan.openings.some(({ type }) => ["read-site", "read-file", "use-site"].includes(type));
    if (visits && Object.keys(parts.details()).length === 0) {
      throw new Error("Fill in your details first, so that DeClawter can keep them from leaving unapproved");
    }
    await succeed(run, [
      ...["openshell", "sandbox", "create", "--name", sandbox, "--from", parts.image],
      ...["--policy", parts.closedPolicy, "--detach", "--", "sleep", "infinity"],
    ]);
    signal.throwIfAborted();
    const { openings, details, login } = plan;
    return gate.open(sandbox, { openings, details, ...(login ? { login } : {}) }, signal);
  };

  return { inside, remove, close, removeSandboxes, picture, closedSites, openSandbox };
};
