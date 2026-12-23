export const headings = ["What Changed", "Verification", "Risk and Rollback", "Deploy Notes"];

export function missingHeadings(body: string): string[] {
  const lines = new Set(body.split(/\r?\n/).map((line) => line.trimEnd()));
  return headings.filter((heading) => !lines.has(`## ${heading}`));
}
