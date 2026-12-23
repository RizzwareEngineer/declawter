import { appendFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Need, needsOf, readChanges } from "./needs.ts";
import { git } from "./run.ts";

const [folder = ".", base = "origin/main"] = process.argv.slice(2);
const map = JSON.parse(readFileSync(join(import.meta.dirname, "needs.json"), "utf8")) as Need[];
const changes = readChanges(git(resolve(folder), "diff", "--name-status", "-z", "-M", `${base}...HEAD`));
const head = git(resolve(folder), "rev-parse", "HEAD").trim();
const report = `Commit ${head} changes ${changes.length} files and needs: ${needsOf(changes, map).join(", ") || "nothing"}`;
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
