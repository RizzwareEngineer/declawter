import { type ComponentChildren, h } from "preact";
import { safeLink } from "../../core/common.ts";
import type { FindingView, StepView } from "../contract.ts";
import {
  arrange,
  canChoose,
  cancelled,
  isSearching,
  onList,
  removed,
  sectionsOf,
  stateOf,
  yearlyOf,
} from "./list.ts";
import { band, button, name, pen, tile } from "./parts.ts";
import { countWords, tally } from "./record.ts";
import { cost } from "./row-view.ts";
import type { Parts } from "./screen.ts";
import { sectionView } from "./section-view.ts";
import { askWords, headline, linkWords, moneys, rowText, when } from "./words.ts";

const mostMarks = 100;

const tallyMarks = (gone: number, goneBefore: number) => {
  const shown = Math.min(gone, mostMarks);
  const groups = Array.from({ length: Math.ceil(shown / 5) }, (_, index) => Math.min(5, shown - index * 5));
  return h(
    "div",
    { class: name("tally") },
    h(
      "div",
      { class: name("marks"), "aria-hidden": true },
      groups.map((size, group) =>
        h(
          "span",
          { key: group, class: name("five") },
          Array.from({ length: size }, (_, index) =>
            h("i", {
              key: index,
              class: name(group * 5 + index >= goneBefore && gone <= mostMarks && "fresh"),
            }),
          ),
        ),
      ),
    ),
    h("span", null, gone.toLocaleString("en-US")),
  );
};

const figure = (label: string, value: ComponentChildren, extra?: ComponentChildren) =>
  h(
    "div",
    { key: label, class: name("figure") },
    h("dt", null, label),
    h("dd", null, h("span", null, value), extra),
  );

const figures = (shown: ReturnType<typeof figure>[] | unknown[]) =>
  shown.some(Boolean) && h("dl", { key: "figures", class: name("figures") }, shown as ComponentChildren[]);

const stepRow = ({ id, company, reason, link }: StepView, { screen, act }: Parts) => {
  const href = safeLink(link);
  return h(
    "li",
    { key: id, class: name("row", "step") },
    h("div", null, h("bdi", { class: name("company") }, company), h("p", { dir: "auto" }, reason)),
    h(
      "div",
      { class: name("actions") },
      href &&
        h(
          "a",
          {
            class: name("button", "button-ink"),
            href,
            target: "_blank",
            rel: "noopener noreferrer",
            "aria-label": `${linkWords(href)} for ${company}, in a new tab`,
          },
          linkWords(href),
        ),
      button("Done", {
        onClick: () => act.finishStep(id, company),
        disabled: screen.busy.has(id),
        label: `I have done this for ${company}`,
      }),
    ),
  );
};

const drawer = (title: string, findings: FindingView[], parts: Parts, text: (one: FindingView) => string) => {
  const key = `drawer ${title}`;
  const isOpened = parts.screen.opened.has(key);
  if (findings.length === 0) return null;
  return band(
    [title, h("span", { class: name("number") }, ` ${findings.length}`)],
    null,
    [
      button(isOpened ? "Hide" : "Show", {
        onClick: () => parts.act.toggle(key),
        look: "soft",
        label: `${isOpened ? "Hide" : "Show"} what is ${title.toLowerCase()}`,
      }),
      isOpened &&
        h(
          "ul",
          { class: name("rows") },
          findings.map((finding) =>
            h(
              "li",
              { key: finding.id, class: name("row", `row-${stateOf(finding)}`) },
              h(
                "div",
                { class: name("line") },
                h("span", { class: name("no-tick") }),
                tile(finding.company),
                h(
                  "div",
                  { class: name("main") },
                  h(
                    "span",
                    { class: name("company") },
                    h(
                      "bdi",
                      { class: name("ink"), title: finding.company },
                      h("span", { class: name("cut") }, finding.company),
                      pen(finding.id),
                    ),
                  ),
                  h("span", { class: name("say"), dir: "auto" }, text(finding)),
                ),
                h("span", { class: name("cost") }, cost(finding)),
                h(
                  "span",
                  { class: name("tools") },
                  finding.status === "dismissed" &&
                    button("Put back", {
                      onClick: () => parts.act.restore(finding),
                      look: "soft",
                      label: `Put ${finding.company} back on the list`,
                    }),
                ),
              ),
            ),
          ),
        ),
    ],
    { key, class: name("band", "drawer") },
  );
};

