# DeClawter

An OpenClaw plugin that finds what clutters your life, shows it in one list, and gets rid of what you approve. Each approval opens only the sites that it names, for one job, in [NVIDIA OpenShell](https://github.com/ai-openshell/openshell). They close again when the job ends.

You press approve once. An agent then does the clicking, and only what truly needs you, such as a CAPTCHA, comes back as a step with a link.

## What it finds

| Search             | Where it looks                                                                     | What an approval does                                                                                                                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Marketing mail     | The last 60 days of your Gmail                                                     | Unsubscribes when a signed mail holds a safe link, and moves that sender's mail to the trash                                                                                                                    |
| Subscriptions      | Receipts in your Gmail                                                             | Cancels on the seller's site, or drafts a complaint when you were charged after a cancellation                                                                                                                  |
| Class actions      | Public lists: openclassactions.com, classaction.org and claimdepot.com             | Fills in the claim after you confirm the statements that it will make                                                                                                                                           |
| Junk mail on paper | A photo that you add, and the official opt-out list                                | Asks the sender to stop, or gives you the official page                                                                                                                                                         |
| Data brokers       | California's public register of data brokers, and a fixed list; it looks nobody up | Emails a deletion request from your Gmail to up to 100 registered brokers at a time, asks PeopleConnect to remove you from four sites at once, and gives you the removal page of the sites that refuse programs |

The searches run once a day after you approve them.

## What an approval means

Every job runs in its own sandbox, which starts with every site closed. This is an approval, with a made-up shop:

![An approval names one unsubscribe request, the mails for the trash, the site that opens and what is sent](docs/approval.png)

1. The page shows the plan: the sites it opens, the personal details it may use, and the mails it will trash.
2. Your approval counts for exactly that plan. If the plan changes, the approval no longer fits.
3. The gate writes an OpenShell policy from the plan. `openshell-prover` compares the policy that is live in the sandbox with the plan, before the agent starts.
4. A guard, built as OpenShell middleware, reads each request to an open site. A request with a personal detail that you did not approve is refused.
5. A site often needs a second address, such as the one that its forms run on. It stays closed, and the item comes back with that address named. You decide again.
6. When the job ends, the site is closed and the sandbox is deleted. The page lists what OpenShell allowed and blocked.

This is the record of that job. The sandbox asked for one more site, and OpenShell blocked it:

![The record lists two addresses that were let through, and example.org, which was blocked](docs/record.png)

The agent gets two tools: the browser inside the sandbox, and the report that ends its job. It has no shell and can't approve anything. It writes `{{email}}` where a form needs your address, and the real value is filled in on the way, so the model never sees it.

Gmail opens for reading and for trashing the named mails. Sending is closed, except in one kind of job: the deletion request to data brokers. The page shows that email and every address before you approve. OpenShell opens only the sending path there, and the guard refuses a mail that holds a detail you did not approve. OpenShell does not check the addresses: a fixed program, with no model in it, takes the email and the addresses from the plan that you approved, and sends one at a time. DeClawter saves who was asked, and no broker gets the email twice within a year.

## Set it up

You need Linux with systemd, or Ubuntu in WSL 2 with [systemd switched on](https://learn.microsoft.com/windows/wsl/systemd), and:

- `git` and `curl`: `sudo apt install git curl`
- Node 24 from [nvm](https://github.com/nvm-sh/nvm): install nvm, then run `nvm install 24`. Ubuntu's own package is too old. With a Node in `/usr`, `npm install -g` needs `sudo`.
- Docker that runs without `sudo`. After you install Docker, run `sudo usermod -aG docker $USER`. Then restart the computer, or run `wsl --shutdown` in Windows. A new terminal is not enough: OpenShell's gateway keeps your old groups.
- OpenShell 0.1.12: `curl -LsSf https://raw.githubusercontent.com/ai-openshell/openshell/main/install.sh | OPENSHELL_VERSION=v0.1.12 sh` (0.1.13 and 0.1.14 came without the Linux packages)
- OpenClaw 2026.12.18 or newer: `npm install -g openclaw`, then `openclaw onboard` with Anthropic as the model provider, by API key or by a Claude Code login. A Claude plan covers the searches. Anthropic bills a job on a website and a letter photo as a third-party app, so those two also need usage credits, which you switch on at [claude.ai/settings/usage](https://claude.ai/settings/usage)

For Gmail, make your own Google client once, so that your mail passes through nobody else's app:

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable the Gmail API.
2. Set up the consent screen as "External", add your own address as a test user, and press "Publish app". While the app is in "Testing", Google ends the sign-in after 7 days.
3. Create an OAuth client of the type "Desktop app" and download its JSON file.

Google warns at the sign-in that it hasn't verified the app. The app is your own, and only you use it. Google's newer type "Personal" lets only your own account in and needs no publishing, but DeClawter was not tested with it.

Then clone this repo, and in its folder:

```sh
npm ci --ignore-scripts
npm run setup
openclaw gateway restart
openclaw dashboard
```

With a Google client file, run `npm run setup -- --google path/to/client.json` instead of `npm run setup`. Put the real path of your file there.

The first setup run takes about 5 minutes. Most of it is for the sandbox image, which needs about 2 GB.

When no browser opens, for example without a desktop, run `openclaw dashboard --json --browser-only`. It prints a `browserUrl` that works for ten minutes. Don't share it.

When OpenClaw doesn't run as a service, start it with `openclaw gateway run` instead of the restart, and open the dashboard from a second terminal.

Setup does this:

- It builds the plugin and the sandbox image, and adds the plugin to OpenClaw.
- It starts the guard as a service of your user.
- It changes OpenShell on this computer: it adds the guard to `~/.config/openshell/gateway.toml`, keeps your old file beside it, switches on the JSON log for every sandbox, and restarts the OpenShell gateway.
- It prints the link to the Google sign-in. Open it and tick the box for Gmail. The Google tokens go to OpenShell and to nowhere else.

In the dashboard, press the three dots (Pages) in the bar on the left, then DeClawter. The first visit asks for your details. Save at least one of them: DeClawter visits no site before it knows one.

Without `--google`, the two searches that read mail and the emails to data brokers don't work. Everything else does.

To look around with made-up details, turn on the class action search. Approve nothing on the list with them: a claim goes to a real settlement.

### Sign in with 1Password

Without this, a job that needs an account stops at the sign-in page and gives you a step. With it, the agent signs in and never sees the password:

1. Install the [1Password CLI](https://developer.1password.com/docs/cli/get-started/), version 2.
2. Make a vault named `DeClawter`, and put only the logins in it that DeClawter may use.
3. Make a service account that can only read this vault, and save its token in `~/.declawter/1password-token` with mode 0600.

A login is lent to one job on the one site that you approved. OpenShell holds the password and puts it into the request outside the sandbox. When the job ends, OpenShell forgets it.

## What it does not promise

- The guard finds your details in the forms that sites use: in fields, split over fields, encoded, and hashed. It can't find every disguise: look-alike letters, reversed text, a text cut into a list of letters, base64 in pieces under 16 characters, a house number behind the street, your last name before an initial, base64 of data packed with brotli or bare deflate, or a phone number or street written as hex can pass. So can rarer hashes, such as SHA-3. A site only gets a chance at these after you opened it.
- OpenShell does not show middleware the `Cookie` and `Authorization` headers, so the guard can't check those two.
- Claude reads the pages with your details covered. A few forms slip through: a phone number that the page splits over three fields, its last four digits alone, or your name written as one word.
- A photo of a letter goes to Claude, with the name and address that are printed on it.
- While a job types into a page, a value such as your email is an argument of a program. Other users of the same computer could read it there. Use DeClawter on a computer of your own.
- A site that refuses automated visitors is never tricked. The job then becomes a step for you.
- An unsubscribe link can hold your address or a token of the sender. Such links are saved in DeClawter's database on your computer.
- It reads English mail best.

## Work on it

`npm run check` runs the format, the types, the tests, the rules of this repo and a search for known vulnerabilities. A pull request also has to show that its new tests fail on the old code. `npm run live` tests against the real OpenShell on your computer. [AGENTS.md](AGENTS.md) holds the facts that an agent needs.

DeClawter has the [MIT license](LICENSE). The two files in `src/guard/proto` come from NVIDIA OpenShell, under the [Apache License 2.0](src/guard/proto/LICENSE).
