import { allParts, mostParts, partSize } from "../split.ts";

const longestSide = 1600;
const largestFile = 40_000_000;
const unreadable = "This file is not a photo that the browser can read. Use a JPEG or PNG photo";

export const fitWithin = (width: number, height: number, longest: number) => {
  const scale = Math.min(1, longest / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

export const photoProblem = ({ type, size }: { type: string; size: number }) => {
  if (type && !type.startsWith("image/")) return unreadable;
  if (size === 0) return "This file is empty";
  return size > largestFile ? "This photo is too large. Use one of at most 40 MB" : undefined;
};

const drawnAt = (bitmap: ImageBitmap, longest: number) => {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, fitWithin(bitmap.width, bitmap.height, longest));
  const paper = canvas.getContext("2d");
  if (!paper) throw new Error(unreadable);
  paper.fillStyle = "white";
  paper.fillRect(0, 0, canvas.width, canvas.height);
  paper.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
};

export const readPhoto = async (file: File) => {
  const problem = photoProblem(file);
  if (problem) throw new Error(problem);
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(unreadable);
  });
  try {
    for (const longest of [longestSide, 1300, 1000]) {
      const canvas = drawnAt(bitmap, longest);
      for (const quality of [0.8, 0.65, 0.5]) {
        const url = canvas.toDataURL("image/jpeg", quality);
        const picture = url.slice(url.indexOf(",") + 1);
        if (picture.length <= partSize * mostParts) return { url, parts: allParts(picture) };
      }
    }
  } finally {
    bitmap.close();
  }
  throw new Error("This photo is too large. Take it again from a little further away");
};
