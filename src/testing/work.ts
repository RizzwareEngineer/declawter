import { fileURLToPath } from "node:url";
import { Parse } from "typebox/value";
import { approvedDetail } from "../core/browser.ts";
import type { Page, Work } from "../core/feature.ts";
import type { Result } from "../core/state.ts";
import type { Details, Finding, Found, Job, Known, Plan } from "../core/types.ts";
import { shell, succeed } from "../openshell/shell.ts";

const mailTool = fileURLToPath(new URL("../../sandbox/mail.mjs", import.meta.url));

type Answers = {
  plan: Plan;
  mail?: number;
  judge?: (data: unknown, instructions: string) => unknown;
  pages?: Record<string, Page>;
  lastPage?: string;
  details?: Details;
  done?: Record<string, Job>;
  known?: Known[];
  asked?: Map<string, number>;
  browse?: Result;
  run?: (argv: string[]) => string | Promise<string>;
};

export const jobWith = (plan: Plan): Job => ({
  id: "job",
  kind: "inbox",
  findingId: "finding",
  plan,
  status: "running",
  summary: "",
  proof: {},
  createdAt: 0,
  startedAt: 0,
  endedAt: null,
});

export const findingFrom = ({ key: id, ...found }: Found): Finding => ({
  ...found,
  id,
  kind: "inbox",
  status: "open",
  cameBack: false,
});

export const testWork = ({
  plan,
  mail,
  judge,
  pages = {},
  lastPage,
  details = {},
  done = {},
  known = [],
  asked = new Map(),
  browse,
  run,
}: Answers) => {
  const commands: string[][] = [];
  const browsed: { goal: string; start: string }[] = [];
  const work: Work = {
    job: jobWith(plan),
    signal: new AbortController().signal,
    detail: (name) => approvedDetail(name, plan, details),
    lastDone: (key) => done[key],
    known: () => known,
    asked: () => asked,
    noteAsked: (address, at = Date.now()) => {
      asked.set(address.toLowerCase(), Math.max(at, asked.get(address.toLowerCase()) ?? 0));
    },
    run: (argv, options) => {
      if (argv[1] !== "/opt/declawter/mail.mjs") {
        commands.push(argv);
        return Promise.resolve(run?.(argv) ?? "");
      }
      process.env.DECLAWTER_MAIL_URL = `http://127.0.0.1:${mail}`;
      process.env.DECLAWTER_GMAIL_TOKEN = "test";
      return succeed(shell, [process.execPath, mailTool], options);
    },
    read: async (url) => {
      const page = pages[url];
      if (page === undefined) throw new Error(`There is no test page at ${url}`);
      return page;
    },
    lastPage: async () => {
      if (lastPage === undefined) throw new Error("The browser shows no page");
      return { text: lastPage, links: [] };
    },
    judge: async ({ data, instructions, schema }) => Parse(schema, judge?.(data, instructions)) as never,
    browse: async (task) => {
      browsed.push(task);
      return browse ?? { status: "done", summary: "The page confirmed it" };
    },
  };
  return { work, commands, browsed };
};
