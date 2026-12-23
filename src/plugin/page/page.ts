import type { ControlUiView } from "openclaw/plugin-sdk/control-ui";
import { createFeatureClient } from "openclaw/plugin-sdk/feature-contract";
import { type ComponentChildren, h, render } from "preact";
import { inBatches } from "../../core/common.ts";
import type { FindingView, Overview } from "../contract.ts";
import { browserContract, type Contract } from "./client.ts";
import { arrange, isFirstVisit, onList, removed, standing, stateOf } from "./list.ts";
import { listView } from "./list-view.ts";
import { allOf, type Everything } from "./load.ts";
import { crossOff } from "./motion.ts";
import { button, name } from "./parts.ts";
import { readPhoto } from "./photo.ts";
import { recordView, shownJobs } from "./record-view.ts";
import { type Review, reviewView } from "./review-view.ts";
import type { Acts, Screen } from "./screen.ts";
import { detailFields, detailsIn, startView, whyDetails } from "./start-view.ts";
import { style } from "./style.ts";
import { approvalsFor, askWords, count, problemWords, when } from "./words.ts";

const retryAfter = 3000;
const mostApprovals = 200;

const changesIn = (before: Everything, after: Everything) => {
  const states = new Map(before.findings.map((finding) => [finding.id, stateOf(finding)]));
  return after.findings.filter((finding) => {
    const state = states.get(finding.id);
    return state !== undefined && state !== stateOf(finding);
  });
};

const spokenFor = (changes: FindingView[]) =>
  changes
    .flatMap((finding) => {
      const summary = finding.job?.summary ?? "";
      switch (stateOf(finding)) {
        case "gone":
          return [`${finding.company} is gone. ${summary}`];
        case "failed":
          return [`${finding.company} did not work. ${summary}`];
        case "needs-person":
          return [`${finding.company} needs you. ${summary}`];
        default:
          return [];
      }
    })
    .join(". ");

