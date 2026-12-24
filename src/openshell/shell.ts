import { spawn } from "node:child_process";

export type Answer = { code: number; stdout: string; stderr: string };
export type Shell = (
  argv: string[],
  options?: { input?: string; timeoutMs?: number; env?: Record<string, string> },
) => Promise<Answer>;

const largestAnswer = 32 * 1024 * 1024;
const waitForChildren = 2000;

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
    child.on("exit", () => {
      const letGo = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, waitForChildren);
      child.on("close", () => clearTimeout(letGo));
    });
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

export class ProgramFailure extends Error {
  readonly output: string;
  constructor(message: string, output = message) {
    super(message);
    this.output = output;
  }
}

export const succeed = async (run: Shell, argv: string[], options?: Parameters<Shell>[1]) => {
  const answer = await run(argv, options);
  if (answer.code !== 0) {
    const output = (answer.stderr || answer.stdout).trim();
    const words = `${argv.slice(0, 3).join(" ")} failed: `;
    throw new ProgramFailure(`${words}${output.slice(-600)}`, `${words}${output}`);
  }
  return answer.stdout;
};

export const inTries = async <T>(work: () => Promise<T>, tries = 3): Promise<T> => {
  try {
    return await work();
  } catch (problem) {
    if (tries <= 1) throw problem;
    return inTries(work, tries - 1);
  }
};
