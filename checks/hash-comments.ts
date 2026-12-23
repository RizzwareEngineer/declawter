const heredoc = /<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/y;
const single = /'(?:[^']|'')*'/y;
const double = /"(?:[^"\\]|\\[\s\S])*"/y;
const escapedSingle = /'(?:[^'\\]|\\[\s\S])*'/y;
const blockHeader = /[|>][-+\d]*[ \t]*(#.*)?\r?$/my;

function matchAt(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

function lineEnd(text: string, index: number): number {
  const end = text.indexOf("\n", index);
  return end === -1 ? text.length : end;
}

function everyHash(text: string): number[] {
  return [...text.matchAll(/(?<!\S)#(?!!)/g)].map(({ index }) => index);
}

function scanShell(text: string): number[] | undefined {
  const found: number[] = [];
  const open: string[] = [];
  let endings: string[] = [];
  let wordStart = true;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (char === "\\") {
      index += 1;
      wordStart = text[index] === "\n";
    } else if (open.at(-1) === '"') {
      wordStart = false;
      if (char === '"') open.pop();
      if (text.startsWith("$(", index)) {
        open.push("(");
        index += 1;
        wordStart = true;
      }
    } else if (char === "'") {
      const end =
        text[index - 1] === "$"
          ? index + (matchAt(escapedSingle, text, index)?.[0].length ?? 0) - 1
          : text.indexOf("'", index + 1);
      if (end < index) return undefined;
      index = end;
      wordStart = false;
    } else if (char === '"' || char === "(") {
      open.push(char);
      wordStart = char === "(";
    } else if (char === "#" && wordStart) {
      if (text[index + 1] !== "!" || text.slice(0, index).trim() !== "") found.push(index);
      index = lineEnd(text, index) - 1;
    } else if (char === "<" && text[index - 1] !== "<" && matchAt(heredoc, text, index)) {
      const [whole = "", , ending = ""] = matchAt(heredoc, text, index) ?? [];
      endings.push(ending);
      index += whole.length - 1;
      wordStart = false;
    } else if (char === "\n") {
      for (const ending of endings) {
        const rest = text.slice(index + 1);
        const last = new RegExp(`^[ \\t]*${ending}\\r?$`, "m").exec(rest);
        if (!last) continue;
        for (const line of rest.slice(0, last.index).matchAll(/^[ \t]*#(?!!)/gm)) {
          found.push(index + line.index + line[0].length);
        }
        index += last.index + last[0].length;
      }
      endings = [];
      wordStart = true;
    } else {
      if (char === ")" && open.at(-1) === "(") open.pop();
      wordStart = /[\s;&|)]/.test(char);
    }
  }
  return open.includes('"') ? undefined : found;
}

function blockEnd(text: string, start: number, parent: number): number {
  let end = start;
  while (end < text.length) {
    const line = text.slice(end, lineEnd(text, end));
    if (line.trim() !== "" && line.search(/\S/) <= parent) break;
    end = Math.min(lineEnd(text, end) + 1, text.length);
  }
  return end;
}

function scanYaml(text: string): number[] | undefined {
  const found: number[] = [];
  let depth = 0;
  let valueStart = true;
  let lineStart = 0;
  let token = -1;
  let parent = -1;
  const newLine = (start: number): void => {
    lineStart = start;
    valueStart = true;
    token = -1;
    parent = -1;
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    const beforeSpace = /\s|^$/.test(text[index + 1] ?? "");
    const column = index - lineStart;
    if (char === "\n") {
      newLine(index + 1);
    } else if (char === "#" && /\s|^$/.test(text[index - 1] ?? "")) {
      found.push(index);
      index = lineEnd(text, index) - 1;
    } else if (char === ":" && (beforeSpace || depth > 0)) {
      valueStart = beforeSpace || /["']/.test(text[index - 1] ?? "");
      if (depth === 0) parent = token;
    } else if (valueStart && /[-?]/.test(char) && beforeSpace) {
      parent = column;
    } else if (valueStart && /[!&]/.test(char)) {
      while (/\S/.test(text[index + 1] ?? "")) index += 1;
    } else if (valueStart && depth === 0 && matchAt(blockHeader, text, index)) {
      const [header = "", comment] = matchAt(blockHeader, text, index) ?? [];
      if (comment !== undefined) found.push(index + header.indexOf("#"));
      const start = Math.min(lineEnd(text, index) + 1, text.length);
      const end = blockEnd(text, start, parent);
      const block = text.slice(start, end);
      for (const offset of scanShell(block) ?? everyHash(block)) found.push(start + offset);
      index = end - 1;
      newLine(end);
    } else if (/\S/.test(char)) {
      if (token === -1) token = column;
      if (valueStart && /["']/.test(char)) {
        const quoted = matchAt(char === '"' ? double : single, text, index);
        if (!quoted) return undefined;
        index += quoted[0].length - 1;
        valueStart = false;
      } else if (/[[{]/.test(char) && (valueStart || depth > 0)) {
        depth += 1;
        valueStart = true;
      } else if (/[\]}]/.test(char) && depth > 0) {
        depth -= 1;
        valueStart = false;
      } else {
        valueStart = depth > 0 && char === ",";
      }
    }
  }
  return found;
}

export function hashComments(file: string, text: string): number[] {
  const scan = file.endsWith(".sh") ? scanShell : scanYaml;
  const lines = (scan(text) ?? everyHash(text)).map((index) => text.slice(0, index).split("\n").length);
  return [...new Set(lines)].sort((a, b) => a - b);
}
