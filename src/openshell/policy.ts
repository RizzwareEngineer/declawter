import type { DetailName, Opening } from "../core/types.ts";

type Rule = { allow: { method: string; path: string; query?: Record<string, string> } };
type Endpoint = {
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
type Middleware = {
  middleware: string;
  on_error: "fail_closed" | "fail_open";
  config: { allow: string[] };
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
  login?: string;
  testSites?: string[];
};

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

const exact = (value: string, what: string) => {
  if (globCharacter.test(value) || value.includes("\0")) throw new Error(`${what} can't be allowed exactly`);
  return value;
};

const address = (site: string, testSites: string[]) => {
  if (testSites.includes(site)) {
    const [host = "", port] = site.split(":");
    return { host, port: Number(port ?? 443) };
  }
  if (!publicHost.test(site) || privateName.test(site)) throw new Error(`${site} is not a public site name`);
  if (site === gmail || site.endsWith(".googleapis.com")) throw new Error(`${site} is not a site to visit`);
  return { host: site, port: 443 };
};

const mail = (rules: Rule[]): NetworkRule => ({
  binaries: mailTool,
  endpoints: [{ ...endpoint(gmail, 443, { rules }), credential_binding: { provider: mailProvider } }],
});

const endpoint = (host: string, port: number, reach: Pick<Endpoint, "access" | "rules">): Endpoint => ({
  host,
  port,
  protocol: "rest",
  enforcement: "enforce",
  ...reach,
});

const allow = (method: string, path: string, query?: Record<string, string>): Rule => ({
  allow: { method, path, ...(query && Object.keys(query).length > 0 ? { query } : {}) },
});

const trashRule = (id: string) => {
  if (!/^[0-9a-f]{8,32}$/.test(id)) throw new Error("A message id has an unexpected form");
  return allow("POST", `${mailbox}/messages/${id}/trash`);
};

const networkRule = (opening: Opening, access: Access): NetworkRule => {
  const testSites = access.testSites ?? [];
  switch (opening.type) {
    case "gmail-read":
      return mail([
        allow("GET", `${mailbox}/profile`),
        allow("GET", `${mailbox}/messages`),
        allow("GET", `${mailbox}/messages/*`),
      ]);
    case "gmail-trash":
      if (opening.messages.length === 0) throw new Error("There is no message to trash");
      return mail(opening.messages.map(trashRule));
    case "read-site": {
      const { host, port } = address(opening.site, testSites);
      return { binaries: browser, endpoints: [endpoint(host, port, { access: "read-only" })] };
    }
    case "use-site": {
      const { host, port } = address(opening.site, testSites);
      const site = endpoint(host, port, { access: "read-write" });
      if (access.login) {
        site.request_body_credential_rewrite = true;
        site.credential_binding = { provider: access.login };
      }
      return { binaries: browser, endpoints: [site] };
    }
    case "one-request": {
      const { host, port } = address(opening.site, testSites);
      const query = Object.fromEntries(
        Object.entries(opening.query).map(([name, value]) => [name, exact(value, "This link")]),
      );
      return {
        binaries: requestTool,
        endpoints: [
          endpoint(host, port, { rules: [allow("POST", exact(opening.path, "This link"), query)] }),
        ],
      };
    }
  }
};

export const providersFor = (access: Access) => [
  ...(access.openings.some((opening) => opening.type.startsWith("gmail-")) ? [mailProvider] : []),
  ...(access.login ? [access.login] : []),
];

export const networkFor = (access: Access): Network => {
  if (access.openings.length === 0) throw new Error("An approval opens at least one thing");
  const rules = access.openings.map((opening) => networkRule(opening, access));
  const sites = rules
    .flatMap((rule) => (rule.endpoints ?? []).map((site) => site.host))
    .filter((host) => host !== gmail);
  const network_policies = Object.fromEntries(
    rules.map((rule, index) => [
      `approved_${index + 1}_${access.openings[index]?.type.replace("-", "_")}`,
      rule,
    ]),
  );
  if (sites.length === 0) return { network_policies, network_middlewares: {} };
  return {
    network_policies,
    network_middlewares: {
      "personal-details": {
        middleware: guardName,
        on_error: "fail_closed",
        config: { allow: [...access.details].sort() },
        endpoints: { include: [...new Set(sites)].sort() },
      },
    },
  };
};

export const closedNetwork: Network = { network_policies: {}, network_middlewares: {} };

const reach = ({
  credential_binding: _binding,
  request_body_credential_rewrite: _rewrite,
  rules,
  ...site
}: Endpoint) => ({
  ...site,
  ...(rules ? { rules: rules.map(({ allow: { query: _query, ...request } }) => ({ allow: request })) } : {}),
});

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
