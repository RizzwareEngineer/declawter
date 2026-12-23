import assert from "node:assert/strict";
import { test } from "node:test";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import { createChat } from "./chat.ts";

const sessionKey = "agent:main:declawter";
type Notice = { generation: string; notice: { text: string }; idempotencyKey: string };

const setUp = ({ chat = "", refuseFirst = false, hangFirst = false, status = "posted" } = {}) => {
  let sessionId = chat;
  let refuse = refuseFirst;
  let hang = hangFirst;
  const made: unknown[] = [];
  const posted: Notice[] = [];
  const errors: string[] = [];
  const api = {
    logger: { error: (text: string) => errors.push(text) },
    runtime: {
      agent: {
        session: {
          resolveStorePath: () => "/store",
          upsertSessionEntry: async (request: {
            sessionKey: string;
            entry: { sessionId: string; label: string };
          }) => {
            made.push([request.sessionKey, request.entry.label]);
            sessionId = request.entry.sessionId;
          },
        },
      },
      system: {
        captureSessionGeneration: async () => sessionId || undefined,
        postSessionNotice: async (notice: Notice) => {
          if (refuse) {
            refuse = false;
            throw new Error("The chat is locked");
          }
          if (hang) {
            hang = false;
            return new Promise(() => {});
          }
          if (notice.generation === sessionId) posted.push(notice);
          return { status, delivered: false };
        },
      },
    },
  } as unknown as OpenClawPluginApi;
  return { ...createChat(api, 50), made, posted, errors };
};

test("two searches that end together share one new chat, and each says what is new", async () => {
  const { tellFound, made, posted, errors } = setUp();
  await Promise.all([tellFound("1", "Subscriptions", 3), tellFound("2", "Marketing mail", 10)]);
  assert.deepEqual(made, [[sessionKey, "DeClawter"]]);
  assert.deepEqual(
    posted.map(({ notice, idempotencyKey }) => [notice.text.split("\n")[0], idempotencyKey]),
    [
      ["**Subscriptions: 3 new on your list.** Nothing happens until you approve it.", "declawter:1"],
      ["**Marketing mail: 10 new on your list.** Nothing happens until you approve it.", "declawter:2"],
    ],
  );
  assert.match(posted[0]?.notice.text ?? "", /\[Open the list\]\(\/plugin\?plugin=declawter&id=list\)$/);
  assert.deepEqual(errors, []);
});

test("a chat that is already there is kept", async () => {
  const { tellFound, made, posted } = setUp({ chat: "known" });
  await tellFound("1", "Subscriptions", 1);
  assert.deepEqual(made, []);
  assert.equal(posted[0]?.generation, "known");
});

test("a message that can't be posted is logged and does not stop the next one", async () => {
  const { tellFound, posted, errors } = setUp({ refuseFirst: true });
  await Promise.all([tellFound("1", "Subscriptions", 1), tellFound("2", "Marketing mail", 1)]);
  assert.deepEqual(errors, ["Error: The chat is locked"]);
  assert.deepEqual(
    posted.map(({ idempotencyKey }) => idempotencyKey),
    ["declawter:2"],
  );
});

test("a message that never ends does not hold back the next one", async () => {
  const { tellFound, posted, errors } = setUp({ hangFirst: true });
  await Promise.all([tellFound("1", "Subscriptions", 1), tellFound("2", "Marketing mail", 1)]);
  assert.deepEqual(errors, ["Error: The chat took too long"]);
  assert.deepEqual(
    posted.map(({ idempotencyKey }) => idempotencyKey),
    ["declawter:2"],
  );
});

test("an answer that is not posted is logged", async () => {
  const { tellFound, errors } = setUp({ status: "stale" });
  await tellFound("1", "Subscriptions", 1);
  assert.match(errors[0] ?? "", /The chat message was not posted.*stale/);
});
