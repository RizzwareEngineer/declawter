import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { mailProvider } from "../openshell/policy.ts";
import type { Shell } from "../openshell/shell.ts";
import { connectGmail } from "./gmail.ts";

const client = { id: "the-client", secret: "the-client-secret" };

const machine = (known: string[] = [], fails = "") => {
  const calls: { argv: string[]; env?: Record<string, string> }[] = [];
  const run: Shell = async (argv, { env } = {}) => {
    calls.push({ argv, ...(env ? { env } : {}) });
    const command = argv.slice(1, 4).join(" ");
    if (fails && command.startsWith(fails)) return { code: 1, stdout: "", stderr: "refused" };
    const listed = argv[2] === "list" && known.includes(argv[1] ?? "") ? `${mailProvider}  other\n` : "";
    return { code: 0, stdout: `NAME  TYPE\n${listed}`, stderr: "" };
  };
  return { calls, run, said: () => calls.map(({ argv }) => argv.slice(1, 4).join(" ")) };
};

test("a new computer gets the profile, the provider and a token that renews itself", async () => {
  const { calls, run, said } = machine();
  await connectGmail(run, client, "the-refresh-token");
  assert.deepEqual(said(), [
    "profile list",
    "profile import -f",
    "provider list",
    "provider create --name",
    "provider refresh configure",
    "provider refresh rotate",
  ]);
  assert.deepEqual(calls.at(-2)?.argv, [
    ...["openshell", "provider", "refresh", "configure", mailProvider],
    ...["--credential-key", "DECLAWTER_GMAIL_TOKEN", "--strategy", "oauth2-refresh-token"],
    ...["--material", "client_id=the-client"],
    ...["--secret-material-env", "client_secret=DECLAWTER_CLIENT_SECRET"],
    ...["--secret-material-env", "refresh_token=DECLAWTER_REFRESH_TOKEN"],
  ]);
  assert.doesNotMatch(JSON.stringify(calls.map(({ argv }) => argv)), /the-client-secret|the-refresh-token/);
  assert.deepEqual(
    calls.flatMap(({ env }) => (env ? [Object.values(env).sort()] : [])),
    [["the-client-secret", "the-refresh-token"]],
  );
});

test("a second sign-in only replaces the token", async () => {
  const { run, said } = machine(["profile", "provider"]);
  await connectGmail(run, client, "the-refresh-token");
  assert.deepEqual(said(), [
    "profile list",
    "provider list",
    "provider refresh configure",
    "provider refresh rotate",
  ]);
});

test("a token that Google refuses fails the setup", async () => {
  await assert.rejects(connectGmail(machine([], "provider refresh rotate").run, client, "old"), /refused/);
});

test("the profile opens no site by itself and hides both secrets", () => {
  const profile = JSON.parse(readFileSync(new URL("gmail-profile.json", import.meta.url), "utf8"));
  assert.equal(profile.id, mailProvider);
  assert.equal("endpoints" in profile, false);
  const [{ env_vars: names, refresh }] = profile.credentials;
  assert.deepEqual(names, ["DECLAWTER_GMAIL_TOKEN"]);
  assert.deepEqual(refresh.scopes, ["https://www.googleapis.com/auth/gmail.modify"]);
  const secret = refresh.material.filter((item: { secret: boolean }) => item.secret);
  assert.deepEqual(
    secret.map(({ name }: { name: string }) => name),
    ["client_secret", "refresh_token"],
  );
});
