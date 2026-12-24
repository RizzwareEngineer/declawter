import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Static, type TSchema, Type } from "typebox";
import { Parse } from "typebox/value";
import { canOpen } from "../core/sites.ts";
import type { Login } from "../core/types.ts";
import type { TestPlaces } from "../openshell/policy.ts";
import { inTries, type Shell } from "../openshell/shell.ts";

const Item = Type.Object({
  id: Type.String({ pattern: "^[A-Za-z0-9]+$" }),
  urls: Type.Optional(Type.Array(Type.Object({ href: Type.String() }))),
});
const FullItem = Type.Object({
  ...Item.properties,
  fields: Type.Array(
    Type.Object({ purpose: Type.Optional(Type.String()), value: Type.Optional(Type.String()) }),
  ),
});
const Providers = Type.Object({
  next_page_token: Type.String(),
  providers: Type.Array(Type.Object({ name: Type.String(), type: Type.String() })),
});
const Profiles = Type.Array(Type.Object({ id: Type.String() }));

const profile = "declawter-login";
const profileFile = fileURLToPath(new URL("login-profile.json", import.meta.url));
const madeHere = /^login-[0-9a-f]{24}$/;
const withoutConnect = ["env", "-u", "OP_CONNECT_HOST", "-u", "OP_CONNECT_TOKEN"];

const nameFor = (id: string) => `login-${createHash("sha256").update(id).digest("hex").slice(0, 24)}`;

const siteOf = ({ urls = [] }: Static<typeof Item>) => {
  const [first] = urls.flatMap(({ href }) => {
    const url = URL.parse(href.includes("://") ? href : `https://${href}`);
    return url && /^https?:$/.test(url.protocol) ? [url] : [];
  });
  return first?.host;
};

const toLogins = (item: Static<typeof Item>, test?: TestPlaces): Login[] => {
  const site = siteOf(item);
  if (!site) return [];
  const login = { name: nameFor(item.id), site };
  return canOpen({ openings: [{ type: "use-site", site }], details: [], login }, test) ? [login] : [];
};

