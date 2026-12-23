import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { git, type Result, run } from "./run.ts";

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

const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const cache = resolve(import.meta.dirname, "..", "node_modules", ".cache", `gitleaks-${version}`);

export async function install(
  folder: string = cache,
  download: (link: string) => Promise<Response> = fetch,
): Promise<string> {
  const build = builds[`${process.platform}-${process.arch}`];
  if (!build) throw new Error(`gitleaks: no pinned build for ${process.platform}-${process.arch}`);
  const program = join(folder, process.platform === "win32" ? "gitleaks.exe" : "gitleaks");
  if (existsSync(program)) return program;
  const response = await download(
    `https://github.com/gitleaks/gitleaks/releases/download/v${version}/${build.file}`,
  );
  if (!response.ok) throw new Error(`gitleaks: download answered ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== build.sha256) {
    throw new Error("gitleaks: the download does not match its pinned checksum");
  }
  mkdirSync(dirname(folder), { recursive: true });
  const fresh = mkdtempSync(`${folder}-`);
  try {
    writeFileSync(join(fresh, build.file), archive);
    const tar = process.platform === "win32" ? "C:\\Windows\\System32\\tar.exe" : "tar";
    const unpacked = run(tar, ["-xf", build.file], { cwd: fresh });
    if (!unpacked.ok) throw new Error(`gitleaks: ${unpacked.output}`);
    if (!existsSync(program)) renameSync(fresh, folder);
  } catch (error) {
    if (!existsSync(program)) throw error;
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
  return program;
}

function scan(program: string, args: string[], finished: RegExp): Result {
  const { ok, output } = run(program, args, {
    env: { ...process.env, GIT_ATTR_SOURCE: emptyTree },
  });
  const complete = finished.test(output) && /no leaks found/.test(output) && !/\b(ERR|FTL)\b/.test(output);
  return { ok: ok && complete, output };
}

export async function scanSecrets(folder: string): Promise<Result> {
  if (git(folder, "rev-parse", "--is-shallow-repository").trim() !== "false") {
    return { ok: false, output: "The clone is shallow, so older commits can't be scanned." };
  }
  const program = await install();
  const outside = mkdtempSync(join(tmpdir(), "declawter-scan-"));
  try {
    const config = join(outside, "config.toml");
    const bare = join(outside, "history.git");
    writeFileSync(config, "[extend]\nuseDefault = true\n");
    git(folder, "clone", "--quiet", "--mirror", ".", bare);
    const shared = [
      "--config",
      config,
      "--redact",
      "--no-banner",
      "--no-color",
      "--ignore-gitleaks-allow",
      "--gitleaks-ignore-path",
      outside,
    ];
    const log = "--all --full-history -m --text";
    const history = scan(program, ["git", bare, "--log-opts", log, ...shared], /\b[1-9]\d* commits scanned/);
    const files = scan(program, ["dir", folder, ...shared], /\bscanned ~\d+ bytes/);
    return { ok: history.ok && files.ok, output: history.output + files.output };
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
}
