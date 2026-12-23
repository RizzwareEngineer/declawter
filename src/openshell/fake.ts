import { readFileSync } from "node:fs";
import type { Policy } from "./policy.ts";
import type { Shell } from "./shell.ts";

export const closedPolicy: Policy = {
  version: 1,
  filesystem_policy: {
    include_workdir: false,
    read_only: ["/usr", "/etc"],
    read_write: ["/sandbox", "/tmp"],
  },
  landlock: { compatibility: "best_effort" },
  network_policies: {},
  network_middlewares: {},
};

type Answers = { prover?: { code: number; result?: string }; onSet?: (policy: Policy) => Policy };

export const fakeOpenShell = (answers: Answers = {}) => {
  const state = { policy: structuredClone(closedPolicy), providers: [] as string[], version: 1 };
  const calls: string[][] = [];
  const provided = () =>
    Object.fromEntries(state.providers.map((name) => [`_provider_${name}`, { name: `_provider_${name}` }]));
  const run: Shell = async (argv) => {
    calls.push(argv);
    const ok = (body: unknown = "") => ({
      code: 0,
      stdout: typeof body === "string" ? body : JSON.stringify(body),
      stderr: "",
    });
    const command = argv.slice(0, argv[1] === "sandbox" ? 4 : 3).join(" ");
    switch (command) {
      case "openshell policy get": {
        const { network_policies, network_middlewares, ...rest } = state.policy;
        const full = argv.includes("--full") ? { ...network_policies, ...provided() } : network_policies;
        return ok({
          active_version: state.version,
          hash: `hash-${state.version}`,
          policy: {
            ...rest,
            ...(Object.keys(full).length > 0 ? { network_policies: full } : {}),
            ...(Object.keys(network_middlewares).length > 0 ? { network_middlewares } : {}),
          },
        });
      }
      case "openshell policy set": {
        const written = JSON.parse(readFileSync(argv[argv.indexOf("--policy") + 1] ?? "", "utf8")) as Policy;
        state.policy =
          answers.onSet && Object.keys(written.network_policies).length > 0
            ? answers.onSet(written)
            : written;
        state.version += 1;
        return ok();
      }
      case "openshell sandbox provider list":
        return ok({ next_page_token: "", providers: state.providers.map((name) => ({ name })) });
      case "openshell sandbox provider attach":
        state.providers.push(argv[5] ?? "");
        return ok();
      case "openshell sandbox provider detach":
        state.providers = state.providers.filter((name) => name !== argv[5]);
        return ok();
    }
    if (argv[0] === "openshell-prover") {
      const { code, result } = answers.prover ?? { code: 0, result: "within_boundary" };
      return { code, stdout: result ? JSON.stringify({ result }) : "", stderr: "" };
    }
    throw new Error(`The fake does not know ${argv.join(" ")}`);
  };
  return { run, state, calls };
};
