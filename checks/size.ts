export const mostLines = 500;

const notCode = /\.(?:test|live)\.ts$|\.md$|(?:^|\/)package-lock\.json$|^src\/testing\/|^src\/guard\/proto\//;
const picture = /\.(?:png|jpe?g|gif|webp|ico|woff2)$/;
const allowed = /^Size allowed by DC: (?!<)\S.*$/m;

export function addedCode(numstat: string): number {
  const fields = numstat.split("\0");
  let sum = 0;
  while (fields.length > 1) {
    const [added = "", , name] = (fields.shift() ?? "").split("\t");
    const path = name || (fields.splice(0, 2)[1] ?? "");
    if (notCode.test(path)) continue;
    if (added !== "-") sum += Number(added);
    else if (!picture.test(path))
      throw new Error(`Git reads ${path} as binary, so its lines can't be counted`);
  }
  return sum;
}

export function judgeSize(added: number, body: string): { ok: boolean; text: string } {
  const text = `It adds ${added} lines of code, not counting tests, and ${mostLines} is the most`;
  const [reason] = allowed.exec(body) ?? [];
  if (added <= mostLines) return { ok: true, text };
  if (reason) return { ok: true, text: `${text}. ${reason.trim()}` };
  return {
    ok: false,
    text: `${text}. Split it, or ask DC and add the line "Size allowed by DC: <reason>"`,
  };
}
