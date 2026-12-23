# DeClawter

An OpenClaw plugin with agents, for one person on their own Linux machine or WSL. It finds what clutters that person's life (marketing mail, subscriptions, class actions, data brokers, junk mail), shows it in one list, and gets rid of what they approve.

## How it works

- OpenClaw runs the agents and shows the page. Each job gets its own NVIDIA OpenShell sandbox, which starts with every site closed.
- An approval names the exact hosts, paths and personal details of one job. The gate turns it into an OpenShell policy, checks the live policy with `openshell-prover`, and closes it when the job ends.
- The approve, dismiss and done operations have no agent tool, so only the person can call them.
- State is one SQLite file in the folder that OpenClaw gives the plugin. Passwords, tokens and the person's details never enter it.

## Build and test

- `npm ci --ignore-scripts`, then `npm run check`: every check, on Node 24. `npm audit` and the first gitleaks download need the network.
- `npm run format` fixes the format.
- `node checks/new-tests.ts origin/main` proves that new tests fail on the old code. It reads the pull request text from `PR_BODY`.
- `node checks/rules.ts .` also reads private words, one on each line, from `~/.declawter/private-terms.txt` when that file exists. They never enter the repo. It reads the whole history, so a shallow clone fails.
- The author and the committer of each commit use an address at `users.noreply.github.com`, `noreply@github.com` or `noreply@anthropic.com`.

## Facts for the checks

- The comment check reads `.ts`, `.js`, `.mjs`, `.css`, `.sh`, `.yml`, `.yaml` files and `Dockerfile`.
- The reviewer's list: `checks/reviewer-list.md`.
- The map from a changed path to what it needs: `checks/needs.json`.
- This repo will become public. No real name, address, message, account or session link belongs in it, not in a commit message either.
