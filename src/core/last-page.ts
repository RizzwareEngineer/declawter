import type { Static, TSchema } from "typebox";
import type { Work } from "./feature.ts";

const longestText = 20_000;

export const judgeLastPage = async <Schema extends TSchema>(
  work: Work,
  question: { instructions: string; schema: Schema; about?: Record<string, string> },
): Promise<Static<Schema>> => {
  const { text } = await work.lastPage();
  const { instructions, schema, about } = question;
  return work.judge({ instructions, schema, data: { ...about, text: text.slice(0, longestText) } });
};
