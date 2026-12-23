import { homedir } from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { app } from "../app.ts";
import { shell } from "../openshell/shell.ts";
import { setupSteps } from "./install.ts";

const { google } = parseArgs({ options: { google: { type: "string" } } }).values;
const root = resolve(import.meta.dirname, "../..");

try {
  for (const [name, step] of setupSteps({ shell, root, home: homedir(), ...(google ? { google } : {}) })) {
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
