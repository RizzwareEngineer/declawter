export const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const messageOf = (problem: unknown) => (problem instanceof Error ? problem.message : String(problem));

export const inBatches = <Item>(items: Item[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

export const safeLink = (link: string | undefined) => {
  const url = URL.parse(link ?? "");
  if (!url || url.username || url.password) return undefined;
  return url.protocol === "https:" || url.protocol === "mailto:" ? url.href : undefined;
};
