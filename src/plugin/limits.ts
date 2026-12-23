import { createHash } from "node:crypto";

export const partSize = 60_000;
export const mostParts = 4;

const mostValues = 3000;
const mostBytes = 200_000;

const countValues = (value: unknown): number =>
  value !== null && typeof value === "object"
    ? Object.values(value).reduce((sum: number, inner) => sum + countValues(inner), 1)
    : 1;

export const pageFrom = <Item>(
  all: Item[],
  from: number,
): { items: Item[]; version: string; next?: number } => {
  const version = createHash("sha256").update(JSON.stringify(all)).digest("hex").slice(0, 16);
  let values = 0;
  let bytes = 0;
  let end = from;
  for (const item of all.slice(from)) {
    values += countValues(item);
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (end > from && (values > mostValues || bytes > mostBytes)) break;
    end++;
  }
  return { items: all.slice(from, end), version, ...(end < all.length ? { next: end } : {}) };
};

export const partOf = (text: string, part: number) => ({
  text: text.slice(part * partSize, (part + 1) * partSize),
  parts: Math.ceil(text.length / partSize),
});
