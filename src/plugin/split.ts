export const partSize = 60_000;
export const mostParts = 4;

export const partOf = (text: string, part: number) => ({
  text: text.slice(part * partSize, (part + 1) * partSize),
  parts: Math.ceil(text.length / partSize),
});

export const allParts = (text: string) =>
  Array.from({ length: partOf(text, 0).parts }, (_, part) => partOf(text, part).text);
