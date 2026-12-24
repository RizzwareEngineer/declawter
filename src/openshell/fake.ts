import { readFileSync } from "node:fs";
import type { Endpoint, Policy } from "./policy.ts";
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

type Answers = {
  prover?: { code: number; result?: string };
  onSet?: (policy: Policy) => Policy;
  loads?: () => boolean;
  fails?: (command: string) => boolean;
  start?: Policy;
  loginOpens?: Endpoint[];
};
type Proven = { live: Policy; approved: Policy };

const readPolicy = (file: string | undefined) => JSON.parse(readFileSync(file ?? "", "utf8")) as Policy;
const after = (argv: string[], option: string) => argv[argv.indexOf(option) + 1];

export const fakeOpenShell = (answers: Answers = {}) => {
  const start = structuredClone(answers.start ?? closedPolicy);
  const state = { policy: start, loaded: 1, version: 1, providers: [] as string[] };
  const calls: string[][] = [];
  const proven: Proven[] = [];
  const provided = () =>
    Object.fromEntries(
      state.providers.map((name) => [
        `_provider_${name}`,
        { name: `_provider_${name}`, ...(answers.loginOpens ? { endpoints: answers.loginOpens } : {}) },
      ]),
    );
  const run: Shell = async (argv) => {
    calls.push(argv);
    await new Promise(setImmediate);
    const ok = (body: unknown = "") => ({
      code: 0,
      stdout: typeof body === "string" ? body : JSON.stringify(body),
      stderr: "",
    });
    const command = argv.slice(0, argv[1] === "sandbox" ? 4 : 3).join(" ");
    if (answers.fails?.(argv.join(" "))) return { code: 1, stdout: "", stderr: "no answer" };
    switch (command) {
      case "openshell policy get": {
        if (argv.includes("--rev")) {
          const version = Number(after(argv, "--rev"));
          return ok({
            version,
            active_version: state.version,
            status: version === state.loaded ? "loaded" : "pending",
          });
        }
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
        const written = readPolicy(after(argv, "--policy"));
        const orders = Object.values(written.network_middlewares).map(({ order }) => order);
        if (new Set(orders).size !== orders.length)
          return { code: 1, stdout: "", stderr: "use duplicate order" };
        const opens = Object.keys(written.network_policies).length > 0;
        state.policy = answers.onSet && opens ? answers.onSet(written) : written;
        state.version += 1;
        if (argv.includes("--wait") && (answers.loads?.() ?? true)) state.loaded = state.version;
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
      proven.push({ live: readPolicy(argv[2]), approved: readPolicy(after(argv, "--boundary")) });
      const { code, result } = answers.prover ?? { code: 0, result: "within_boundary" };
      return { code, stdout: result ? JSON.stringify({ result }) : "", stderr: "" };
    }
    throw new Error(`The fake does not know ${argv.join(" ")}`);
  };
  return { run, state, calls, proven };
};
