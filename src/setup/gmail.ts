import { fileURLToPath } from "node:url";
import { mailProvider } from "../openshell/policy.ts";
import { type Shell, succeed } from "../openshell/shell.ts";
import type { Client } from "./google.ts";

const profile = fileURLToPath(new URL("gmail-profile.json", import.meta.url));
const credential = "DECLAWTER_GMAIL_TOKEN";

const names = async (run: Shell, ...argv: string[]) =>
  (await succeed(run, ["openshell", ...argv]))
    .split("\n")
    .slice(1)
    .map((line) => line.split(/\s+/)[0]);

export const connectGmail = async (run: Shell, client: Client, refreshToken: string) => {
  if (!(await names(run, "profile", "list")).includes(mailProvider)) {
    await succeed(run, ["openshell", "profile", "import", "-f", profile]);
  }
  if (!(await names(run, "provider", "list")).includes(mailProvider)) {
    await succeed(run, [
      ...["openshell", "provider", "create", "--name", mailProvider, "--type", mailProvider],
      "--runtime-credentials",
    ]);
  }
  await succeed(
    run,
    [
      ...["openshell", "provider", "refresh", "configure", mailProvider, "--credential-key", credential],
      ...["--strategy", "oauth2-refresh-token", "--material", `client_id=${client.id}`],
      ...["--secret-material-env", "client_secret=DECLAWTER_CLIENT_SECRET"],
      ...["--secret-material-env", "refresh_token=DECLAWTER_REFRESH_TOKEN"],
    ],
    { env: { DECLAWTER_CLIENT_SECRET: client.secret, DECLAWTER_REFRESH_TOKEN: refreshToken } },
  );
  await succeed(run, [
    ...["openshell", "provider", "refresh", "rotate", mailProvider, "--credential-key", credential],
  ]);
};
