import { randomUUID } from "node:crypto";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import { app } from "../app.ts";

const agentId = "main";
const sessionKey = `agent:${agentId}:${app.id}`;
const listAddress = `/plugin?plugin=${app.id}&id=list`;

export const createChat = (api: OpenClawPluginApi) => {
  const { agent, system } = api.runtime;

  const openChat = async () => {
    const known = await system.captureSessionGeneration({ agentId, sessionKey });
    if (known) return known;
    await agent.session.upsertSessionEntry({
      agentId,
      sessionKey,
      storePath: agent.session.resolveStorePath(undefined, { agentId }),
      entry: { sessionId: randomUUID(), updatedAt: Date.now(), label: app.name },
    });
    const made = await system.captureSessionGeneration({ agentId, sessionKey });
    if (!made) throw new Error(`The chat of ${app.name} could not be opened`);
    return made;
  };

  let last: Promise<unknown> = Promise.resolve();

  const tellFound = (jobId: string, title: string, count: number) => {
    const post = async () => {
      const text = `**${title}: ${count} new on your list.** Nothing happens until you approve it.\n\n[Open the list](${listAddress})`;
      const posted = await system.postSessionNotice({
        generation: await openChat(),
        notice: { type: "found", text, data: { count } },
        idempotencyKey: `${app.id}:${jobId}`,
      });
      if (posted.status !== "posted")
        throw new Error(`The chat message was not posted: ${JSON.stringify(posted)}`);
    };
    last = last.then(post).catch((problem) => api.logger.error(String(problem)));
    return last;
  };

  return { tellFound };
};
