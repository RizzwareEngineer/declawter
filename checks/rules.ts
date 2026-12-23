import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { findComments } from "./comments.ts";
import { scanSecrets } from "./gitleaks.ts";
import { missingHeadings } from "./headings.ts";
import { findInHistory } from "./history.ts";
import { findPrivate } from "./private.ts";
import { git } from "./run.ts";

const folder = resolve(process.argv[2] ?? ".");
const termsFile = process.env.PRIVATE_TERMS_FILE ?? join(homedir(), ".declawter", "private-terms.txt");
const terms = existsSync(termsFile)
  ? readFileSync(termsFile, "utf8")
      .split(/\r?\n/)
      .map((term) => term.trim())
      .filter(Boolean)
  : [];

const problems: string[] = [];
const body = process.env.PR_BODY;
if (body !== undefined) {
  for (const heading of missingHeadings(body)) problems.push(`pull request text: no heading "## ${heading}"`);
  for (const { line, what } of findPrivate(body, terms))
    problems.push(`pull request text:${line} holds ${what}`);
}

const tracked = git(folder, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
  .split("\0")
  .filter((file) => file !== "" && existsSync(join(folder, file)));
for (const file of tracked) {
  if (/^\.gitleaks(ignore|\.toml)$/i.test(basename(file))) {
    problems.push(`${file} could switch off the secret scan`);
  }
  for (const { what } of findPrivate(file, terms)) {
    problems.push(`file name ${JSON.stringify(file)} holds ${what}`);
  }
  const bytes = readFileSync(join(folder, file));
  if (bytes.includes(0)) continue;
  const text = bytes.toString("utf8");
  for (const line of findComments(file, text)) problems.push(`${file}:${line} holds a comment`);
  if (file === "package-lock.json") continue;
  for (const { line, what } of findPrivate(text, terms)) problems.push(`${file}:${line} holds ${what}`);
}

problems.push(...findInHistory(folder, terms));
const secrets = await scanSecrets(folder);
if (!secrets.ok) problems.push(secrets.output);

console.log(`${tracked.length} files, ${terms.length} private terms`);
for (const problem of new Set(problems)) console.log(problem);
process.exitCode = problems.length === 0 ? 0 : 1;
