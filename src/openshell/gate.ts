import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type Access,
  closedNetwork,
  type Network,
  networkFor,
  type Policy,
  providersFor,
  reachOnly,
} from "./policy.ts";
import { type Shell, succeed } from "./shell.ts";

export type Proof = { policyHash: string; policyVersion: number; prover: "within_boundary" };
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

const readsPlainly = (policy: Policy) => {
  const { include_workdir: workdir } = policy.filesystem_policy;
  if (workdir !== false) throw new Error("The sandbox was not made by DeClawter: its folder rules are open");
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

export const createGate = (run: Shell) => {
  const read = async (sandbox: string): Promise<Live> => {
    const answer = JSON.parse(
      await succeed(run, ["openshell", "policy", "get", sandbox, "--full", "-o", "json"]),
    ) as Live;
    if (answer.policy?.version !== 1) throw new Error("OpenShell answered with an unknown policy version");
    return answer;
  };

  const write = (sandbox: string, policy: Policy) =>
    withFiles({ "policy.json": policy }, (path) =>
      succeed(run, ["openshell", "policy", "set", sandbox, "--policy", path("policy.json"), "--wait"]),
    );

  const attached = async (sandbox: string): Promise<string[]> => {
    const answer = JSON.parse(
      await succeed(run, ["openshell", "sandbox", "provider", "list", sandbox, "-o", "json"]),
    ) as { providers: { name: string }[] };
    return answer.providers.map((provider) => provider.name).sort();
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

  const close = async (sandbox: string) => {
    const { policy } = await read(sandbox);
    if (!isNetwork(policy, closedNetwork)) await write(sandbox, { ...policy, ...closedNetwork });
    for (const provider of await attached(sandbox)) {
      await succeed(run, ["openshell", "sandbox", "provider", "detach", sandbox, provider]);
    }
    const after = await read(sandbox);
    if (!isNetwork(after.policy, closedNetwork) || (await attached(sandbox)).length > 0) {
      throw new Error(`${sandbox} is still open`);
    }
  };

  const open = async (sandbox: string, access: Access): Promise<Proof> => {
    const wanted = networkFor(access);
    const providers = providersFor(access);
    const before = await read(sandbox);
    readsPlainly(before.policy);
    if (!isNetwork(before.policy, closedNetwork) || (await attached(sandbox)).length > 0) {
      throw new Error(`${sandbox} is already open for something else`);
    }
    const approved: Policy = { ...before.policy, ...wanted };
    try {
      for (const provider of providers) {
        await succeed(run, ["openshell", "sandbox", "provider", "attach", sandbox, provider]);
      }
      await write(sandbox, approved);
      const [full, credentials] = await Promise.all([read(sandbox), attached(sandbox)]);
      const prover = await prove(full.policy, approved);
      if (!isNetwork(full.policy, wanted)) throw new Error("The live policy differs from the approval");
      if (!isDeepStrictEqual(credentials, [...providers].sort())) {
        throw new Error("The sandbox holds a login that was not approved");
      }
      return { policyHash: full.hash, policyVersion: full.active_version, prover };
    } catch (error) {
      await close(sandbox);
      throw error;
    }
  };

  return { open, close };
};

export type Gate = ReturnType<typeof createGate>;
