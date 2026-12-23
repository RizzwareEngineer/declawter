import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLog } from "./logs.ts";

const log = `Warning: log buffer contains only the last 263 lines; --since results may be incomplete.
[1798024407.580] [sandbox] [OCSF ] [ocsf] NET:OPEN [INFO] ALLOWED /usr/bin/curl(114) -> www.example.com:443 [policy:b_one engine:opa]
[1798024407.624] [sandbox] [OCSF ] [ocsf] HTTP:POST [INFO] ALLOWED POST https://www.example.com/u/x?token=abc [policy:b_one engine:l7] [http_event_kind:decision request_sequence:1]
[1798024407.631] [sandbox] [OCSF ] [ocsf] HTTP:POST [INFO] ALLOWED POST https://www.example.com/u/x [policy:b_one engine:middleware] [failed:false http_event_kind:middleware_invocation]
[1798024407.805] [sandbox] [OCSF ] [ocsf] HTTP:POST [MED] DENIED POST https://www.example.com/u/y [policy:- engine:l7] [http_event_kind:decision request_sequence:1 reason:L7_REQUEST deny POST www.example.com:443/u/y reason=POST /u/y not permitted by policy]
[1798024407.899] [sandbox] [OCSF ] [ocsf] NET:REFUSE [MED] DENIED www.example.org [reason:policy_dns_ineligible]
[1798024407.902] [sandbox] [OCSF ] [ocsf] NET:OPEN [MED] DENIED /usr/bin/curl(125) -> www.example.org:443 [policy:- engine:opa] [reason:transparent_tcp_policy_denied]
[1798024408.100] [sandbox] [OCSF ] [ocsf] HTTP:POST [MED] DENIED POST http://host.openshell.internal:8899/x [policy:login_site engine:middleware] [reason:middleware_denied:personal-data:personal_data]
[1798024408.200] [sandbox] [OCSF ] [ocsf] HTTP:GET [HIGH] DENIED GET  [policy:approved_site engine:credential-binding] [reason:credential_endpoint_mismatch]
[1798024408.300] [sandbox] [OCSF ] [ocsf] SSH:OPEN [INFO] ALLOWED
[1798024408.400] [sandbox] [OCSF ] [ocsf] PROC:LAUNCH [INFO] /usr/bin/bash(97)`;

test("the sandbox log becomes a list of what was allowed and what was blocked, and why", () => {
  assert.deepEqual(
    parseLog(log).map(({ verdict, method, target, reason }) => [verdict, method, target, reason]),
    [
      ["allowed", "CONNECT", "www.example.com", ""],
      ["allowed", "POST", "www.example.com/u/x", ""],
      ["blocked", "POST", "www.example.com/u/y", "The site is approved, but not this request"],
      ["blocked", "CONNECT", "www.example.org", "The site is not approved"],
      [
        "blocked",
        "POST",
        "host.openshell.internal:8899/x",
        "It held a personal detail that you did not approve",
      ],
      ["blocked", "GET", "", "It used a login outside its own site"],
    ],
  );
  assert.equal(parseLog(log)[0]?.at, 1798024407580);
});
