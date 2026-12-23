import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Result, run } from "./run.ts";

const version = "8.30.1";
const builds: Record<string, { file: string; sha256: string }> = {
  "linux-x64": {
    file: `gitleaks_${version}_linux_x64.tar.gz`,
    sha256: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
  },
  "win32-x64": {
    file: `gitleaks_${version}_windows_x64.zip`,
    sha256: "d29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e",
  },
  "darwin-arm64": {
    file: `gitleaks_${version}_darwin_arm64.tar.gz`,
    sha256: "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5",
  },
};

async function install(): Promise<string> {
  const build = builds[`${process.platform}-${process.arch}`];
  if (!build) throw new Error(`gitleaks: no pinned build for ${process.platform}-${process.arch}`);
  const folder = resolve(import.meta.dirname, "..", "node_modules", ".cache", `gitleaks-${version}`);
  const program = join(folder, process.platform === "win32" ? "gitleaks.exe" : "gitleaks");
  if (existsSync(program)) return program;
  const response = await fetch(
    `https://github.com/gitleaks/gitleaks/releases/download/v${version}/${build.file}`,
  );
  if (!response.ok) throw new Error(`gitleaks: download answered ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== build.sha256) {
    throw new Error("gitleaks: the download does not match its pinned checksum");
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, build.file), archive);
  const tar = process.platform === "win32" ? "C:\\Windows\\System32\\tar.exe" : "tar";
  const unpacked = run(tar, ["-xf", build.file], { cwd: folder });
  if (!unpacked.ok) throw new Error(`gitleaks: ${unpacked.output}`);
  return program;
}

export async function scanSecrets(folder: string): Promise<Result> {
  const program = await install();
  const shared = [
    "--redact",
    "--no-banner",
    "--ignore-gitleaks-allow",
    "--gitleaks-ignore-path",
    import.meta.dirname,
  ];
  const history = run(program, ["git", folder, ...shared]);
  const files = run(program, ["dir", folder, ...shared]);
  return { ok: history.ok && files.ok, output: history.output + files.output };
}
