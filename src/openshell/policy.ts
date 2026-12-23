import { isAddress } from "../core/common.ts";
import type { DetailName, Login, Opening } from "../core/types.ts";

type Rule = { allow: { method: string; path: string } };
export type Endpoint = {
  host: string;
  port: number;
  protocol: "rest";
  enforcement: "enforce";
  access?: "read-only" | "read-write";
  rules?: Rule[];
  request_body_credential_rewrite?: true;
  credential_binding?: { provider: string };
};
type NetworkRule = { endpoints?: Endpoint[]; binaries?: { path: string }[] };
type Only = { path: string; query: string; body: string };
type Middleware = {
  middleware: string;
  order: number;
  on_error: "fail_closed" | "fail_open";
  config: { allow: string[]; only?: Only };
  endpoints: { include: string[] };
};
export type Network = {
  network_policies: Record<string, NetworkRule>;
  network_middlewares: Record<string, Middleware>;
};
export type Policy = Network & {
  version: 1;
  filesystem_policy: { include_workdir: boolean; read_only: string[]; read_write: string[] };
  landlock?: { compatibility: string };
  process?: Record<string, unknown>;
};

export type Access = {
  openings: Opening[];
  details: DetailName[];
  login?: Login;
};
export type TestPlaces = { sites: string[]; mail?: string };

export const guardName = "declawter-guard";
export const mailProvider = "declawter-gmail";
const gmail = "gmail.googleapis.com";
const mailTool = [{ path: "/usr/local/bin/node" }];
const requestTool = [{ path: "/usr/bin/curl" }];
const browser = [{ path: "/opt/browsers/**" }];
const mailbox = "/gmail/v1/users/me";
const publicHost = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const privateName =
  /(^|\.)(internal|local|localhost|localdomain|lan|home|corp|test|invalid|example|arpa|onion)$/;
const globCharacter = /[*?[\]{}!\\]/;

const loginName = /^[a-z][a-z0-9-]{1,40}$/;

export const canonicalPath = (path: string) => {
  const segments = path.split("/");
  if (segments[0] !== "" || segments.length < 2) throw new Error("This link has no path");
  const decoded = segments.map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      throw new Error("This link has a broken path");
    }
  });
  if (decoded.some((segment) => segment === "." || segment === ".." || segment.includes("/"))) {
    throw new Error("This link has a path that can't be allowed exactly");
  }
  return decoded.join("/");
};

const exact = (value: string) => {
  if (globCharacter.test(value) || value.includes("\0")) {
    throw new Error("This link can't be allowed exactly");
  }
  return value;
};

const address = (site: string, testSites: string[]) => {
  if (testSites.includes(site)) {
    const [host = "", port] = site.split(":");
    return { host, port: Number(port ?? 443) };
  }
  if (!publicHost.test(site) || privateName.test(site)) throw new Error(`${site} is not a public site name`);
  if (site.endsWith(".googleapis.com")) throw new Error(`${site} is not a site to visit`);
  return { host: site, port: 443 };
};

const mail = (rules: Rule[], testMail: string | undefined): NetworkRule => {
  if (testMail) {
    const { host, port } = address(testMail, [testMail]);
    return { binaries: mailTool, endpoints: [endpoint(host, port, { rules })] };
  }
  return {
    binaries: mailTool,
    endpoints: [{ ...endpoint(gmail, 443, { rules }), credential_binding: { provider: mailProvider } }],
  };
};

const endpoint = (host: string, port: number, reach: Pick<Endpoint, "access" | "rules">): Endpoint => ({
  host,
  port,
  protocol: "rest",
  enforcement: "enforce",
  ...reach,
});

const allow = (method: string, path: string): Rule => ({ allow: { method, path } });

const trashRule = (id: string) => {
  if (!/^[0-9a-f]{8,32}$/.test(id)) throw new Error("A message id has an unexpected form");
  return allow("POST", `${mailbox}/messages/${id}/trash`);
};

const sendRule = (to: string[]) => {
  if (to.length === 0) throw new Error("There is no address to send a mail to");
  if (!to.every(isAddress)) throw new Error("An address to send a mail to has an unexpected form");
  if (new Set(to.map((address) => address.toLowerCase())).size !== to.length)
    throw new Error("An address to send a mail to is named twice");
  return allow("POST", `${mailbox}/messages/send`);
};

