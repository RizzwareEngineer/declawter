import { cpSync, rmSync } from "node:fs";
import { build } from "esbuild";

rmSync("dist", { recursive: true, force: true });
await build({
  entryPoints: { index: "src/plugin/index.ts", guard: "src/guard/main.ts" },
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: ["openclaw/*"],
  banner: {
    js: 'import { createRequire as requireFrom } from "node:module"; const require = requireFrom(import.meta.url);',
  },
});
cpSync("src/guard/proto", "dist/proto", { recursive: true });
cpSync("sandbox/closed.json", "dist/closed.json");
cpSync("src/logins/login-profile.json", "dist/login-profile.json");
