export type Field = { name: string; value: string; labelled: boolean; inPath?: true };

const longestName = 100;
const marks = new Set(Array.from("<>\"'&;?=:,{}[]()|\\\t\r\n", (mark) => mark.charCodeAt(0)));
const isMark = Array.from({ length: 128 }, (_, code) => marks.has(code));
const apostrophe = 39;
const index = /\[[^<>"'&;?=:,{}[\]()|\\\s]*\]/y;
const sign = /["'\\\s]{0,9}[=:]/y;
const isLetter = (char: string | undefined) => char !== undefined && /\p{L}/u.test(char);

const matchAt = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0].length ?? 0;
};

const endOfPiece = (text: string, from: number) => {
  let at = from;
  for (; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code === apostrophe && isLetter(text[at - 1]) && isLetter(text[at + 1])) continue;
    if (isMark[code]) break;
  }
  while (at > from && text[at] === "[") {
    const length = matchAt(index, text, at);
    if (length === 0) break;
    at += length;
  }
  return at;
};

const nameOfAnother = /(?:^|\W)(?:name|key|field)$/i;
const valueOfAnother = /(?:^|\W)(?:value|val|name|key|field)$/i;

export const multipartParts = (text: string) => {
  const boundary = /^--[^\r\n]+/.exec(text)?.[0];
  if (!boundary) return [];
  return text
    .split(boundary)
    .slice(1)
    .filter((part) => !part.startsWith("--"))
    .map((part) => {
      const gap = /\r?\n\r?\n/.exec(part);
      if (!gap) return { head: "", content: part };
      const content = part.slice(gap.index + gap[0].length).replace(/\r?\n$/, "");
      return { head: part.slice(0, gap.index), content };
    });
};

const asForm = (text: string) => {
  const parts = multipartParts(text).map(
    ({ head, content }) => `${/\bname="?([^";\r\n]*)/i.exec(head)?.[1] ?? ""}=${content}`,
  );
  return parts.length > 0 ? parts.join("\n") : text;
};

export const fieldsOf = (source: string): Field[] => {
  const text = asForm(source);
  const fields: Field[] = [];
  const outer: string[] = [];
  let group = "";
  let label = "";
  let named = "";
  let inTag = false;
  for (let at = 0; at < text.length; ) {
    const end = endOfPiece(text, at);
    if (end === at) {
      const mark = text[at] ?? "";
      if (mark === "{" || mark === "[") {
        outer.push(group);
        group = `${group} ${label}`.trim().slice(-longestName);
      } else if (mark === "}" || mark === "]") group = outer.pop() ?? "";
      if ("{}[],;&\r\n".includes(mark)) label = "";
      at += 1;
      continue;
    }
    const value = text.slice(at, end).trim();
    const opensTag = text[at - 1] === "<";
    const isSigned = matchAt(sign, text, end) > 0;
    at = end;
    if (value === "") continue;
    if (opensTag || isSigned) {
      label = value.slice(-longestName);
      inTag = !isSigned;
    } else {
      const other = valueOfAnother.test(label) ? named : "";
      fields.push({ name: `${group} ${label} ${other}`.trim(), value, labelled: label !== "" && !inTag });
      if (nameOfAnother.test(label)) named = value.slice(-longestName);
    }
  }
  return fields;
};

export const segmentsOf = (text: string): Field[] => {
  let name = "";
  let end = -1;
  return Array.from(text.matchAll(/(?<=\/)[^/\s?#&=;,"'<>\\]+/g), ({ 0: value, index }) => {
    const field: Field = { name: index === end + 1 ? name : "", value, labelled: true, inPath: true };
    name = value;
    end = index + value.length;
    return field;
  });
};
