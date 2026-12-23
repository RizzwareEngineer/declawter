import { type Header, multipartParts } from "./rules.ts";

export const largestBody = 262_144;

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
const textType =
  /^(?:text\/|application\/(?:json|xml|x-www-form-urlencoded|[\w.-]+\+(?:json|xml))\s*(?:;|$))/i;
const control = /(?![\t-\r])\p{Cc}/u;

const valuesOf = (headers: Header[], name: string) =>
  headers.filter((header) => header.name.toLowerCase() === name).map(({ value }) => String(value).trim());

export const isEncoded = (headers: Header[]) =>
  valuesOf(headers, "content-encoding").some((value) => value.toLowerCase() !== "identity");

const isReadablePart = ({ head, content }: { head: string; content: string }) => {
  if (content === "") return true;
  const type = /^content-type:\s*(.*)$/im.exec(head)?.[1];
  return !control.test(content) && (type === undefined || textType.test(type));
};

const isReadableMultipart = (type: string, text: string) => {
  const [, quoted, bare] = /;\s*boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(type) ?? [];
  const boundary = quoted ?? bare;
  if (!boundary || text.split(/\r?\n/, 1)[0] !== `--${boundary}`) return false;
  const parts = multipartParts(text);
  return parts.length > 0 && parts.every(isReadablePart);
};

export const readBody = (headers: Header[], bytes: Uint8Array): string | undefined => {
  if (bytes.length > largestBody || isEncoded(headers) || bytes.includes(0)) return undefined;
  let text: string;
  try {
    text = strictUtf8.decode(bytes);
  } catch {
    return undefined;
  }
  const multipart = valuesOf(headers, "content-type").filter((type) => /^multipart\//i.test(type));
  return multipart.every((type) => isReadableMultipart(type, text)) ? text : undefined;
};
