import assert from "node:assert/strict";
import { test } from "node:test";
import { largestBody, readBody } from "./body.ts";

const type = (value: string) => [{ name: "content-type", value }];
const form = (part: string) => Buffer.from(`--b\r\n${part}\r\n--b--\r\n`);
const multipart = type('multipart/form-data; boundary="b"');
const file = (contentType: string, content: string) =>
  form(
    `Content-Disposition: form-data; name="f"; filename="f"\r\nContent-Type: ${contentType}\r\n\r\n${content}`,
  );

test("a readable body is returned as text", () => {
  assert.equal(readBody([], Buffer.from("é")), "é");
  assert.equal(readBody([{ name: "content-encoding", value: "identity" }], Buffer.from("a")), "a");
  assert.equal(readBody([], Buffer.alloc(largestBody, "a"))?.length, largestBody);
  assert.ok(readBody(multipart, form('Content-Disposition: form-data; name="a"\r\n\r\nx')));
  assert.ok(readBody(type("multipart/form-data; boundary=b"), file("text/csv", "a,b")));
  assert.ok(readBody(multipart, file("application/octet-stream", "")));
});

test("a body that the guard can't read is refused", () => {
  assert.equal(readBody([], Buffer.alloc(largestBody + 1, "a")), undefined);
  assert.equal(readBody([], Buffer.from([0x4a, 0xff, 0xfe])), undefined);
  assert.equal(readBody([], Buffer.from("J\0a\0n\0e\0")), undefined);
  for (const value of ["gzip", "identity, br", "GZIP"])
    assert.equal(readBody([{ name: "Content-Encoding", value }], Buffer.from("a")), undefined, value);
  assert.equal(readBody(multipart, file("application/pdf", "%PDF-1.4")), undefined);
  assert.equal(
    readBody(type(" multipart/form-data; boundary=b"), file("application/pdf", "%PDF")),
    undefined,
  );
  assert.equal(readBody(multipart, file("text/plain", "a\u0001b")), undefined);
  const readable = 'Content-Disposition: form-data; name="a"\r\n\r\nx';
  const unreadable = "Content-Type: application/pdf\r\n\r\n%PDF-1.4";
  assert.equal(readBody(multipart, form(`${readable}\r\n--b\r\n${unreadable}`)), undefined);
  assert.equal(readBody(multipart, Buffer.from("no parts here")), undefined);
  assert.equal(readBody(type("multipart/form-data"), form("\r\nx")), undefined);
  const other = type('multipart/form-data; boundary="other"');
  const field = form('Content-Disposition: form-data; name="a"\r\n\r\nx');
  assert.equal(readBody(other, field), undefined);
  assert.equal(readBody([...multipart, ...other], field), undefined);
});