const networkRule = (opening: Opening, access: Access, test: TestPlaces | undefined): NetworkRule => {
  const testSites = test?.sites ?? [];
  switch (opening.type) {
    case "gmail-read":
      return mail(
        [
          allow("GET", `${mailbox}/profile`),
          allow("GET", `${mailbox}/messages`),
          allow("GET", `${mailbox}/messages/*`),
        ],
        test?.mail,
      );
    case "gmail-trash":
      if (opening.messages.length === 0) throw new Error("There is no message to trash");
      return mail(opening.messages.map(trashRule), test?.mail);
    case "gmail-send":
      return mail([sendRule(opening.to.map((recipient) => recipient.address))], test?.mail);
    case "read-site": {
      const { host, port } = address(opening.site, testSites);
      return { binaries: browser, endpoints: [endpoint(host, port, { access: "read-only" })] };
    }
    case "use-site": {
      const { host, port } = address(opening.site, testSites);
      const site = endpoint(host, port, { access: "read-write" });
      if (access.login?.site === opening.site) {
        site.request_body_credential_rewrite = true;
        site.credential_binding = { provider: access.login.name };
      }
      return { binaries: browser, endpoints: [site] };
    }
    case "read-file": {
      const { host, port } = address(opening.site, testSites);
      return {
        binaries: requestTool,
        endpoints: [endpoint(host, port, { rules: [allow("GET", exact(canonicalPath(opening.path)))] })],
      };
    }
    case "one-request": {
      const { host, port } = address(opening.site, testSites);
      return {
        binaries: requestTool,
        endpoints: [endpoint(host, port, { rules: [allow("POST", exact(canonicalPath(opening.path)))] })],
      };
    }
  }
};

export const providersFor = (access: Access, test?: TestPlaces) => [
  ...(!test?.mail && access.openings.some((opening) => opening.type.startsWith("gmail-"))
    ? [mailProvider]
    : []),
  ...(access.login ? [access.login.name] : []),
];

const refuseUnclear = ({ openings, login }: Access) => {
  if (openings.length === 0) throw new Error("An approval opens at least one thing");
  const used = openings.flatMap((opening) => (opening.type === "use-site" ? [opening.site] : []));
  const visited = openings.flatMap((opening) => ("site" in opening ? [opening.site] : []));
  if (new Set(visited).size !== visited.length) throw new Error("An approval opens each site once");
  if (!login) return;
  if (!loginName.test(login.name) || login.name === mailProvider) {
    throw new Error(`${login.name} is not a login for a site`);
  }
  if (!used.includes(login.site)) throw new Error("A login needs its own site to be open");
};

export const networkFor = (access: Access, test?: TestPlaces): Network => {
  refuseUnclear(access);
  const rules = access.openings.map((opening) => networkRule(opening, access, test));
  const network_policies = Object.fromEntries(
    rules.map((rule, index) => [
      `approved_${index + 1}_${access.openings[index]?.type.replace("-", "_")}`,
      rule,
    ]),
  );
  const allowed = [...access.details].sort();
  const guards = access.openings.flatMap((opening, index): Middleware[] => {
    if (!("site" in opening) && opening.type !== "gmail-send") return [];
    const include = (rules[index]?.endpoints ?? []).map((site) => site.host);
    const only =
      opening.type === "one-request"
        ? { only: { path: canonicalPath(opening.path), query: opening.query, body: opening.body } }
        : {};
    const config = { allow: allowed, ...only };
    return [
      { middleware: guardName, order: index + 1, on_error: "fail_closed", config, endpoints: { include } },
    ];
  });
  return {
    network_policies,
    network_middlewares: Object.fromEntries(
      guards.map((guard, index) => [`personal-details-${index + 1}`, guard]),
    ),
  };
};

export const closedNetwork: Network = { network_policies: {}, network_middlewares: {} };

const reach = ({
  credential_binding: _binding,
  request_body_credential_rewrite: _rewrite,
  ...site
}: Endpoint) => site;

export const reachOnly = (policy: Policy) => ({
  version: policy.version,
  filesystem_policy: policy.filesystem_policy,
  ...(policy.landlock ? { landlock: policy.landlock } : {}),
  ...(policy.process ? { process: policy.process } : {}),
  network_policies: Object.fromEntries(
    Object.entries(policy.network_policies ?? {}).flatMap(([name, { endpoints, ...rule }]) =>
      endpoints?.length ? [[name, { ...rule, endpoints: endpoints.map(reach) }]] : [],
    ),
  ),
});
