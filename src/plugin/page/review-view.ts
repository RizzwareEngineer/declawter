import { h } from "preact";
import type { DetailName } from "../../core/types.ts";
import type { PlanView } from "../contract.ts";
import type { Facts } from "./list.ts";
import { button, letterBlock, name, planBlock, tick } from "./parts.ts";
import { reachWords } from "./words.ts";

export type Review = {
  title: string;
  items: { id: string; company: string; plan: PlanView; facts?: Facts }[];
  confirmed: ReadonlySet<string>;
  known: DetailName[];
  problem: string;
  busy: boolean;
  yes: (ready: number) => string;
  onConfirm: (id: string, confirmed: boolean) => void;
  onYes: () => void;
  onClose: () => void;
};

export const reviewView = (review: Review) => {
  const { title, items, confirmed, known, problem, busy, yes, onConfirm, onYes, onClose } = review;
  const left = items.filter(({ id, plan }) => plan.confirm && !confirmed.has(id));
  const ready = items.length - left.length;
  const visits = items.some(({ plan }) => plan.opens.some(({ type }) => type.endsWith("-site")));
  return h(
    "div",
    { class: name("review") },
    h("h2", { class: name("review-title"), tabIndex: -1, autofocus: true }, title),
    h(
      "p",
      { class: name("lead") },
      reachWords(items.map(({ plan }) => plan)),
      " Everything else stays blocked, and each place closes again when its job ends.",
    ),
    visits &&
      known.length === 0 &&
      h(
        "p",
        { class: name("warning") },
        "You have not filled in any details. DeClawter visits no site until you do, because it can't guard what it doesn't know. Find them under Your details.",
      ),
    h(
      "ul",
      { class: name("rows"), tabIndex: 0, "aria-label": "What will happen" },
      items.map(({ id, company, plan, facts }) =>
        h(
          "li",
          { key: id, class: name("review-item", plan.confirm && !confirmed.has(id) && "review-left") },
          h("h3", { class: name("company"), dir: "auto" }, company),
          h("p", { class: name("plan-title"), dir: "auto" }, plan.title),
          facts && letterBlock(facts),
          planBlock(plan, known),
          facts?.question && h("p", { class: name("ask"), dir: "auto" }, facts.question),
          plan.confirm &&
            h(
              "label",
              { class: name("confirm") },
              tick({ checked: confirmed.has(id), onChange: (checked) => onConfirm(id, checked) }),
              h("span", null, `This is true: ${plan.confirm}`),
            ),
        ),
      ),
    ),
    h(
      "footer",
      { class: name("review-end") },
      h(
        "p",
        { role: "status" },
        problem ||
          (left.length > 0 &&
            (left.length === 1
              ? "1 stays on the list until you tick its box."
              : `${left.length} stay on the list until you tick their boxes.`)),
      ),
      button("Not now", { onClick: onClose, look: "quiet" }),
      button(busy ? "One moment" : yes(ready), {
        onClick: onYes,
        look: "main",
        disabled: busy || ready === 0,
      }),
    ),
  );
};
