import { app } from "../app.ts";
import { guardName } from "../openshell/policy.ts";
import { contract } from "../plugin/contract.ts";

export const guardAddress = "http://127.0.0.1:50551";
export const guardUnit = `${app.id}-guard.service`;

const guardEntry = `[[openshell.supervisor.middleware]]
name = "${guardName}"
grpc_endpoint = "${guardAddress}"
allow_insecure_transport = true
max_payload_bytes = 262144
timeout = "5s"
`;

export const withGuard = (settings: string | undefined) => {
  if (!settings?.trim()) return `[openshell]\nversion = 2\n\n${guardEntry}`;
  if (new RegExp(`^\\s*name\\s*=\\s*["']${guardName}["']`, "m").test(settings)) return settings;
  return `${settings.trimEnd()}\n\n${guardEntry}`;
};

const quoted = (path: string) =>
  `"${path.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`;

export const guardService = (node: string, guard: string) => `[Unit]
Description=${app.name} personal data guard
Before=openshell-gateway.service

[Service]
ExecStart=${quoted(node)} ${quoted(guard)}
Restart=always
RestartSec=2s

[Install]
WantedBy=default.target
`;

const { browser, report } = contract.operations;

export const openclawSettings = {
  plugins: { entries: { [app.id]: { enabled: true, subagent: { allowModelOverride: true } } } },
  agents: {
    entries: {
      [app.id]: { sandbox: { mode: "off" }, tools: { allow: [browser.tool.name, report.tool.name] } },
    },
  },
};
