import { readFileSync } from "node:fs";
import {
  Server,
  ServerCredentials,
  type ServerDuplexStream,
  type ServerUnaryCall,
  type sendUnaryData,
  status,
} from "@grpc/grpc-js";
import type { DetailName } from "../core/types.ts";
import { canonicalPath, guardName } from "../openshell/policy.ts";
import { isEncoded, largestBody, readBody } from "./body.ts";
import { contract } from "./contract.ts";
import { isDetailName, watchDetails } from "./details.ts";
import { type Header, judge, type Known, type OutgoingRequest } from "./rules.ts";

type Value = {
  stringValue?: string;
  listValue?: { values?: { stringValue?: string }[] };
  structValue?: { fields?: Record<string, Value> };
};
type Config = { fields?: Record<string, Value> };
type Only = { path: string; query: string; body: string };
type Preflight = {
  config?: Config;
  request?: {
    target?: { scheme?: string; method?: string; host?: string; path?: string; query?: string };
    headers?: Header[];
  };
  declared_body_bytes?: number;
  permitted_body_modes?: string[];
  limits?: { max_whole_body_bytes?: number };
};
type Event = {
  event?: string;
  preflight?: Preflight;
  whole_body?: { data?: Uint8Array; trailers?: Header[] };
};
type Verdict = "pass" | "cannot_inspect" | "another_request" | DetailName[];

const largestMessage = 4_718_592;
const wholeBody = "HTTP_BODY_MODE_WHOLE_BODY";
const usualMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  version: string;
};

const manifest = {
  name: guardName,
  service_version: version,
  bindings: [
    {
      operation: "SUPERVISOR_MIDDLEWARE_OPERATION_HTTP_REQUEST",
      phase: "SUPERVISOR_MIDDLEWARE_PHASE_PRE_CREDENTIALS",
      max_payload_bytes: largestBody,
    },
  ],
  extension: {
    protocol_version: { major: 1, minor: 0 },
    implementation_name: "declawter/guard",
    implementation_version: version,
    supported_capabilities: [
      "openshell.supervisor-middleware.contract",
      "openshell.supervisor-middleware.http-hooks",
    ],
    required_capabilities: ["openshell.supervisor-middleware.http-hooks"],
  },
};

const readOnly = (value: Value | undefined): Only | undefined => {
  if (!value) return undefined;
  const { path, query, body, ...others } = value.structValue?.fields ?? {};
  const parts = [path?.stringValue, query?.stringValue, body?.stringValue];
  if (Object.keys(others).length > 0 || !parts.every((part) => typeof part === "string")) {
    throw new Error("only needs a path, a query and a body, and nothing else");
  }
  const [onlyPath = "", onlyQuery = "", onlyBody = ""] = parts;
  return { path: onlyPath, query: onlyQuery, body: onlyBody };
};

const readConfig = (config: Config | undefined): { allow: DetailName[]; only: Only | undefined } => {
  const { allow, only, ...others } = config?.fields ?? {};
  if (Object.keys(others).length > 0) throw new Error("The config holds a key other than allow and only");
  if (!allow?.listValue) throw new Error("The config needs a list of detail names in allow");
  const names = (allow.listValue.values ?? []).map(({ stringValue }) => stringValue);
  if (!names.every(isDetailName)) throw new Error("allow holds an unknown detail name");
  return { allow: names, only: readOnly(only) };
};

const canonical = (path: string) => {
  try {
    return canonicalPath(path);
  } catch {
    return undefined;
  }
};

const isApproved = (only: Only, { method, path, query }: OutgoingRequest) =>
  method === "POST" && canonical(path) === only.path && query === only.query;

const refusals = {
  cannot_inspect: "The guard can't read this request",
  another_request: "The request differs from the one that was approved",
};

const deny = (verdict: keyof typeof refusals | DetailName[]) => ({
  deny: {
    diagnostics:
      typeof verdict === "string"
        ? { reason_code: verdict, reason: refusals[verdict] }
        : {
            reason_code: "personal_data",
            reason: "The request holds a personal detail that was not approved",
            findings: verdict.map((label) => ({
              type: "declawter.personal_data",
              label,
              count: 1,
              confidence: "high",
              severity: "high",
            })),
          },
  },
});

const bare = (host: string): OutgoingRequest => ({ method: "", host, path: "", query: "", headers: [] });

const log = (request: OutgoingRequest | undefined, known: Known | undefined, verdict: Verdict) => {
  const { method = "", host = "" } = request ?? {};
  console.log(
    JSON.stringify({
      method: usualMethods.includes(method) ? method : "other",
      host: known && judge(known, [], bare(host)) !== "pass" ? "withheld" : host,
      verdict: Array.isArray(verdict) ? "personal_data" : verdict,
      details: Array.isArray(verdict) ? verdict : [],
    }),
  );
};

