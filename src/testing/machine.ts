import type { Access } from "../openshell/policy.ts";
import type { Answer, Shell } from "../openshell/shell.ts";

type Exec = { sandbox: string; argv: string[]; env: string[]; input: string };
type Behaviour = {
  sandboxes?: string[];
  exec?: (call: Exec) => string | Answer | Promise<string | Answer>;
  blocked?: string[];
  log?: () => string | Promise<string>;
  fails?: (command: string, argv: string[]) => boolean;
  opens?: (sandbox: string, access: Access, signal?: AbortSignal) => void;
  closes?: (sandbox: string) => void;
};

export const logLine = (host: string, action: string, class_uid = 4001) => {
  const time = Date.parse("2026-12-23T11:26:06.000Z");
  const event = { class_uid, action, time, dst_endpoint: { domain: host, port: 443 } };
  return `${new Date(time).toISOString()} OCSF-JSON ${JSON.stringify(event)}`;
};

export const testMachine = (behaviour: Behaviour = {}) => {
  const sandboxes = new Set(behaviour.sandboxes);
  const made: string[] = [];
  const opened: { sandbox: string; access: Access }[] = [];
  const closed: string[] = [];
  const execs: Exec[] = [];
  const events: string[] = [];
  const run: Shell = async (argv, options) => {
    await new Promise(setImmediate);
    const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
    const command = argv.slice(0, argv[0] === "docker" ? 2 : 3).join(" ");
    if (command !== "openshell sandbox exec") events.push(command);
    if (behaviour.fails?.(command, argv)) return { code: 1, stdout: "", stderr: "no answer" };
    switch (command) {
      case "openshell sandbox create": {
        const name = argv[argv.indexOf("--name") + 1] ?? "";
        sandboxes.add(name);
        made.push(name);
        return ok();
      }
      case "openshell sandbox list":
        return ok([...sandboxes].join("\n"));
      case "openshell sandbox delete":
        sandboxes.delete(argv[3] ?? "");
        return ok();
      case "openshell sandbox exec": {
        const split = argv.indexOf("--");
        const call = {
          sandbox: argv[4] ?? "",
          argv: argv.slice(split + 1),
          env: argv.slice(0, split).filter((_word, index, words) => words[index - 1] === "--env"),
          input: options?.input ?? "",
        };
        execs.push(call);
        const held = call.argv[0] === "printenv" ? `openshell:resolve:env:v1_${call.argv[1]}` : "";
        const answer = (await behaviour.exec?.(call)) ?? held;
        return typeof answer === "string" ? ok(answer) : answer;
      }
      case "docker ps":
        return ok("container\n");
      case "docker logs":
        return ok(
          (await behaviour.log?.()) ??
            [
              logLine("ready.example", "Allowed"),
              ...(behaviour.blocked ?? []).map((host) => logLine(host, "Denied")),
            ].join("\n"),
        );
    }
    throw new Error(`The test machine does not know ${argv.join(" ")}`);
  };
  const gate = {
    open: async (sandbox: string, access: Access, signal?: AbortSignal) => {
      behaviour.opens?.(sandbox, access, signal);
      opened.push({ sandbox, access });
      return { policyHash: "hash", policyVersion: 2, prover: "within_boundary" as const };
    },
    close: async (sandbox: string) => {
      events.push("gate close");
      behaviour.closes?.(sandbox);
      closed.push(sandbox);
    },
  };
  return { run, gate, sandboxes, made, opened, closed, execs, events };
};
