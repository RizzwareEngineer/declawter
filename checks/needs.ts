export interface Need {
  match: string;
  needs: string[];
}

export interface Change {
  status: string;
  paths: string[];
}

const everything = ["reviewer", "fast simulation"];

export function readChanges(nameStatus: string): Change[] {
  const fields = nameStatus.split("\0");
  if (fields.pop() !== "") throw new Error("git diff: the list of changed files is cut off");
  const changes: Change[] = [];
  while (fields.length > 0) {
    const status = fields.shift() ?? "";
    if (!/^([AMDT]|[RC]\d+)$/.test(status)) throw new Error(`git diff: unexpected status "${status}"`);
    const names = /^[RC]/.test(status) ? 2 : 1;
    const paths = fields.splice(0, names);
    if (paths.length < names || paths.includes("")) throw new Error(`git diff: no file name after ${status}`);
    changes.push({ status, paths });
  }
  return changes;
}

export function needsOf(changes: Change[], map: Need[]): string[] {
  const needs = new Set<string>();
  for (const { status, paths } of changes) {
    for (const path of paths) {
      const known = map.find(({ match }) => new RegExp(match).test(path));
      for (const need of known?.needs ?? everything) needs.add(need);
      if (status === "D" && path.endsWith(".test.ts")) needs.add("reviewer");
    }
  }
  return [...needs].sort();
}
