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
  return nameStatus
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [status = "", ...paths] = line.split("\t");
      return { status, paths };
    });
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