const open = (file: string) => {
  try {
    return openSync(file, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("The 1Password token file can't be opened");
  }
};

const readToken = (file: string) => {
  const handle = open(file);
  if (handle === undefined) return undefined;
  try {
    const status = fstatSync(handle);
    if (!status.isFile()) throw new Error("The 1Password token file is not a file");
    if (process.platform !== "win32" && (status.mode & 0o777) !== 0o600)
      throw new Error("The 1Password token file must have mode 0600");
    const token = readFileSync(handle, "utf8").trim();
    if (!token) throw new Error("The 1Password token file is empty");
    return token;
  } finally {
    closeSync(handle);
  }
};

type Parts = { run: Shell; tokenFile: string; vault: string; test?: TestPlaces };

export const createLogins = ({ run, tokenFile, vault, test }: Parts) => {
  const turns = new Map<string, Promise<unknown>>();
  let addingProfile: Promise<void> | undefined;

  const quietly = async (argv: string[], problem: string, env?: Record<string, string>) => {
    const answer = await run(argv, env && { env }).catch(() => undefined);
    if (answer?.code !== 0) throw new Error(problem);
    return answer.stdout;
  };

  const ask = async <T extends TSchema>(
    shape: T,
    argv: string[],
    problem: string,
    env?: Record<string, string>,
  ): Promise<Static<T>> => {
    const answer = await quietly(argv, problem, env);
    try {
      return Parse(shape, JSON.parse(answer));
    } catch {
      throw new Error(problem);
    }
  };

  const askOnePassword = <T extends TSchema>(shape: T, token: string, words: string[], problem: string) =>
    ask(shape, [...withoutConnect, "op", "item", ...words, "--vault", vault, "--format", "json"], problem, {
      OP_SERVICE_ACCOUNT_TOKEN: token,
    });

  const itemsOf = (token: string, problem: string) =>
    askOnePassword(Type.Array(Item), token, ["list", "--categories", "Login"], problem);

  const list = async (): Promise<Login[]> => {
    const token = readToken(tokenFile);
    if (!token) return [];
    return (await itemsOf(token, "1Password did not give a list of logins")).flatMap((item) =>
      toLogins(item, test),
    );
  };

  const read = async ({ name, site }: Login) => {
    const token = readToken(tokenFile);
    if (!token) throw new Error("1Password is not connected, because its token file is missing");
    const problem = `1Password did not give the login for ${site}`;
    const listed = (await itemsOf(token, problem)).find(({ id }) => nameFor(id) === name);
    if (!listed) throw new Error(`The login for ${site} is no longer in 1Password`);
    const item = await askOnePassword(FullItem, token, ["get", listed.id, "--reveal"], problem);
    if (item.id !== listed.id) throw new Error(problem);
    if (toLogins(item, test)[0]?.site !== site)
      throw new Error(`The login for ${site} now has another web address`);
    const oneValue = (purpose: string) => {
      const [field, ...more] = item.fields.filter((candidate) => candidate.purpose === purpose);
      if (!field?.value || more.length > 0) {
        throw new Error(`The login for ${site} needs one username and one password in 1Password`);
      }
      return field.value;
    };
    return { username: oneValue("USERNAME"), password: oneValue("PASSWORD") };
  };

  const providers = (problem: string) =>
    ask(Providers, ["openshell", "provider", "list", "-o", "json", "--page-size", "100"], problem);

  const find = async (name: string, problem: string) => {
    const { providers: known, next_page_token: more } = await providers(problem);
    const found = known.find((provider) => provider.name === name);
    if (!found && more) throw new Error(problem);
    return found;
  };

  const remove = (name: string, problem: string) =>
    quietly(["openshell", "provider", "delete", name], problem);

  const takeBack = ({ name, site }: Login) => {
    const problem = `The login for ${site} could not be removed from OpenShell`;
    return inTries(async () => {
      try {
        await remove(name, problem);
      } catch (failure) {
        if (await find(name, problem)) throw failure;
      }
    });
  };

  const addProfile = async (problem: string) => {
    const known = await ask(Profiles, ["openshell", "profile", "list", "-o", "json"], problem);
    if (known.some(({ id }) => id === profile)) return;
    await quietly(["openshell", "profile", "import", "-f", profileFile], problem);
  };

  const ensureProfile = (problem: string) => {
    addingProfile ??= addProfile(problem).finally(() => {
      addingProfile = undefined;
    });
    return addingProfile;
  };

  const lendNow = async <T>(login: Login, use: (username: string) => Promise<T>): Promise<T> => {
    const problem = `OpenShell did not take the login for ${login.site}`;
    await ensureProfile("OpenShell did not take the profile for logins");
    const old = await find(login.name, problem);
    if (old && old.type !== profile) throw new Error(problem);
    if (old) await remove(login.name, problem);
    const { username, password } = await read(login);
    let result: T;
    try {
      await quietly(
        [
          ...["openshell", "provider", "create", "--name", login.name, "--type", profile],
          ...["--credential", "DECLAWTER_PASSWORD"],
        ],
        problem,
        { DECLAWTER_PASSWORD: password },
      );
      result = await use(username);
    } catch (failure) {
      try {
        await takeBack(login);
      } catch (left) {
        const words = [failure, left].map((each) => (each instanceof Error ? each.message : String(each)));
        throw new AggregateError([failure, left], words.join(". "));
      }
      throw failure;
    }
    await takeBack(login);
    return result;
  };

  const lend = <T>(login: Login, use: (username: string) => Promise<T>): Promise<T> => {
    const work = () => lendNow(login, use);
    const turn = (turns.get(login.name) ?? Promise.resolve()).then(work, work);
    turns.set(login.name, turn);
    const forget = () => {
      if (turns.get(login.name) === turn) turns.delete(login.name);
    };
    turn.then(forget, forget);
    return turn;
  };

  const removeLeftOvers = async () => {
    const problem = "OpenShell did not remove the logins that a crash left";
    let failed = false;
    let more = true;
    while (more) {
      const { providers: known, next_page_token: next } = await providers(problem);
      const left = known.filter(({ name, type }) => type === profile && madeHere.test(name));
      for (const { name } of left) {
        if (!turns.has(name)) await inTries(() => remove(name, problem)).catch(() => (failed = true));
      }
      if (failed || (next && left.every(({ name }) => turns.has(name)))) throw new Error(problem);
      more = next !== "";
    }
  };

  return { list, lend, removeLeftOvers };
};
