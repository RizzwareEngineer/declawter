import { spawn } from "node:child_process";

export type Answer = { code: number; stdout: string; stderr: string };
export type Shell = (
  argv: string[],
  options?: { input?: string; timeoutMs?: number; env?: Record<string, string> },
) => Promise<Answer>;

const largestAnswer = 32 * 1024 * 1024;

export const shell: Shell = ([program = "", ...args], { input = "", timeoutMs = 60_000, env } = {}) =>
  new Promise((settle, fail) => {
    const child = spawn(program, args, {
      stdio: "pipe",
      timeout: timeoutMs,
      killSignal: "SIGKILL",
      env: { ...process.env, ...env },
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    const collect = (into: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length;
      if (size > largestAnswer) child.kill("SIGKILL");
      else into.push(chunk);
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    child.on("error", fail);
    child.on("close", (code) =>
      settle({
        code: code ?? 124,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      }),
    );
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });

export class ProgramFailure extends Error {}

export const succeed = async (run: Shell, argv: string[], options?: Parameters<Shell>[1]) => {
  const answer = await run(argv, options);
  if (answer.code !== 0) {
    throw new ProgramFailure(
      `${argv.slice(0, 3).join(" ")} failed: ${(answer.stderr || answer.stdout).trim().slice(-600)}`,
    );
  }
  return answer.stdout;
};
