import assert from "node:assert/strict";

const longest = 1000;
const attempts = 3;

export const assertFast = async (name: string, work: () => unknown) => {
  let best = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < attempts && best >= longest; attempt += 1) {
    const started = process.cpuUsage();
    await work();
    const { user, system } = process.cpuUsage(started);
    best = Math.min(best, (user + system) / 1000);
  }
  assert.ok(best < longest, `${name} took ${Math.round(best)} ms at best`);
};
