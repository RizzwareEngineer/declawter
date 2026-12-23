import { type ComponentChildren, h } from "preact";
import type { DetailName } from "../../core/types.ts";
import type { PlanView } from "../contract.ts";
import { planWords, startWords } from "./words.ts";

export const name = (...names: (string | false | undefined)[]) =>
  names
    .filter(Boolean)
    .map((part) => `declawter-${part}`)
    .join(" ");

type ButtonProps = {
  onClick: (event: MouseEvent) => void;
  look?: "main" | "plain" | "soft" | "quiet";
  disabled?: boolean;
  label?: string;
  id?: string;
};

export const button = (
  text: ComponentChildren,
  { onClick, look = "plain", disabled = false, label, id }: ButtonProps,
) =>
  h(
    "button",
    {
      type: "button",
      class: name("button", `button-${look}`),
      disabled,
      onClick,
      ...(label ? { "aria-label": label } : {}),
      ...(id ? { id } : {}),
    },
    text,
  );

export const tick = (props: {
  checked?: boolean;
  mixed?: boolean;
  label?: string;
  name?: string;
  value?: string;
  id?: string;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
}) => {
  const { checked, mixed = false, label, onChange, ...rest } = props;
  return h("input", {
    type: "checkbox",
    class: name("tick"),
    ...rest,
    ...(checked === undefined ? {} : { checked }),
    ...(label ? { "aria-label": label } : {}),
    indeterminate: mixed,
    ...(onChange
      ? { onChange: (event: Event) => onChange((event.currentTarget as HTMLInputElement).checked) }
      : {}),
  });
};

export const tile = (company: string) =>
  h(
    "span",
    { class: name("tile"), "aria-hidden": true },
    /[\p{L}\p{N}]/u.exec(company)?.[0].toUpperCase() ?? "?",
  );

const strokes = [
  "M1 7C18 3 41 8 63 5S90 3 99 6",
  "M1 4C24 8 46 3 68 6S92 7 99 3",
  "M1 6C30 5 52 8 74 4S94 4 99 5",
];

export const pen = (seed: string) => {
  const sum = [...seed].reduce((total, letter) => total + (letter.codePointAt(0) ?? 0), 0);
  return h(
    "svg",
    { class: name("pen"), viewBox: "0 0 100 10", preserveAspectRatio: "none", "aria-hidden": true },
    h("path", { d: strokes[sum % strokes.length] }),
  );
};

export const band = (
  title: ComponentChildren,
  margin: ComponentChildren,
  body: ComponentChildren,
  extra: Record<string, unknown> = {},
) =>
  h(
    "section",
    { class: name("band"), ...extra },
    h("div", { class: name("margin") }, h("h2", { class: name("title") }, title), margin),
    h("div", { class: name("body") }, body),
  );

const letterBlock = ({ letter, to = [] }: PlanView["opens"][number]) =>
  letter && [
    h("h4", { class: name("small-title") }, "The email that each of them gets"),
    h("pre", { class: name("complaint"), dir: "auto" }, letter),
    h("h4", { class: name("small-title") }, "Who gets it"),
    h(
      "ul",
      { class: name("brokers"), tabIndex: 0, "aria-label": "Who gets it" },
      to.map((recipient) => h("li", { key: recipient }, recipient)),
    ),
  ];

export const planBlock = (plan: PlanView, known: DetailName[]) => {
  const { opens, sends, login, missing } = planWords(plan, known);
  const start = startWords(plan);
  const line = (label: string, content: ComponentChildren) =>
    h("div", { class: name("fact") }, h("dt", null, label), h("dd", null, content));
  return h(
    "div",
    { class: name("plan") },
    h(
      "ol",
      { class: name("steps") },
      plan.steps.map((step, index) => h("li", { key: index, dir: "auto" }, step)),
    ),
    plan.opens.map(letterBlock),
    h(
      "dl",
      { class: name("facts") },
      line(
        "Opens",
        opens.map((text, index) => h("div", { key: index }, text)),
      ),
      start && line("Starts at", start),
      line("Sends", sends),
      line("Login", login),
    ),
    missing && h("p", { class: name("warning") }, missing),
  );
};
