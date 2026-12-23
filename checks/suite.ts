import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { run } from "node:test";
import { inspect } from "node:util";
import type { Result } from "./run.ts";

export async function runSuite(cwd: string, tests: string[]): Promise<Result & { failed: boolean }> {
  const files = tests.map((test) => realpathSync(resolve(cwd, test)));
  const counts = new Map<string, number>();
  const problems: string[] = [];
  const printed: string[] = [];
  let failed = false;
  let finished = false;
  for await (const { type, data } of run({ cwd, files, concurrency: true })) {
    if (type === "test:stdout" || type === "test:stderr") printed.push(data.message);
    if (type === "test:summary") {
      if (data.file === undefined) finished = data.success;
      else counts.set(realpathSync(data.file), data.counts.tests);
    }
    if (type === "test:pass" || type === "test:fail") {
      const at = `${data.file}: ${data.name}`;
      if (data.skip !== undefined || data.todo !== undefined) problems.push(`${at} was skipped or is a todo`);
    }
    if (type === "test:fail") {
      const signal = "signal" in data.details.error ? data.details.error.signal : null;
      if (!signal) failed = true;
      problems.push(`${data.file}: ${data.name} failed\n${inspect(data.details.error)}`);
    }
  }
  for (const file of files) if (!counts.get(file)) problems.push(`${file} ran no test`);
  if (files.length === 0) problems.push("There is no test file.");
  if (!finished) problems.push("The tests did not finish well.");
  return { ok: problems.length === 0, failed, output: [...printed, ...problems].join("\n") };
}
