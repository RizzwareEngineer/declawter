export const mostLines = 500;

const notCode =
  /\.(?:test|live)\.ts$|\.(?:md|png|jpe?g|gif|webp|ico|woff2)$|(?:^|\/)package-lock\.json$|^src\/testing\/|^src\/guard\/proto\//;
const allowed = /^Size allowed by DC: (?!<)\S.*$/m;

type Added = { lines: number; unread: string[] };

export function addedCode(numstat: string): Added {
  const fields = numstat.split("\0");
  const sum: Added = { lines: 0, unread: [] };
  while (fields.length > 1) {
    const [, added = "", name] = /^(\S+)\t\S+\t(.*)$/s.exec(fields.shift() ?? "") ?? [];
    const path = name || (fields.splice(0, 2)[1] ?? "");
    if (notCode.test(path)) continue;
    if (added === "-") sum.unread.push(path);
    else sum.lines += Number(added);
  }
  return sum;
}

export function judgeSize({ lines, unread }: Added, body: string): { ok: boolean; text: string } {
  const text = [
    `It adds ${lines} lines of code, not counting tests, and ${mostLines} is the most`,
    ...(unread.length > 0 ? [`Git can't count the lines of ${unread.join(", ")}`] : []),
  ].join(". ");
  const [reason] = allowed.exec(body) ?? [];
  if (lines <= mostLines && unread.length === 0) return { ok: true, text };
  if (reason) return { ok: true, text: `${text}. ${reason.trim()}` };
  return {
    ok: false,
    text: `${text}. Split it, or ask DC and add the line "Size allowed by DC: <reason>"`,
  };
}
