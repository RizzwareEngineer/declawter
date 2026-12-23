const mostWords = 5;
const longestName = 60;

export const nameFrom = (text: string) => {
  const plain = text
    .replace(/[^\p{L}\p{M}\p{N}\s&.,'’?!:;。！？@+_-]/gu, "")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/\s+/g, " ");
  const [sentence = ""] = /^.*?(?:(?<!^\p{L}{1,3})[.!?:;](?= )|[。！？]|$)/u.exec(plain) ?? [];
  return sentence
    .split(" ")
    .slice(0, mostWords)
    .join(" ")
    .slice(0, longestName)
    .replace(/[\s,:;]+$/, "");
};
