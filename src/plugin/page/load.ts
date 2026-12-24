import type { FindingView, JobView, Overview, StepView } from "../contract.ts";

export type Everything = Overview & { findings: FindingView[]; steps: StepView[]; jobs: JobView[] };

type Page<Item> = { items: Item[]; version: string; next?: number };

const mostTries = 5;

export const allOf = async <Item>(ask: (from: number) => Promise<Page<Item>>): Promise<Item[]> => {
  for (let tries = 0; tries < mostTries; tries++) {
    const { items, version, next: second } = await ask(0);
    const all = [...items];
    let next = second;
    while (next !== undefined) {
      const page = await ask(next);
      if (page.version !== version) break;
      all.push(...page.items);
      next = page.next;
    }
    if (next === undefined) return all;
  }
  throw new Error("The list changes too fast to read right now");
};
