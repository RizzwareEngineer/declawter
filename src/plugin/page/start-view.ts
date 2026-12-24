import { h } from "preact";
import { type DetailName, type Details, detailNames, type Kind } from "../../core/types.ts";
import type { SearchView } from "../contract.ts";
import { band, button, name, pen, planBlock, tick } from "./parts.ts";
import type { Parts } from "./screen.ts";

type Field = { name: DetailName; label: string; type?: string; autocomplete: string; second?: string };
const fields: Field[] = [
  { name: "full name", label: "Full name", autocomplete: "name" },
  { name: "birth date", label: "Birth date", type: "date", autocomplete: "bday" },
  {
    name: "email",
    label: "Email",
    type: "email",
    autocomplete: "email",
    second: "Another email, if you use two",
  },
  { name: "phone", label: "Phone", type: "tel", autocomplete: "tel" },
  { name: "street address", label: "Street and number", autocomplete: "street-address" },
  { name: "city", label: "City", autocomplete: "address-level2" },
  { name: "state", label: "State", autocomplete: "address-level1" },
  { name: "zip code", label: "Zip code", autocomplete: "postal-code" },
];

export const detailsIn = (form: FormData): Details =>
  Object.fromEntries(
    detailNames.flatMap((detail) => {
      const values = form.getAll(detail).map((value) => (typeof value === "string" ? value.trim() : ""));
      return values.some(Boolean) ? [[detail, values]] : [];
    }),
  );

const input = ({ name: detail, type = "text", autocomplete }: Field, label: string, isKnown: boolean) =>
  h(
    "label",
    { class: name("field", `field-${detail.replace(" ", "-")}`) },
    h("span", null, label),
    h("input", {
      name: detail,
      type,
      autocomplete,
      maxLength: 200,
      ...(type === "date" ? { min: "1900-01-01", max: new Date().toISOString().slice(0, 10) } : {}),
      placeholder: isKnown ? "Saved. Type to replace it" : "",
    }),
  );

export const detailFields = (known: DetailName[]) =>
  h(
    "div",
    { class: name("fields") },
    fields.flatMap((field) => [
      input(
        field,
        known.includes(field.name) && field.type === "date" ? `${field.label} (saved)` : field.label,
        known.includes(field.name),
      ),
      ...(field.second ? [input(field, field.second, false)] : []),
    ]),
  );

export const whyDetails = (known: DetailName[]) => [
  "DeClawter checks everything that leaves for a site. It stops a detail that you did not approve, but only if it knows the detail.",
  "They stay in one file on this computer and are never shown again.",
  known.length > 0
    ? "Leave a field empty to keep what is saved."
    : "Each one may stay empty, but not all: DeClawter visits no site before it knows one of them.",
];

const searchChoice = ({ kind, title, plan }: SearchView, known: DetailName[]) =>
  h(
    "li",
    { key: kind, class: name("choice") },
    tick({ name: "search", value: kind, id: `declawter-search-${kind}` }),
    h(
      "div",
      null,
      h("label", { class: name("company"), for: `declawter-search-${kind}` }, title),
      planBlock(plan, known),
      plan.confirm &&
        h(
          "label",
          { class: name("confirm") },
          tick({ name: "confirm", value: kind }),
          h("span", null, `This is true: ${plan.confirm}`),
        ),
    ),
  );

const chooseAll = (event: MouseEvent) => {
  const form = (event.currentTarget as HTMLElement).closest("form");
  for (const box of form?.querySelectorAll<HTMLInputElement>("input[name=search]") ?? []) box.checked = true;
};

export const startView = ({ screen, overview, act }: Parts) => {
  const { searches, knownDetails } = overview;
  const isBusy = screen.busy.has("start");
  const onSubmit = (event: Event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    act.start(detailsIn(form), form.getAll("search") as Kind[], new Set(form.getAll("confirm") as Kind[]));
  };
  return h(
    "form",
    { class: name("start"), onSubmit },
    h(
      "header",
      { class: name("head") },
      h(
        "h1",
        { class: name("headline"), tabIndex: -1 },
        "Live with less ",
        h("span", { class: name("ink", "struck") }, "clutter", pen("a")),
        ".",
      ),
    ),
    h(
      "p",
      { class: name("lead") },
      "DeClawter finds what clutters your days and puts it in one list. You cross off what you don't want. Nothing happens before your yes.",
    ),
    band(
      "What should it look for?",
      [
        h("p", { key: "why" }, "Each search runs once a day. Below each one is all that it does."),
        h("p", { key: "all" }, button("Choose all", { onClick: chooseAll, look: "quiet" })),
      ],
      h(
        "ul",
        { class: name("rows") },
        searches.map((search) => searchChoice(search, knownDetails)),
      ),
    ),
    band(
      "What must not leak?",
      whyDetails(knownDetails).map((text) => h("p", { key: text }, text)),
      detailFields(knownDetails),
    ),
    band(
      "",
      null,
      h(
        "div",
        { class: name("actions") },
        h(
          "button",
          { type: "submit", class: name("button", "button-main", "button-large"), disabled: isBusy },
          isBusy ? "Starting" : "Start the chosen searches",
        ),
        button("Skip for now", { onClick: act.skipStart, look: "quiet" }),
      ),
    ),
  );
};
