import { type ComponentChildren, h } from "preact";
import { safeLink } from "../../core/common.ts";
import type { FindingView } from "../contract.ts";
import { canChoose, readFacts, standing, stateOf } from "./list.ts";
import { button, name, pen, planBlock, tick, tile } from "./parts.ts";
import type { Parts } from "./screen.ts";
import { askWords, keepWords, linkWords, marksOf, money, rowText, when } from "./words.ts";

const link = (href: string, text: string) =>
  h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);

const marks = (finding: FindingView, now: number) =>
  marksOf(finding, now).map((mark) => h("b", { key: mark, class: name("mark") }, `${mark}. `));

const more = (finding: FindingView, { overview, act, now }: Parts) => {
  const facts = readFacts(finding.facts);
  const casePage = safeLink(facts.caseUrl);
  const list = (label: string, items: ComponentChildren[]) =>
    items.length > 0 &&
    h(
      "div",
      { class: name("fact") },
      h("dt", null, label),
      h(
        "dd",
        null,
        items.map((item, index) => h("div", { key: index, dir: "auto" }, item)),
      ),
    );
  return h(
    "div",
    { class: name("more"), id: `declawter-more-${finding.id}` },
    !canChoose(finding) && h("p", { class: name("whole"), dir: "auto" }, finding.title),
    h(
      "dl",
      { class: name("facts") },
      list(
        "Your mail",
        facts.proof.map(({ subject, at }) => `${subject}, ${when(at, now)}`),
      ),
      list("Last subjects", facts.subjects),
      facts.notes.map(({ label, text }) => list(label, [text])),
      list("Listed on", facts.sources.length > 0 ? [facts.sources.join(", ")] : []),
      list("The case", casePage ? [link(casePage, linkWords(casePage))] : []),
    ),
    facts.complaint && h("pre", { class: name("complaint"), dir: "auto" }, facts.complaint),
    facts.letter && [
      h("h4", { class: name("small-title") }, "The email that each of them gets"),
      h("pre", { class: name("complaint"), dir: "auto" }, facts.letter),
      h("h4", { class: name("small-title") }, "Who gets it"),
      h(
        "ul",
        { class: name("brokers"), tabIndex: 0 },
        facts.brokers.map((broker) => h("li", { key: broker }, broker)),
      ),
    ],
    h("h4", { class: name("small-title") }, "If you say yes"),
    planBlock(finding.plan, overview.knownDetails),
    canChoose(finding) &&
      h(
        "div",
        { class: name("actions") },
        button(askWords([finding]).one, { onClick: () => act.review([finding]) }),
        button(keepWords(finding).whole, { onClick: () => act.dismiss(finding), look: "quiet" }),
      ),
  );
};

export const cost = (finding: FindingView) => {
  const { yearly, currency } = readFacts(finding.facts);
  if (yearly === undefined || !currency) return null;
  return [money({ amount: yearly, currency }), h("small", null, " a year")];
};

export const row = (finding: FindingView, parts: Parts) => {
  const { screen, act, now } = parts;
  const { id, company } = finding;
  const state = stateOf(finding);
  const refusal = standing(screen.refusals.get(id), finding);
  const isOpened = screen.opened.has(id);
  const isChosen = screen.chosen.has(id) && canChoose(finding);
  const isOpen = state === "open" || state === "failed";
  const { complaint, question } = readFacts(finding.facts);
  const inputId = `declawter-row-${id}`;
  return h(
    "li",
    {
      key: id,
      id: `declawter-item-${id}`,
      "data-row": id,
      tabIndex: -1,
      class: name("row", `row-${state}`, isChosen && "row-chosen", refusal && isOpen && "row-refused"),
    },
    h(
      "div",
      { class: name("line") },
      isOpen
        ? tick({ id: inputId, checked: isChosen, onChange: (checked) => act.choose([id], checked) })
        : h("span", { class: name("no-tick"), "aria-hidden": true }),
      tile(company),
      h(
        "div",
        { class: name("main") },
        h(
          isOpen ? "label" : "span",
          { class: name("company"), ...(isOpen ? { for: inputId } : {}) },
          h(
            "bdi",
            { class: name("ink"), title: company },
            h("span", { class: name("cut") }, company),
            pen(id),
          ),
        ),
        isOpen && question && !refusal && h("span", { class: name("ask"), dir: "auto" }, question),
        h(
          "span",
          { class: name("say") },
          h(
            "span",
            { class: name("text"), dir: "auto" },
            isOpen && marks(finding, now),
            rowText(finding, refusal),
          ),
          state === "failed" &&
            button("Try again", {
              onClick: () => act.review([finding]),
              look: "quiet",
              label: `Try again for ${company}`,
            }),
          isOpen &&
            complaint &&
            button("Copy the complaint", { onClick: () => act.copy(complaint), look: "quiet" }),
          state === "needs-person" &&
            button("Show me", {
              onClick: () => act.goTo("declawter-your-part"),
              look: "quiet",
              label: `Show what only you can do for ${company}`,
            }),
        ),
      ),
      h("span", { class: name("cost") }, cost(finding)),
      h(
        "span",
        { class: name("tools") },
        isOpen &&
          button(keepWords(finding).short, {
            onClick: () => act.dismiss(finding),
            look: "soft",
            label: keepWords(finding).label,
          }),
        state !== "gone" &&
          h(
            "button",
            {
              type: "button",
              class: name("turn"),
              "aria-expanded": isOpened,
              "aria-controls": `declawter-more-${id}`,
              "aria-label": `More about ${company}`,
              onClick: () => act.toggle(id),
            },
            h("svg", { viewBox: "0 0 16 16", "aria-hidden": true }, h("path", { d: "M3.5 6 8 10.5 12.5 6" })),
          ),
      ),
    ),
    isOpened && state !== "gone" && more(finding, parts),
  );
};
