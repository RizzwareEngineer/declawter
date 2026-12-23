export const mostLines = 500;

const notCode = /(?:\.(?:test|live)\.ts|\.md|package-lock\.json)$|^src\/testing\/|^src\/guard\/proto\//;
const allowed = /^Size allowed by DC: \S.*$/m;

export function addedCode(numstat: string): number {
  return numstat
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .filter(([, , path = ""]) => !notCode.test(path))
    .reduce((sum, [added]) => sum + (Number(added) || 0), 0);
}

export function sizeProblem(added: number, body: string): string | undefined {
  if (added <= mostLines || allowed.test(body)) return undefined;
  return `This pull request adds ${added} lines of code without tests, and ${mostLines} is the most. Split it, or ask DC and add the line "Size allowed by DC: <reason>"`;
}
