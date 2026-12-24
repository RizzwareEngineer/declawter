import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import {
  type Access,
  closedNetwork,
  mailProvider,
  type Network,
  networkFor,
  type Policy,
  providersFor,
  reachOnly,
  type TestPlaces,
} from "./policy.ts";
import { type Shell, succeed } from "./shell.ts";

const loadingTries = 120;

export type Proof = { policyHash: string; policyVersion: number; prover: "within_boundary" };
type Revision = { status: string; active_version: number };
type Live = { active_version: number; hash: string; policy: Policy };

const withFiles = async <T>(
  files: Record<string, unknown>,
  use: (path: (name: string) => string) => Promise<T>,
) => {
  const folder = await mkdtemp(join(tmpdir(), "declawter-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      await writeFile(join(folder, name), JSON.stringify(content), { mode: 0o600 });
    }
    return await use((name) => join(folder, name));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

const ownRules = ({ network_policies: _sites, network_middlewares: _guards, ...own }: Policy) => own;

const readsPlainly = (policy: Policy) => {
  const {
    version: _version,
    filesystem_policy: folders,
    landlock: _lock,
    process: _process,
    ...unknown
  } = ownRules(policy);
  if (folders.include_workdir !== false) {
    throw new Error("The sandbox was not made by DeClawter: its folder rules are open");
  }
  if (Object.keys(unknown).length > 0) {
    throw new Error(`The sandbox has rules that DeClawter does not know: ${Object.keys(unknown).join(", ")}`);
  }
};

const unnamed = <T extends object>(entries: Record<string, T> | undefined) =>
  Object.fromEntries(
    Object.entries(entries ?? {}).map(([key, { name: _name, ...rest }]: [string, T & { name?: string }]) => [
      key,
      rest,
    ]),
  );

const reaching = (rules: Policy["network_policies"] | undefined) =>
  Object.fromEntries(Object.entries(rules ?? {}).filter(([, rule]) => rule.endpoints?.length));

const queued = () => {
  const last = new Map<string, Promise<unknown>>();
  return <T>(name: string, work: () => Promise<T>): Promise<T> => {
    const turn = (last.get(name) ?? Promise.resolve()).then(work, work);
    last.set(name, turn);
    const forget = () => {
      if (last.get(name) === turn) last.delete(name);
    };
    turn.then(forget, forget);
    return turn;
  };
};

export const createGate = (run: Shell, test?: TestPlaces, betweenTries = 500) => {
  const inTurn = queued();
  const ask = async (...argv: string[]) => JSON.parse(await succeed(run, ["openshell", ...argv]));

  const read = async (sandbox: string): Promise<Live> => {
    const answer = (await ask("policy", "get", sandbox, "--full", "-o", "json")) as Live;
    if (answer.policy?.version !== 1) throw new Error("OpenShell answered with an unknown policy version");
    return answer;
  };

  const isLoaded = async (sandbox: string, { active_version: version }: Live) => {
    const revision = (await ask(
      ...["policy", "get", sandbox, "--rev", String(version), "-o", "json"],
    )) as Revision;
    return revision.status === "loaded" && revision.active_version === version;
  };

  const readLoaded = async (sandbox: string): Promise<Live> => {
    const live = await read(sandbox);
    if (!(await isLoaded(sandbox, live))) throw new Error(`${sandbox} has not loaded its newest policy`);
    return live;
  };

  const readOnceLoaded = async (sandbox: string, signal?: AbortSignal): Promise<Live> => {
    for (let left = loadingTries; left > 0; left--) {
      signal?.throwIfAborted();
      const live = await read(sandbox);
      if (await isLoaded(sandbox, live)) return live;
      await pause(betweenTries);
    }
    return readLoaded(sandbox);
  };

  const write = (sandbox: string, policy: Policy) =>
    withFiles({ "policy.json": policy }, (path) =>
      succeed(run, ["openshell", "policy", "set", sandbox, "--policy", path("policy.json"), "--wait"]),
    );

  const attached = async (sandbox: string): Promise<string[]> => {
    const answer = (await ask("sandbox", "provider", "list", sandbox, "-o", "json")) as {
      providers: { name: string }[];
    };
    return answer.providers.map((provider) => provider.name).sort();
  };

  const attach = async (sandbox: string, provider: string) => {
    try {
      await succeed(run, ["openshell", "sandbox", "provider", "attach", sandbox, provider]);
    } catch (problem) {
      const known = await succeed(run, ["openshell", "provider", "list", "--names"]).catch(() => provider);
      if (provider !== mailProvider || known.split("\n").some((name) => name.trim() === provider))
        throw problem;
      throw new Error('Gmail is not connected. The README of DeClawter says how, under "Set it up"');
    }
  };

  const prove = async (candidate: Policy, boundary: Policy) => {
    const answer = await withFiles(
      { "live.json": reachOnly(candidate), "approved.json": reachOnly(boundary) },
      (path) =>
        run([
          "openshell-prover",
          "check",
          path("live.json"),
          "--boundary",
          path("approved.json"),
          "--output",
          "json",
        ]),
    );
    const { result, counterexample, reason } = JSON.parse(answer.stdout || "{}");
    if (answer.code !== 0 || result !== "within_boundary") {
      throw new Error(
        `The prover did not confirm the policy: ${result ?? "no answer"} ${JSON.stringify(counterexample ?? reason ?? answer.stderr)}`,
      );
    }
    return result as "within_boundary";
  };

  const isNetwork = (policy: Policy, wanted: Network) =>
    isDeepStrictEqual(unnamed(reaching(policy.network_policies)), wanted.network_policies) &&
    isDeepStrictEqual(unnamed(policy.network_middlewares), wanted.network_middlewares);

  const isClosed = async (sandbox: string, { policy }: Live) =>
    isNetwork(policy, closedNetwork) && (await attached(sandbox)).length === 0;

  const closeNow = async (sandbox: string) => {
    const problems: unknown[] = [];
    const attempt = (work: Promise<unknown>) => work.catch((problem) => problems.push(problem));
    const closePolicy = async () => {
      const live = await read(sandbox);
      if (isNetwork(live.policy, closedNetwork) && (await isLoaded(sandbox, live))) return;
      await write(sandbox, { ...live.policy, ...closedNetwork });
    };
    const detachAll = async () => {
      for (const provider of await attached(sandbox)) {
        await attempt(succeed(run, ["openshell", "sandbox", "provider", "detach", sandbox, provider]));
      }
    };
    await attempt(closePolicy());
    await attempt(detachAll());
    if (problems.length > 0)
      throw new AggregateError(problems, `${sandbox} did not close: ${problems.join("; ")}`);
    if (!(await isClosed(sandbox, await readLoaded(sandbox)))) throw new Error(`${sandbox} is still open`);
  };

  const openNow = async (sandbox: string, access: Access, signal?: AbortSignal): Promise<Proof> => {
    const wanted = networkFor(access, test);
    const providers = providersFor(access, test);
    const before = await readOnceLoaded(sandbox, signal);
    readsPlainly(before.policy);
    if (!(await isClosed(sandbox, before))) {
      throw new Error(`${sandbox} is already open for something else`);
    }
    const approved: Policy = { ...before.policy, ...wanted };
    signal?.throwIfAborted();
    try {
      for (const provider of providers) await attach(sandbox, provider);
      await write(sandbox, approved);
      const [full, credentials] = await Promise.all([readLoaded(sandbox), attached(sandbox)]);
      const prover = await prove(full.policy, approved);
      if (
        !isNetwork(full.policy, wanted) ||
        !isDeepStrictEqual(ownRules(full.policy), ownRules(before.policy))
      )
        throw new Error("The live policy differs from the approval");
      if (!isDeepStrictEqual(credentials, [...providers].sort())) {
        throw new Error("The sandbox holds a login that was not approved");
      }
      return { policyHash: full.hash, policyVersion: full.active_version, prover };
    } catch (problem) {
      try {
        await closeNow(sandbox);
      } catch (closing) {
        throw new AggregateError([problem, closing], `${problem}; ${closing}`);
      }
      throw problem;
    }
  };

  return {
    open: (sandbox: string, access: Access, signal?: AbortSignal) =>
      inTurn(sandbox, () => openNow(sandbox, access, signal)),
    close: (sandbox: string) => inTurn(sandbox, () => closeNow(sandbox)),
  };
};

export type Gate = ReturnType<typeof createGate>;
