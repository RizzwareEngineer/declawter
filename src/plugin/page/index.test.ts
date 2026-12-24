import assert from "node:assert/strict";
import { test } from "node:test";
import plugin from "./index.ts";
import { mountPage } from "./page.ts";

test("OpenClaw gets one page, and its menu always shows the way to it", async () => {
  const pages: unknown[] = [];
  const ways: unknown[] = [];
  const ui = {
    registerPage: (page: unknown) => pages.push(page),
    registerNavigation: (way: unknown) => ways.push(way),
  };
  await plugin.activate({ ui } as unknown as Parameters<typeof plugin.activate>[0]);
  assert.deepEqual(pages, [{ id: "list", label: "DeClawter", mount: mountPage }]);
  assert.deepEqual(ways, [{ id: "list", label: "DeClawter", page: { id: "list" }, defaultVisible: true }]);
});
