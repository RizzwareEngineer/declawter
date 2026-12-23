import { findPrivate } from "./private.ts";
import { git, gitBytes } from "./run.ts";

const identity = /^(author|committer) (.*) <(.*)> \d+ [+-]\d+$/gm;
const publicIdentity = /^[^@]+@users\.noreply\.github\.com$|^noreply@(?:github|anthropic)\.com$/;
const submodule = "160000";
const absent = "000000";

function readObjects(folder: string, names: string[]): { name: string; bytes: Buffer }[] {
  const bytes = gitBytes(folder, names.map((name) => `${name}\n`).join(""), "cat-file", "--batch");
  let start = 0;
  return names.map((name) => {
    const end = bytes.indexOf("\n", start);
    const header = bytes.toString("utf8", start, end);
    const size = /^[0-9a-f]+ (?:blob|commit) (\d+)$/.exec(header)?.[1];
    if (size === undefined || !header.startsWith(name)) throw new Error(`git cat-file: ${header}`);
    start = end + Number(size) + 2;
    return { name, bytes: bytes.subarray(end + 1, start - 1) };
  });
}

function readVersions(folder: string, commits: string[]): { paths: Set<string>; blobs: Map<string, string> } {
  const options = ["-r", "-m", "--root", "--no-commit-id", "--no-renames", "-z"];
  const input = commits.map((commit) => `${commit}\n`).join("");
  const fields = gitBytes(folder, input, "diff-tree", "--stdin", ...options)
    .toString("utf8")
    .split("\0");
  if (fields.pop() !== "" || fields.length % 2 !== 0) throw new Error("git diff-tree: the list is cut off");
  const paths = new Set<string>();
  const blobs = new Map<string, string>();
  for (let index = 0; index < fields.length; index += 2) {
    const [header = "", path = ""] = fields.slice(index, index + 2);
    const [, mode, blob] = /^:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]+) [AMDT]$/.exec(header) ?? [];
    if (mode === undefined || blob === undefined) throw new Error(`git diff-tree: ${header}`);
    paths.add(path);
    if (mode !== submodule && mode !== absent && path !== "package-lock.json") blobs.set(blob, path);
  }
  return { paths, blobs };
}

function findInCommit(text: string, terms: string[]): string[] {
  const found: string[] = [];
  let identities = 0;
  const rest = text.replace(identity, (_line, role: string, name: string, address: string) => {
    identities += 1;
    if (!publicIdentity.test(address)) found.push(`an ${role} address that is not a noreply address`);
    return name;
  });
  if (identities < 2) found.push("an author or a committer that can't be read");
  return [...found, ...findPrivate(rest, terms).map(({ what }) => what)];
}

export function findInHistory(folder: string, terms: string[]): string[] {
  const commits = git(folder, "rev-list", "HEAD").split("\n").filter(Boolean);
  const { paths, blobs } = readVersions(folder, commits);
  return [
    ...readObjects(folder, commits).flatMap(({ name, bytes }) =>
      findInCommit(bytes.toString("utf8"), terms).map((what) => `commit ${name.slice(0, 9)} holds ${what}`),
    ),
    ...[...paths].flatMap((path) =>
      findPrivate(path, terms).map(({ what }) => `file name ${JSON.stringify(path)} holds ${what}`),
    ),
    ...readObjects(folder, [...blobs.keys()])
      .filter(({ bytes }) => !bytes.includes(0))
      .flatMap(({ name, bytes }) =>
        findPrivate(bytes.toString("utf8"), terms).map(
          ({ line, what }) => `${blobs.get(name)}:${line} in version ${name.slice(0, 9)} holds ${what}`,
        ),
      ),
  ];
}
