# DeClawter

An OpenClaw plugin with agents, for one person on their own Linux machine or WSL. It finds what clutters that person's life (marketing mail, subscriptions, class actions, data brokers, junk mail), shows it in one list, and gets rid of what they approve.

## How it works

- OpenClaw runs the agents and shows the page. Each job gets its own NVIDIA OpenShell sandbox, which starts with every site closed.
- An approval names the exact hosts, paths and personal details of one job. The gate turns it into an OpenShell policy, checks the live policy with `openshell-prover`, and closes it when the job ends.
- The approve, dismiss and done operations have no agent tool, so only the person can call them.
- State is one SQLite file in the folder that OpenClaw gives the plugin. Passwords, Google tokens and the saved details never enter it. The addresses of the data brokers that were asked do. The unsubscribe links from the mail do, and such a link can hold the person's address or a token of the sender.
- The personal data guard reads every request to an open site. OpenShell hides two headers from it: `Cookie` and `Authorization`. The browser never gets a detail that was not approved, so this is the second line of defense there.

## Build and test

- `npm ci --ignore-scripts`, then `npm run check`: format, types, tests, rules and known vulnerabilities, on Node 24. It needs the internet, because it asks npm for the vulnerabilities and downloads gitleaks once. Gitleaks is pinned for Linux x64, Windows x64 and Mac arm64.
- `npm run format` fixes the format.
- `npm run live` tests against the real OpenShell on this computer. It needs the guard and the image that setup makes, and a saved test person in `$LIVE_HOME/.declawter/details.json`.
- A pull request also runs `node checks/new-tests.ts origin/main`, which proves that new tests fail on the old code, and `node checks/paths.ts . origin/main`, which names what the change needs and checks its size. Both read the pull request text from `PR_BODY`.
- `node checks/rules.ts .` also reads private words, one on each line, from `~/.declawter/private-terms.txt` when that file exists. They never enter the repo.

## Facts for the checks

- The comment check reads `.ts`, `.js`, `.mjs`, `.css`, `.sh`, `.yml`, `.yaml` files and `Dockerfile`.
- The reviewer's list: `checks/reviewer-list.md`.
- The map from a changed path to what it needs: `checks/needs.json`.
- This repo will become public. No real name, address, message, account or session link belongs in it, not in a commit message either.