const opensWebSocket = (scheme: string, headers: Header[]) =>
  /^wss?$/i.test(scheme) || headers.some(({ name }) => /^sec-websocket-key$/i.test(name));

const evaluate = (stream: ServerDuplexStream<Event, object>, details: () => Known | undefined) => {
  let request: OutgoingRequest | undefined;
  let known: Known | undefined;
  let allow: DetailName[] = [];
  let only: Only | undefined;
  let next: "preflight" | "body" | "nothing" = "preflight";

  const finish = (verdict: Verdict, pass: object = {}) => {
    next = "nothing";
    log(request, known, verdict);
    stream.write(verdict === "pass" ? pass : deny(verdict));
    stream.end();
  };

  const readHead = (preflight: Preflight) => {
    const { scheme = "", method = "", host = "", path = "", query = "" } = preflight.request?.target ?? {};
    const headers = preflight.request?.headers ?? [];
    request = { method, host, path, query, headers };
    ({ allow, only } = readConfig(preflight.config));
    known = details();
    const hasBody = preflight.declared_body_bytes !== 0;
    if (only) {
      if (!isApproved(only, request) || (!hasBody && only.body !== "")) return finish("another_request");
      request = { ...request, path: "", query: "" };
    }
    if (opensWebSocket(scheme, headers) || (!known && !only)) return finish("cannot_inspect");
    const verdict = known ? judge(known, allow, request) : "pass";
    if (verdict !== "pass") return finish(verdict);
    if (!hasBody) return finish("pass", { preflight_result: { continue_without_body: {} } });
    const readable =
      !isEncoded(headers) &&
      (preflight.declared_body_bytes ?? 0) <= largestBody &&
      preflight.permitted_body_modes?.includes(wholeBody);
    if (!readable) return finish("cannot_inspect");
    next = "body";
    const offered = preflight.limits?.max_whole_body_bytes || largestBody;
    const max_body_bytes = Math.min(offered, largestBody);
    stream.write({ preflight_result: { inspect: { whole_body: { max_body_bytes } } } });
  };

  const readWholeBody = ({ data = new Uint8Array(), trailers = [] }: NonNullable<Event["whole_body"]>) => {
    const body = request && readBody(request.headers, data);
    if (!request || (!known && !only) || body === undefined) return finish("cannot_inspect");
    if (only && body !== only.body) return finish("another_request");
    const headers = [...request.headers, ...trailers];
    const verdict = known ? judge(known, allow, { ...request, headers, body: only ? "" : body }) : "pass";
    finish(verdict, { whole_body_result: { unchanged: {} } });
  };

  const read = ({ event, preflight, whole_body }: Event) => {
    if (event === "session_end") {
      next = "nothing";
      stream.end();
    } else if (next === "preflight" && preflight) readHead(preflight);
    else if (next === "body" && whole_body) readWholeBody(whole_body);
    else if (next !== "body" || event !== "begin") finish("cannot_inspect");
  };

  stream.on("data", (event: Event) => {
    if (next === "nothing") return;
    try {
      read(event);
    } catch {
      finish("cannot_inspect");
    }
  });
  stream.on("end", () => {
    if (next !== "nothing") finish("cannot_inspect");
  });
  stream.on("cancelled", () => {
    next = "nothing";
  });
  stream.on("error", () => {
    next = "nothing";
  });
};

export const startGuard = async ({
  port,
  host,
  detailsFile,
}: {
  port: number;
  host: string;
  detailsFile: string;
}) => {
  const details = watchDetails(detailsFile);
  const server = new Server({
    "grpc.max_receive_message_length": largestMessage,
    "grpc.max_send_message_length": largestMessage,
  });
  server.addService(contract.SupervisorMiddleware.service, {
    Describe: (_: unknown, answer: sendUnaryData<object>) => answer(null, manifest),
    ValidateConfig: (
      { request }: ServerUnaryCall<{ config?: Config }, object>,
      answer: sendUnaryData<object>,
    ) => {
      try {
        readConfig(request.config);
        answer(null, { valid: true });
      } catch (error) {
        answer(null, { valid: false, reason: (error as Error).message });
      }
    },
    EvaluateHttpRequest: (_: unknown, answer: sendUnaryData<object>) =>
      answer({ code: status.UNIMPLEMENTED, details: "Use HttpHooks" }),
    EvaluateWebSocketSession: (stream: ServerDuplexStream<object, object>) => stream.end(),
  });
  server.addService(contract.HttpHooks.service, {
    EvaluateHttpRequestHook: (stream: ServerDuplexStream<Event, object>) => evaluate(stream, details),
  });
  const bound = await new Promise<number>((settle, fail) =>
    server.bindAsync(`${host}:${port}`, ServerCredentials.createInsecure(), (error, used) =>
      error ? fail(error) : settle(used),
    ),
  );
  return { port: bound, close: () => server.forceShutdown() };
};
