import { createHash } from "node:crypto";
import type { Kind, Plan } from "./types.ts";

const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(ordered);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, content]) => content !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, content]) => [name, ordered(content)]),
  );
};

const digest = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(ordered(value)))
    .digest("hex");

export const planHash = (plan: Plan) => digest(plan);
export const findingId = (kind: Kind, key: string) => digest([kind, key]).slice(0, 16);
