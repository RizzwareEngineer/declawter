import { appendFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Need, needsOf, readChanges } from "./needs.ts";
import { git } from "./run.ts";
import { addedCode, sizeProblem } from "./size.ts";

const [folder = ".", base = "origin/main"] = process.argv.slice(2);
const map = JSON.parse(readFileSync(join(import.meta.dirname, "needs.json"), "utf8")) as Need[];
const changes = readChanges(git(resolve(folder), "diff", "--name-status", "-M", `${base}...HEAD`));
const head = git(resolve(folder), "rev-parse", "HEAD").trim();
const added = addedCode(git(resolve(folder), "diff", "--numstat", "-M", `${base}...HEAD`));
const report = `Commit ${head} changes ${changes.length} files, adds ${added} lines of code and needs: ${needsOf(changes, map).join(", ") || "nothing"}`;
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
const problem = sizeProblem(added, process.env.PR_BODY ?? "");
if (problem) {
  console.log(problem);
  process.exitCode = 1;
}
