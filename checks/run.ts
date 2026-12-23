import { spawnSync } from "node:child_process";

export interface Result {
  ok: boolean;
  output: string;
}

export function run(
  command: string,
  args: string[],
  options: { cwd?: string; shell?: boolean; env?: NodeJS.ProcessEnv } = {},
): Result {
  const done = spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
  const output = `${done.stdout ?? ""}${done.stderr ?? ""}${done.error ? done.error.message : ""}`;
  return { ok: done.status === 0, output };
}

export function gitBytes(cwd: string, input: string, ...args: string[]): Buffer {
  const done = spawnSync("git", ["-C", cwd, ...args], { input, maxBuffer: 1024 * 1024 * 1024 });
  if (done.status !== 0) {
    throw new Error(`git ${args.join(" ")}: ${done.stderr ?? ""}${done.error?.message ?? ""}`);
  }
  return done.stdout;
}

export function git(cwd: string, ...args: string[]): string {
  return gitBytes(cwd, "", ...args).toString("utf8");
}
