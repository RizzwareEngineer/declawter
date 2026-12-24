import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { defineFeaturePlugin } from "openclaw/plugin-sdk/feature-plugin";
import { app } from "../app.ts";
import { createEngine, sessionPrefix } from "../core/engine.ts";
import { createJudge } from "../core/judge.ts";
import { findingId } from "../core/plan.ts";
import { openState } from "../core/state.ts";
import { createBrokers } from "../features/brokers.ts";
import { createInbox } from "../features/inbox.ts";
import { createPostal } from "../features/postal.ts";
import { createSettlements } from "../features/settlements.ts";
import { createSubscriptions } from "../features/subscriptions.ts";
import { readDetails } from "../guard/details.ts";
import { createLogins } from "../logins/onepassword.ts";
import { createGate } from "../openshell/gate.ts";
import type { TestPlaces } from "../openshell/policy.ts";
import { shell } from "../openshell/shell.ts";
import { createModel } from "./agent.ts";
import { createChat } from "./chat.ts";
import { contract } from "./contract.ts";
import { createPictures, photoFrom, recoverDetails, saveDetails } from "./files.ts";
import { pageFrom } from "./limits.ts";
import { partOf } from "./split.ts";
import { createViews } from "./views.ts";

const hour = 60 * 60_000;

export type PluginParts = {
  detailsFile: string;
  tokenFile: string;
  image: string;
  closedPolicy: string;
  test?: TestPlaces;
};

export const createPlugin = ({ detailsFile, tokenFile, image, closedPolicy, test }: PluginParts) =>
  defineFeaturePlugin({
    contract,
    name: app.name,
    description: "Finds what clutters your life, shows it in one list, and gets rid of what you approve",
    isToolAvailable: (_operation, { sessionKey }) => sessionKey?.startsWith(sessionPrefix) ?? false,
    setup: (api, events) => {
      const model = createModel(api);
      const chat = createChat(api);
      const background = api.lifecycle.runInBackgroundContext;
      if (!background) throw new Error(`${app.name} needs OpenClaw 2026.12.18 or newer`);
      const logProblem = (problem: unknown) => api.logger.error(String(problem));
      const logins = createLogins({ run: shell, tokenFile, vault: app.name });
      const savedLogins = () =>
        logins.list().catch((problem) => {
          logProblem(problem);
          return [];
        });
      const postal = createPostal(test);
      const features = [
        createInbox(test),
        createSubscriptions({ logins: savedLogins, ...(test ? { test } : {}) }),
        createSettlements(test),
        createBrokers(test),
        postal,
      ];
      const judge = createJudge(model.complete);
      const details = () => readDetails(detailsFile);
      const shownDetails = () => {
        try {
          return details();
        } catch (problem) {
          logProblem(problem);
          return {};
        }
      };

      const start = (folder: string) => {
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        const state = openState(join(folder, "state.sqlite"));
        const pictures = createPictures(join(folder, "pictures"));
        const changed = () => events.emit("changed", {});
        const engine = createEngine({
          state,
          gate: createGate(shell, test),
          run: shell,
          features,
          judge,
          askAgent: model.askAgent,
          details,
          image,
          closedPolicy,
          keepProof: pictures.keep,
          onChange: changed,
          onFound: ({ id, kind }, count) => {
            const title = features.find((feature) => feature.kind === kind)?.title ?? app.name;
            void chat.tellFound(id, title, count);
          },
          logins,
          onProblem: logProblem,
          ...(test ? { test } : {}),
        });
        const views = createViews({ state, features, details: shownDetails, hasPicture: pictures.has });
        return { state, pictures, engine, changed, views };
      };

      let running: (ReturnType<typeof start> & { timer: NodeJS.Timeout }) | undefined;
      const now = () => {
        if (!running) throw new Error(`${app.name} is still starting. Try again in a moment`);
        return running;
      };

      api.registerService({
        id: app.id,
        start: async ({ stateDir }) => {
          const started = start(join(stateDir, app.id));
          const timer = background(() => setInterval(() => background(started.engine.everyHour), hour));
          running = { ...started, timer };
          await background(started.engine.start).catch(logProblem);
        },
        stop: async () => {
          if (!running) return;
          const { engine, state, timer } = running;
          running = undefined;
          clearInterval(timer);
          await engine.stop();
          state.close();
        },
      });

      return {
        overview: () => now().views.overview(),
        findings: ({ from }) => pageFrom(now().views.findings(), from),
        steps: ({ from }) => pageFrom(now().views.steps(), from),
        jobs: ({ from }) => pageFrom(now().views.jobs(), from),
        activity: ({ jobId, from }) => pageFrom(now().views.activity(jobId), from),
        picture: ({ jobId, part }) => {
          const { text, parts } = partOf(now().pictures.read(jobId), part);
          return { png: text, parts };
        },
        approve: ({ items }) => {
          const { state, engine, changed } = now();
          const refused = items.flatMap(({ id, hash, confirmed }) => {
            try {
              state.approve(id, hash, confirmed);
              return [];
            } catch (problem) {
              return [{ id, reason: problem instanceof Error ? problem.message : String(problem) }];
            }
          });
          background(engine.tick);
          changed();
          return { refused };
        },
        "approve-search": ({ kind, hash, confirmed }) => {
          const { state, engine } = now();
          const plan = features.find((feature) => feature.kind === kind)?.scan?.plan;
          if (!plan) throw new Error("This feature does not search");
          state.approveScan(kind, plan, hash, confirmed);
          background(() => engine.startScan(kind));
          return {};
        },
        search: ({ kind }) => {
          const { engine } = now();
          background(() => engine.startScan(kind));
          return {};
        },
        dismiss: ({ id }) => {
          const { state, changed } = now();
          state.dismiss(id);
          changed();
          return {};
        },
        restore: ({ id }) => {
          const { state, changed } = now();
          state.restore(id);
          changed();
          return {};
        },
        "finish-step": ({ id }) => {
          const { state, changed } = now();
          state.finishStep(id);
          changed();
          return {};
        },
        "save-details": ({ details: more }) => {
          saveDetails(detailsFile, recoverDetails(detailsFile), more);
          now().changed();
          return {};
        },
        "read-letter": async ({ type, parts }) => {
          const { state, changed } = now();
          const photo = photoFrom(type, parts);
          const found = await postal.fromPicture({
            describe: () => model.readPicture(photo, type),
            judge: (question) => judge(question, AbortSignal.timeout(180_000)),
            at: Date.now(),
            details: details(),
          });
          state.record(postal.kind, [found]);
          changed();
          return { id: findingId(postal.kind, found.key) };
        },
        browser: async (command, context) => {
          if (context.source !== "tool") throw new Error("Only the agent of a job uses this");
          return { page: await now().engine.useBrowser(context.tool.sessionKey, command) };
        },
        report: (report, context) => {
          if (context.source !== "tool") throw new Error("Only the agent of a job uses this");
          now().engine.takeReport(context.tool.sessionKey, report);
          return {};
        },
      };
    },
  });
