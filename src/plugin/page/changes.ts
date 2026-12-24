import type { FindingView } from "../contract.ts";
import { stateOf } from "./list.ts";
import type { Everything } from "./load.ts";

export const changesIn = (before: Everything, after: Everything) => {
  const states = new Map(before.findings.map((finding) => [finding.id, stateOf(finding)]));
  return after.findings.filter((finding) => {
    const state = states.get(finding.id);
    return state !== undefined && state !== stateOf(finding);
  });
};

export const spokenFor = (changes: FindingView[]) =>
  changes
    .flatMap((finding) => {
      const summary = finding.job?.summary ?? "";
      switch (stateOf(finding)) {
        case "gone":
          return [`${finding.company} is gone. ${summary}`];
        case "failed":
          return [`${finding.company} did not work. ${summary}`];
        case "needs-person":
          return [`${finding.company} needs you. ${summary}`];
        default:
          return [];
      }
    })
    .join(". ");
