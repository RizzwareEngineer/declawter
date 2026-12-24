import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Type } from "typebox";
import { Check, Parse } from "typebox/value";
import { app } from "../app.ts";

export const mailScope = "https://www.googleapis.com/auth/gmail.modify";

const ClientFile = Type.Object({
  installed: Type.Object({ client_id: Type.String(), client_secret: Type.String() }),
});
const Tokens = Type.Object({ refresh_token: Type.String(), scope: Type.String() });

export type Client = { id: string; secret: string };
type Places = { signIn: string; token: string };

const google: Places = {
  signIn: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
};

export const readClient = (file: string): Client => {
  let content: unknown;
  try {
    content = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} can't be read as a client file from Google`);
  }
  if (!Check(ClientFile, content)) {
    throw new Error(`${file} is not a client file of the type "Desktop app" from Google`);
  }
  const { installed } = Parse(ClientFile, content);
  return { id: installed.client_id, secret: installed.client_secret };
};

const exchange = async (client: Client, code: string, verifier: string, redirect: string, token: string) => {
  const answer = await fetch(token, {
    method: "POST",
    body: new URLSearchParams({
      code,
      client_id: client.id,
      client_secret: client.secret,
      redirect_uri: redirect,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const tokens: unknown = await answer.json().catch(() => undefined);
  if (!answer.ok || !Check(Tokens, tokens)) throw new Error(`Google gave no access (${answer.status})`);
  if (!tokens.scope.split(" ").includes(mailScope)) {
    throw new Error("The box for reading and changing Gmail was not ticked. Run the setup again and tick it");
  }
  return tokens.refresh_token;
};

type SignIn = {
  client: Client;
  show: (address: string) => void;
  places?: Places;
  timeoutMs?: number;
};

export const signIn = ({ client, show, places = google, timeoutMs = 15 * 60_000 }: SignIn) => {
  const verifier = randomBytes(48).toString("base64url");
  const state = randomBytes(16).toString("hex");
  return new Promise<string>((settle, fail) => {
    const server = createServer(async (request, answer) => {
      const url = URL.parse(request.url ?? "", redirect);
      const code = url?.searchParams.get("code");
      const refused = url?.searchParams.get("error");
      if (url?.pathname !== "/" || url.searchParams.get("state") !== state || !(code || refused)) {
        answer.writeHead(404).end();
        return;
      }
      const finish = (words: string, end: () => void) => {
        answer
          .writeHead(200, { "content-type": "text/plain; charset=utf-8", connection: "close" })
          .end(words);
        clearTimeout(timer);
        server.close();
        end();
      };
      try {
        if (!code) throw new Error("Google access was declined");
        const token = await exchange(client, code, verifier, redirect, places.token);
        finish(`${app.name} can read your mail now. You can close this tab.`, () => settle(token));
      } catch (problem) {
        finish(`${app.name} got no access. Go back to the terminal.`, () => fail(problem));
      }
    });
    let redirect = "";
    const timer = setTimeout(() => {
      server.close();
      server.closeAllConnections();
      fail(new Error("Nobody finished the sign-in at Google"));
    }, timeoutMs);
    server.listen(0, "127.0.0.1", () => {
      redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      const question = new URLSearchParams({
        client_id: client.id,
        redirect_uri: redirect,
        response_type: "code",
        scope: mailScope,
        access_type: "offline",
        prompt: "consent",
        state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      });
      show(`${places.signIn}?${question}`);
    });
  });
};