const chosenBar = (chosen: FindingView[], { act }: Parts) => {
  const { sums } = yearlyOf(chosen);
  return h(
    "div",
    { class: name("bar"), key: "bar" },
    h("p", null, h("strong", null, `${chosen.length} chosen`), sums.length > 0 && `, ${moneys(sums)} a year`),
    button("Clear", { onClick: () => act.choose([...chosen.map(({ id }) => id)], false), look: "quiet" }),
    button(askWords(chosen).one, { onClick: () => act.review(chosen), look: "main" }),
  );
};

export const listView = (parts: Parts) => {
  const { screen, overview, act, now } = parts;
  const { findings, steps, searches, jobs } = overview;
  const listed = arrange(screen.order, onList(findings, screen.seenOpen, now));
  const choosable = listed.filter(canChoose);
  const chosen = choosable.filter(({ id }) => screen.chosen.has(id));
  const gone = findings.filter(({ status }) => status === "gone");
  const removals = removed(findings).length;
  const cost = yearlyOf(listed.filter(({ kind, status }) => kind === "subscription" && status === "open"));
  const saved = yearlyOf(cancelled(findings));
  const underWay = listed.filter((finding) => ["waiting", "running"].includes(stateOf(finding))).length;
  const { allowed, blocked } = tally(jobs);
  return [
    h(
      "header",
      { key: "head", class: name("head") },
      h(
        "div",
        null,
        h(
          "h1",
          { class: name("headline"), tabIndex: -1 },
          headline({
            open: choosable.length,
            underWay,
            steps: steps.length,
            gone: removals,
            searching: searches.some(isSearching),
            searches: searches.filter(({ approved }) => approved).length,
          }),
        ),
        h(
          "p",
          { class: name("lead") },
          choosable.length === 0 && steps.length === 0 && searches.some(({ approved }) => approved)
            ? "DeClawter looks again every day and tells you here."
            : "Choose what DeClawter does for you. Nothing happens before your yes.",
        ),
      ),
    ),
    figures([
      cost.sums.length > 0 && figure("Subscriptions here", `${moneys(cost.sums)} a year`),
      saved.sums.length > 0 && figure("Already cancelled", `${moneys(saved.sums)} a year`),
      removals > 0 && figure("Gone so far", tallyMarks(removals, screen.goneBefore)),
      allowed + blocked > 0 &&
        figure(
          "Requests",
          countWords(jobs),
          button("See all", { onClick: () => act.show("record"), look: "soft" }),
        ),
    ]),
    steps.length > 0 &&
      band(
        "Only you can do these",
        h("p", null, "Each one needs a code, a password or a word that only you can give."),
        h(
          "ul",
          { class: name("rows") },
          steps.map((step) => stepRow(step, parts)),
        ),
        { key: "steps", id: "declawter-your-part", tabIndex: -1 },
      ),
    sectionsOf(searches, listed).map((section) => sectionView(section, parts)),
    drawer(
      "Set aside",
      findings.filter(({ status }) => status === "dismissed"),
      parts,
      ({ title }) => title,
    ),
    drawer(
      "Gone",
      gone.filter(({ id }) => !screen.seenOpen.has(id)),
      parts,
      (finding) => `${rowText(finding)}${finding.job?.endedAt ? `, ${when(finding.job.endedAt, now)}` : ""}`,
    ),
    chosen.length > 0 && chosenBar(chosen, parts),
  ];
};
