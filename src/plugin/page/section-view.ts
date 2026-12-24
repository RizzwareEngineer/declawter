import { h } from "preact";
import { canChoose, isSearching, type Section, yearlyOf } from "./list.ts";
import { band, button, name, tick } from "./parts.ts";
import { row } from "./row-view.ts";
import type { Parts } from "./screen.ts";
import { emptyWords, moneys, searchWords } from "./words.ts";

const mostRows = 12;

const searchButton = ({ kind, title, search }: Section, { screen, act }: Parts) => {
  if (!search || isSearching(search) || screen.busy.has(`search ${kind}`)) return null;
  return search.approved
    ? button("Search again", {
        onClick: () => act.search(kind),
        look: "soft",
        label: `Search again for ${title}`,
      })
    : button("Turn on", {
        onClick: () => act.reviewSearch(kind, title, search.plan),
        look: "soft",
        label: `Turn on the search for ${title}`,
      });
};

const letterSlot = ({ screen, act }: Parts) => {
  const { status, message, url } = screen.letter;
  const isReading = status === "reading";
  const picker = (text: string, camera: boolean) =>
    h(
      "label",
      { class: name("button", "button-plain", "file", camera && "camera") },
      text,
      h("input", {
        type: "file",
        accept: "image/*",
        disabled: isReading,
        ...(camera ? { capture: "environment" } : {}),
        onChange: (event: Event) => {
          const input = event.currentTarget as HTMLInputElement;
          act.addLetter(input.files?.[0]);
          input.value = "";
        },
      }),
    );
  return h(
    "div",
    { class: name("letter", isReading && "letter-reading"), "aria-busy": isReading },
    url && h("img", { src: url, alt: "Your photo of the letter" }),
    h(
      "div",
      null,
      h("p", { class: name("company") }, isReading ? "Reading your letter" : "Got a letter you don't want?"),
      h(
        "p",
        { role: status === "failed" ? "alert" : undefined, class: name(status === "failed" && "warning") },
        status === "idle"
          ? "Drop a photo of it here. Claude reads who sent it, and it joins the list."
          : message,
      ),
      !isReading &&
        h("div", { class: name("actions") }, picker("Take a photo", true), picker("Choose a photo", false)),
    ),
  );
};

const margin = (section: Section, parts: Parts) => {
  const { kind, title, findings, search } = section;
  const { screen, act, now } = parts;
  const choosable = findings.filter(canChoose);
  const chosen = choosable.filter(({ id }) => screen.chosen.has(id));
  const { sums, without } = yearlyOf(findings.filter(({ status }) => status === "open"));
  const all = choosable.map(({ id }) => id);
  return [
    sums.length > 0 &&
      h(
        "p",
        { key: "sum" },
        `${moneys(sums)} a year`,
        without > 0 && h("span", null, `, and ${without} without a yearly price`),
      ),
    kind !== "settlement" &&
      choosable.length > 1 &&
      h(
        "label",
        { key: "all", class: name("all") },
        tick({
          checked: chosen.length === all.length,
          mixed: chosen.length > 0 && chosen.length < all.length,
          onChange: (checked) => act.choose(all, checked),
        }),
        `Select all ${all.length}`,
        h("span", { class: name("hidden") }, ` in ${title}`),
      ),
    search && h("p", { key: "search", class: name("searched") }, searchWords(search, now)),
    searchButton(section, parts),
  ];
};

export const sectionView = (section: Section, parts: Parts) => {
  const { kind, title, findings } = section;
  const { screen, act, now } = parts;
  const isEmpty = findings.length === 0;
  const showsAll = screen.opened.has(kind);
  const isLong = findings.length > mostRows + 3;
  const shown = isLong && !showsAll ? findings.slice(0, mostRows) : findings;
  const isPostal = kind === "postal";
  const open = findings.filter(({ status }) => status === "open").length;
  const drop = (event: DragEvent) => {
    event.preventDefault();
    if (event.type === "drop") act.addLetter(event.dataTransfer?.files[0]);
  };
  return band(
    [title, open > 0 && h("span", { class: name("number") }, ` ${open}`)],
    isEmpty ? null : margin(section, parts),
    [
      !isEmpty
        ? h(
            "ul",
            { key: "rows", class: name("rows") },
            shown.map((finding) => row(finding, parts)),
          )
        : h(
            "p",
            { key: "empty", class: name("empty") },
            h("span", null, section.search ? emptyWords(section.search, now) : "Nothing here."),
            searchButton(section, parts),
          ),
      isLong &&
        button(showsAll ? "Show fewer" : `Show ${findings.length - mostRows} more`, {
          onClick: () => act.toggle(kind),
          look: "quiet",
        }),
      isPostal && letterSlot(parts),
    ],
    {
      key: kind,
      class: name("band", isEmpty && "band-quiet"),
      ...(isPostal ? { onDrop: drop, onDragOver: drop } : {}),
    },
  );
};
