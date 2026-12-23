import {
  argumentsFor,
  browserCommand,
  type Command,
  coverLinks,
  isOnly,
  readyForPassword,
  type SignIn,
  shorten,
} from "./browser.ts";
import type { Report } from "./feature.ts";
import { outputOf } from "./sandbox.ts";
import type { Details, Job } from "./types.ts";

export type Visit = {
  sandbox: string;
  job: Job;
  start: string;
  signIn?: SignIn;
  report?: Report;
  busy: boolean;
};

const noPasswordField =
  'This is no password field, or it can\'t be read. If a new snapshot shows no password field either, report "needs-person"';

export const createVisits = (
  parts: { details: () => Details },
  inside: (sandbox: string, argv: string[]) => Promise<string>,
  coverFor: (job: Job, text: string) => string,
) => {
  const visits = new Map<string, Visit>();

  const visitOf = (sessionKey: string | undefined) => {
    const visit = visits.get(sessionKey ?? "");
    if (!visit || visit.report) throw new Error("No job is running for this agent");
    return visit;
  };

  const useBrowser = async (sessionKey: string | undefined, command: Command) => {
    const visit = visitOf(sessionKey);
    if (visit.busy) throw new Error("Wait for the last command first");
    visit.busy = true;
    const { job, sandbox, start, signIn } = visit;
    const show = (args: string[]) =>
      inside(sandbox, browserCommand(args))
        .catch(outputOf)
        .then((text) => coverFor(job, coverLinks(text, start, signIn?.password)));
    try {
      const goesBack = command.command === "goto" && isOnly("start", command.target);
      const wanted = goesBack ? { ...command, target: start } : command;
      const args = argumentsFor(wanted, job.plan, parts.details(), signIn);
      const [, field = "", typed] = args;
      if (signIn && typed === signIn.password) {
        const type = await inside(sandbox, browserCommand(readyForPassword(field))).catch(() => "");
        if (type.trim() !== '"password"') throw new Error(noPasswordField);
      }
      const answer = await show(args);
      const looks = ["snapshot", "find", "tab-list"].includes(command.command);
      const page = looks ? answer : await show(["snapshot"]);
      const refusal = !looks && /### Error|failed:/.test(answer) ? `${answer.slice(-1500)}\n\n` : "";
      return shorten(`${refusal}${page}`);
    } finally {
      visit.busy = false;
    }
  };

  const takeReport = (sessionKey: string | undefined, report: Report) => {
    visitOf(sessionKey).report = report;
  };

  return { visits, useBrowser, takeReport };
};
