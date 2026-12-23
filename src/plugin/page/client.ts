import type { FeatureClientContract } from "openclaw/plugin-sdk/feature-contract";
import { app } from "../../app.ts";
import type { contract } from "../contract.ts";

const query = { kind: "query" } as const;
const action = { kind: "action" } as const;

export type Contract = typeof contract;
export const browserContract = {
  pluginId: app.id,
  operations: {
    overview: query,
    findings: query,
    steps: query,
    jobs: query,
    activity: query,
    picture: query,
    approve: action,
    "approve-search": action,
    search: action,
    dismiss: action,
    restore: action,
    "finish-step": action,
    "save-details": action,
    "read-letter": action,
    browser: action,
    report: action,
  },
} satisfies FeatureClientContract<Contract>;
