import assert from "node:assert/strict";
import { test } from "node:test";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import { createModel } from "./agent.ts";

type Asked = Record<string, unknown>;

const modelWith = (payloads: { text?: string; isError?: boolean }[]) => {
  const asked: Asked[] = [];
  const answer = (request: Asked) => {
    asked.push(request);
    return { payloads, meta: {}, runId: "run", text: "read" };
  };
  const api = {
    config: {},
    logger: { warn: () => {} },
    runtime: {
      agent: { runEmbeddedAgent: async (request: Asked) => answer(request) },
      subagent: {
        run: async (request: Asked) => answer(request),
        waitForRun: async () => ({ status: "ok" }),
        deleteSession: async (request: Asked) => answer(request),
      },
    },
  } as unknown as OpenClawPluginApi;
  return { asked, model: createModel(api) };
};

test("the reader of a photo gets no tool at all, because the letter comes from a stranger", async () => {
  const { asked, model } = modelWith([{ text: "Dear Jane" }, { text: "Bye" }]);
  assert.equal(await model.readPicture("cGhvdG8=", "image/png"), "Dear Jane\nBye");
  assert.deepEqual(asked[0]?.toolsAllow, []);
  assert.deepEqual(asked[0]?.images, [{ type: "image", data: "cGhvdG8=", mimeType: "image/png" }]);
});

test("a photo that gives no text is a problem and not an empty letter", async () => {
  const { model } = modelWith([{ text: "no access", isError: true }]);
  await assert.rejects(model.readPicture("cGhvdG8=", "image/png"), /could not be read/);
});

test("the agent of a job is told to use its two tools, and its session goes away afterwards", async () => {
  const { asked, model } = modelWith([]);
  await model.askAgent({ sessionKey: "agent:x", message: "Go", signal: new AbortController().signal });
  const [run, end] = asked;
  assert.deepEqual(run?.toolsAlsoAllow, ["declawter_browser", "declawter_report"]);
  assert.deepEqual(end, { sessionKey: "agent:x", deleteTranscript: true });
});
