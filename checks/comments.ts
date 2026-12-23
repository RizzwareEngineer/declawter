import jsTokens from "js-tokens";

const hashComment = /^\s*#(?!!)/;
const isHashFile = (file: string): boolean => /\.(sh|ya?ml)$|(^|\/)Dockerfile$/.test(file);

export function findComments(file: string, text: string): number[] {
  if (/\.(ts|js|mjs)$/.test(file)) {
    const lines: number[] = [];
    let line = 1;
    for (const token of jsTokens(text)) {
      if (token.type === "SingleLineComment" || token.type === "MultiLineComment") lines.push(line);
      line += token.value.split("\n").length - 1;
    }
    return lines;
  }
  if (file.endsWith(".css")) {
    return text.split("\n").flatMap((content, index) => (content.includes("/*") ? [index + 1] : []));
  }
  if (isHashFile(file)) {
    return text.split("\n").flatMap((content, index) => (hashComment.test(content) ? [index + 1] : []));
  }
  return [];
}