export const mountPage: ControlUiView = (container, { host, signal }) => {
  const client = createFeatureClient<Contract>(browserContract, host);
  const frame = document.createElement("div");
  const root = document.createElement("div");
  const dialogs = document.createElement("div");
  const sheet = document.createElement("style");
  sheet.textContent = style;
  frame.className = name("page");
  frame.append(root);
  container.replaceChildren(sheet, frame, dialogs);

  let screen: Screen = {
    overview: undefined,
    readAt: 0,
    online: host.connection.connected,
    problem: "",
    view: "list",
    skippedStart: false,
    order: [],
    chosen: new Set(),
    seenOpen: new Set(),
    goneBefore: 0,
    opened: new Set(),
    refusals: new Map(),
    busy: new Set(),
    letter: { status: "idle", message: "" },
    requests: new Map(),
    pictures: new Map(),
    spoken: "",
  };
  let awaited: string | undefined;
  let redrawDialog = () => {};

  const set = (change: Partial<Screen>) => {
    if (signal.aborted) return;
    screen = { ...screen, ...change };
    const focused = (root.getRootNode() as Document | ShadowRoot).activeElement;
    render(view(), root);
    redrawDialog();
    if (focused instanceof HTMLElement && focused.isConnected && root.contains(focused))
      focused.focus({ preventScroll: true });
  };

  const tell = (message: string, severity: "info" | "error" = "info") =>
    host.ui.showToast({ message, severity, placement: "action", signal });

  const during = async (key: string, work: () => Promise<unknown>) => {
    if (screen.busy.has(key)) return false;
    set({ busy: new Set([...screen.busy, key]) });
    try {
      await work();
      return true;
    } catch (problem) {
      if (!signal.aborted) tell(problemWords(problem), "error");
      return false;
    } finally {
      set({ busy: new Set([...screen.busy].filter((other) => other !== key)) });
    }
  };

  const focusOn = (target: HTMLElement | null | undefined, scroll = true) => {
    target?.focus({ preventScroll: true });
    if (scroll) target?.scrollIntoView({ block: "center" });
  };
  const byId = (id: string) => root.querySelector<HTMLElement>(`#${CSS.escape(id)}`);

  const without = <Value>(map: ReadonlyMap<string, Value>, ids: string[]) =>
    new Map([...map].filter(([id]) => !ids.includes(id)));

  const showLetter = (id: string) => {
    const finding = screen.overview?.findings.find((candidate) => candidate.id === id);
    if (!finding) return;
    awaited = undefined;
    const words = {
      kept: `You kept ${finding.company}. Put it back from the list of kept ones.`,
      gone: `${finding.company} is gone already. It comes back when it writes again later.`,
    };
    const state = stateOf(finding);
    if (state === "kept" || state === "gone") tell(words[state]);
    else {
      set({ opened: new Set([...screen.opened, id, finding.kind]) });
      focusOn(byId(`declawter-item-${id}`));
    }
    set({ letter: { status: "idle", message: "" } });
  };

  const take = (overview: Everything) => {
    const before = screen.overview;
    const changes = before ? changesIn(before, overview) : [];
    const open = overview.findings.filter(({ status }) => status === "open").map(({ id }) => id);
    const seenOpen = new Set([...screen.seenOpen, ...open]);
    const flights = crossOff(
      frame,
      removed(changes).map(({ id }) => id),
    );
    set({
      overview,
      readAt: Date.now(),
      problem: "",
      online: true,
      seenOpen,
      order: arrange(screen.order, onList(overview.findings, seenOpen, Date.now())).map(({ id }) => id),
      ...(before ? {} : { goneBefore: removed(overview.findings).length }),
      ...(changes.length > 0 ? { spoken: spokenFor(changes) } : {}),
    });
    flights();
    if (awaited) showLetter(awaited);
    void readRequests();
  };

  let isReading = false;
  const nextUnread = () => {
    const { overview, view, requests } = screen;
    if (!overview || view !== "record" || signal.aborted) return undefined;
    return shownJobs({ screen, overview }).find(
      ({ id, allowed, blocked }) => (requests.get(id)?.count ?? 0) !== allowed + blocked,
    );
  };
  const readRequests = async () => {
    if (isReading) return;
    isReading = true;
    try {
      for (let job = nextUnread(); job; job = nextUnread()) {
        const { id, allowed, blocked } = job;
        const entries = await allOf((from) => client.invoke("activity", { jobId: id, from }));
        set({ requests: new Map([...screen.requests, [id, { count: allowed + blocked, entries }]]) });
      }
    } catch (problem) {
      if (!signal.aborted) tell(problemWords(problem), "error");
    } finally {
      isReading = false;
    }
  };

  let loads = 0;
  let taken = 0;
  const load = async (overview: Overview) => {
    const own = ++loads;
    try {
      const [findings, steps, jobs] = await Promise.all([
        allOf((from) => client.invoke("findings", { from })),
        allOf((from) => client.invoke("steps", { from })),
        allOf((from) => client.invoke("jobs", { from })),
      ]);
      if (own < taken || signal.aborted) return;
      taken = own;
      take({ ...overview, findings, steps, jobs });
    } catch (problem) {
      if (own === loads) fail(problem);
    }
  };
  const fail = (problem: unknown) => {
    set({ problem: problemWords(problem) });
    setTimeout(() => {
      if (!signal.aborted && screen.problem) watch();
    }, retryAfter);
  };

  let stopWatching = () => {};
  const watch = () => {
    stopWatching();
    stopWatching = client.watch(
      "overview",
      {},
      {
        events: ["changed"],
        onChange: load,
        onError: fail,
      },
    );
  };

  const openDialog = (label: string, content: () => ComponentChildren) => {
    const box = document.createElement("div");
    box.className = name("page", "dialog");
    const inner = document.createElement("div");
    const innerSheet = sheet.cloneNode(true);
    box.append(innerSheet, inner);
    const draw = () => render(content(), inner);
    draw();
    const close = () => {
      redrawDialog = () => {};
      handle.dispose();
      render(null, inner);
    };
    const handle = host.components.mountDialog(dialogs, {
      label,
      content: box,
      style: "--openclaw-modal-width: 760px",
      onCancel: close,
    });
    redrawDialog = draw;
    return { draw, close };
  };

  const openReview = (
    parts: Pick<Review, "title" | "items" | "yes">,
    send: (confirmed: ReadonlySet<string>) => Promise<void>,
  ) => {
    let confirmed: ReadonlySet<string> = new Set();
    let problem = "";
    let busy = false;
    const known = () => screen.overview?.knownDetails ?? [];
    const dialog = openDialog(parts.title, () =>
      reviewView({
        ...parts,
        confirmed,
        problem,
        busy,
        known: known(),
        onConfirm: (id, isTrue) => {
          confirmed = new Set([...confirmed].filter((other) => other !== id).concat(isTrue ? [id] : []));
          dialog.draw();
        },
        onYes: async () => {
          busy = true;
          dialog.draw();
          try {
            await send(confirmed);
            dialog.close();
            focusOn(root.querySelector<HTMLElement>("h1"), false);
          } catch (reason) {
            busy = false;
            problem = problemWords(reason);
            dialog.draw();
          }
        },
        onClose: () => dialog.close(),
      }),
    );
  };

  const showRefusals = (ids: ReadonlySet<string>) => {
    const refused = (screen.overview?.findings ?? []).filter(
      (finding) => ids.has(finding.id) && standing(screen.refusals.get(finding.id), finding),
    );
    if (refused.length === 0) return;
    set({ opened: new Set([...screen.opened, ...refused.map(({ kind }) => kind)]) });
    tell(`${count(refused.length, "thing")} not started. The reason is in the row.`, "error");
  };

  const act: Acts = {
    show: (next) => {
      set({ view: next });
      focusOn(root.querySelector<HTMLElement>("h1"));
      void readRequests();
    },
    choose: (ids, isChosen) => {
      const rest = [...screen.chosen].filter((id) => !ids.includes(id));
      set({ chosen: new Set(isChosen ? [...rest, ...ids] : rest) });
    },
    toggle: (key) => {
      const rest = [...screen.opened].filter((other) => other !== key);
      set({ opened: new Set(screen.opened.has(key) ? rest : [...rest, key]) });
      void readRequests();
    },
    goTo: (id) => focusOn(byId(id)),
    review: (findings) => {
      const items = findings
        .map(({ id, company, plan }) => ({ id, company, plan }))
        .sort((a, b) => Number(b.plan.confirm !== undefined) - Number(a.plan.confirm !== undefined));
      const { title, yes } = askWords(findings);
      const jobs = new Map(findings.map(({ id, job }) => [id, job?.id]));
      openReview({ title, items, yes }, async (confirmed) => {
        const refusedIds = new Set<string>();
        try {
          for (const batch of inBatches(approvalsFor(items, confirmed), mostApprovals)) {
            const { refused } = await client.invoke("approve", { items: batch });
            const sent = batch.map(({ id }) => id);
            for (const { id } of refused) refusedIds.add(id);
            set({
              chosen: new Set([...screen.chosen].filter((id) => !sent.includes(id))),
              refusals: new Map([
                ...without(screen.refusals, sent),
                ...refused.map(
                  ({ id, reason }) =>
                    [id, { reason: `Not started. ${reason}`, jobId: jobs.get(id) }] as const,
                ),
              ]),
            });
          }
        } finally {
          showRefusals(refusedIds);
        }
      });
    },
    reviewSearch: (kind, title, plan) => {
      const items = [{ id: kind, company: title, plan }];
      const yes = () => "Yes, search every day";
      openReview({ title: `Search for ${title.toLowerCase()}?`, items, yes }, async (confirmed) => {
        const [item] = approvalsFor(items, confirmed);
        if (item) await client.invoke("approve-search", { kind, hash: item.hash, confirmed: item.confirmed });
      });
    },
    search: (kind) => during(`search ${kind}`, () => client.invoke("search", { kind })),
    dismiss: ({ id, company }) =>
      during(id, async () => {
        await client.invoke("dismiss", { id });
        const row = byId(`declawter-item-${id}`);
        const next = row?.nextElementSibling ?? row?.previousElementSibling;
        act.choose([id], false);
        set({ refusals: without(screen.refusals, [id]) });
        tell(`You keep ${company}. It stands under Kept.`);
        focusOn(next instanceof HTMLElement ? next : root.querySelector<HTMLElement>("h1"), false);
      }),
    restore: ({ id, company }) =>
      during(id, async () => {
        await client.invoke("restore", { id });
        tell(`${company} is back on the list.`);
      }),
    finishStep: (id, company) =>
      during(id, async () => {
        await client.invoke("finish-step", { id });
        set({ spoken: `Done for ${company}.` });
        focusOn(byId("declawter-your-part") ?? root.querySelector<HTMLElement>("h1"), false);
      }),
    copy: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        tell("Copied. Paste it into a message to the company.");
      } catch {
        tell("The browser did not allow copying. Open the row and select the text there.", "error");
      }
    },
    addLetter: async (file) => {
      if (!file || screen.letter.status === "reading") return;
      set({ letter: { status: "reading", message: "This takes up to a minute." } });
      try {
        const { url, parts } = await readPhoto(file);
        set({ letter: { status: "reading", message: "This takes up to a minute.", url } });
        const { id } = await client.invoke("read-letter", { type: "image/jpeg", parts });
        awaited = id;
        watch();
      } catch (problem) {
        set({ letter: { status: "failed", message: problemWords(problem) } });
      }
    },
    editDetails: () => {
      const title = "Your details";
      const save = async (event: Event) => {
        event.preventDefault();
        const details = detailsIn(new FormData(event.currentTarget as HTMLFormElement));
        const isSaved = await during("details", async () => {
          if (Object.keys(details).length > 0) await client.invoke("save-details", { details });
        });
        if (isSaved) {
          dialog.close();
          tell("Saved on this computer.");
        }
      };
      const dialog = openDialog(title, () =>
        h(
          "form",
          { class: name("review"), onSubmit: save },
          h("h2", { class: name("review-title"), tabIndex: -1, autofocus: true }, title),
          whyDetails(screen.overview?.knownDetails ?? []).map((text) =>
            h("p", { key: text, class: name("lead") }, text),
          ),
          h("div", { class: name("scroll") }, detailFields(screen.overview?.knownDetails ?? [])),
          h(
            "footer",
            { class: name("review-end") },
            h("p", null),
            button("Close", { onClick: () => dialog.close(), look: "quiet" }),
            h(
              "button",
              { type: "submit", class: name("button", "button-main"), disabled: screen.busy.has("details") },
              "Save",
            ),
          ),
        ),
      );
    },
    start: (details, kinds, confirmed) =>
      during("start", async () => {
        if (kinds.length === 0) throw new Error("Tick at least one search first, or skip this for now");
        const searches = screen.overview?.searches.filter(({ kind }) => kinds.includes(kind)) ?? [];
        const open = searches.find(({ kind, plan }) => plan.confirm && !confirmed.has(kind));
        if (open) throw new Error(`Confirm this first: ${open.plan.confirm}`);
        if (Object.keys(details).length > 0) await client.invoke("save-details", { details });
        for (const { kind, plan } of searches)
          await client.invoke("approve-search", {
            kind,
            hash: plan.hash,
            confirmed: plan.confirm !== undefined,
          });
        focusOn(root.querySelector<HTMLElement>("h1"));
      }),
    skipStart: () => {
      set({ skippedStart: true });
      focusOn(root.querySelector<HTMLElement>("h1"));
    },
    showPicture: async (jobId) => {
      const put = (status: "loading" | "shown" | "failed", text: string) =>
        set({ pictures: new Map([...screen.pictures, [jobId, { status, text }]]) });
      put("loading", "");
      try {
        const { png: start, parts } = await client.invoke("picture", { jobId, part: 0 });
        const rest = await Promise.all(
          Array.from({ length: parts - 1 }, (_, index) =>
            client.invoke("picture", { jobId, part: index + 1 }),
          ),
        );
        const png = [start, ...rest.map((part) => part.png)].join("");
        if (!/^[A-Za-z0-9+/=]+$/.test(png)) throw new Error("This picture can't be shown");
        put("shown", png);
      } catch (problem) {
        put("failed", problemWords(problem));
      }
    },
    retry: watch,
  };

  const nav = () => {
    const tab = (view: Screen["view"], text: string) =>
      h(
        "button",
        {
          type: "button",
          class: name("tab"),
          "aria-current": screen.view === view ? "page" : undefined,
          onClick: () => act.show(view),
        },
        text,
      );
    return h(
      "nav",
      { key: "nav", class: name("nav"), "aria-label": "DeClawter" },
      tab("list", "The list"),
      tab("record", "What it did"),
      h("button", { type: "button", class: name("tab"), onClick: act.editDetails }, "Your details"),
    );
  };

  const notice = () => {
    const { online, problem, overview, readAt } = screen;
    if (online && !problem) return null;
    return h(
      "p",
      { key: "notice", class: name("notice"), role: "status" },
      online ? `${problem}. ` : "No connection to OpenClaw. ",
      overview ? `This is how it stood ${when(readAt, Date.now())}. ` : "",
      online ? button("Try again", { onClick: act.retry }) : "The page goes on by itself when it is back.",
    );
  };

  const body = () => {
    const { overview, view, skippedStart } = screen;
    if (!overview)
      return h(
        "p",
        { key: "wait", class: name("empty") },
        screen.problem || !screen.online ? "" : "Opening your list",
      );
    const parts = { screen, overview, act, now: Date.now() };
    if (isFirstVisit(overview) && !skippedStart) return startView(parts);
    return [nav(), h("div", { key: view }, view === "list" ? listView(parts) : recordView(parts))];
  };

  const view = () => [
    notice(),
    h("div", { key: "body", class: name("content", !screen.online && "offline") }, body()),
    h("div", { key: "live", class: name("hidden"), role: "status", "aria-live": "polite" }, screen.spoken),
  ];

  const stopListening = host.subscribe(() => {
    if (host.connection.connected !== screen.online) set({ online: host.connection.connected });
  });
  set({});
  watch();

  return {
    update: (next) => {
      if (next.presented) set({});
    },
    focus: () => focusOn(root.querySelector<HTMLElement>("h1"), false),
    dispose: () => {
      stopWatching();
      stopListening();
      render(null, root);
      container.replaceChildren();
    },
  };
};
