import { spawnSync } from "node:child_process";

export interface Result {
  ok: boolean;
  output: string;
}

export function run(
  command: string,
  args: string[],
  options: { cwd?: string; shell?: boolean } = {},
): Result {
  const done = spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
  const output = `${done.stdout ?? ""}${done.stderr ?? ""}${done.error ? done.error.message : ""}`;
  return { ok: done.status === 0, output };
}

export function git(cwd: string, ...args: string[]): string {
  const done = run("git", ["-C", cwd, ...args]);
  if (!done.ok) throw new Error(`git ${args.join(" ")}: ${done.output}`);
  return done.output;
}
