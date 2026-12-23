import { type ComponentChildren, h } from "preact";
import { safeLink } from "../../core/common.ts";
import type { FindingView, StepView } from "../contract.ts";
import {
  arrange,
  canChoose,
  cancelled,
  isSearching,
  onList,
  readFacts,
  removed,
  type Section,
  sectionsOf,
  standing,
  stateOf,
  yearlyOf,
} from "./list.ts";
import { band, button, name, pen, planBlock, tick } from "./parts.ts";
import { countWords } from "./record.ts";
import type { Parts } from "./screen.ts";
import {
  askWords,
  emptyWords,
  headline,
  linkWords,
  marksOf,
  money,
  moneys,
  rowText,
  searchWords,
  when,
} from "./words.ts";

const mostRows = 12;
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
    h("p", null, h("strong", null, gone.toLocaleString("en-US")), " gone so far"),
  );
};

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
    h(
      "p",
      { class: name("whole"), dir: "auto" },
      marks(finding, now),
      h("bdi", null, finding.company),
      ": ",
      finding.title,
    ),
    h(
      "dl",
      { class: name("facts") },
      list(
        "Your mail",
        facts.proof.map(({ subject, at }) => `${subject}, ${when(at, now)}`),
      ),
      list("Last subjects", facts.subjects),
      facts.notes.map(({ label, text }) => list(label, [text])),
      list("The case", casePage ? [link(casePage, linkWords(casePage))] : []),
    ),
    facts.complaint && h("pre", { class: name("complaint"), dir: "auto" }, facts.complaint),
    h("h4", { class: name("small-title") }, "If you say yes"),
    planBlock(finding.plan, overview.knownDetails),
    canChoose(finding) &&
      h(
        "div",
        { class: name("actions") },
        button(askWords([finding]).one, { onClick: () => act.review([finding]) }),
        button("Keep it", { onClick: () => act.dismiss(finding), look: "quiet" }),
      ),
  );
};

const cost = (finding: FindingView) => {
  const { yearly, currency } = readFacts(finding.facts);
  if (yearly === undefined || !currency) return null;
  return [money({ amount: yearly, currency }), h("small", null, " a year")];
};

const row = (finding: FindingView, parts: Parts) => {
  const { screen, act, now } = parts;
  const { id, company } = finding;
  const state = stateOf(finding);
  const refusal = standing(screen.refusals.get(id), finding);
  const isOpened = screen.opened.has(id);
  const isChosen = screen.chosen.has(id) && canChoose(finding);
  const isOpen = state === "open" || state === "failed";
  const { complaint } = readFacts(finding.facts);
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
      h(
        isOpen ? "label" : "span",
        { class: name("company"), ...(isOpen ? { for: inputId } : {}) },
        h("bdi", { class: name("ink"), title: company }, h("span", { class: name("cut") }, company), pen(id)),
      ),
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
      h("span", { class: name("cost") }, cost(finding)),
      h(
        "span",
        { class: name("tools") },
        isOpen &&
          button("Keep", {
            onClick: () => act.dismiss(finding),
            look: "quiet",
            label: `Keep ${company}`,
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

const searchButton = ({ kind, title, search }: Section, { screen, act }: Parts) => {
  if (!search || isSearching(search) || screen.busy.has(`search ${kind}`)) return null;
  return search.approved
    ? button("Search again", {
        onClick: () => act.search(kind),
        look: "quiet",
        label: `Search again for ${title}`,
      })
    : button("Turn on", {
        onClick: () => act.reviewSearch(kind, title, search.plan),
        look: "quiet",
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
  const { title, findings, search } = section;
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
    search && h("p", { key: "search" }, searchWords(search, now), " ", searchButton(section, parts)),
  ];
};

const sectionView = (section: Section, parts: Parts) => {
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
            section.search ? emptyWords(section.search, now) : "Nothing here.",
            " ",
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
        look: "quiet",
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
                h("span", { class: name("cost") }, cost(finding)),
                h(
                  "span",
                  { class: name("tools") },
                  finding.status === "dismissed" &&
                    button("Put back", {
                      onClick: () => parts.act.restore(finding),
                      look: "quiet",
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
          cost.sums.length > 0 && [
            "The subscriptions here come to ",
            h("strong", null, `${moneys(cost.sums)} a year`),
            ". ",
          ],
          saved.sums.length > 0 && [
            "You have already cancelled ",
            h("strong", null, `${moneys(saved.sums)} a year`),
            ". ",
          ],
          choosable.length === 0 &&
            steps.length === 0 &&
            searches.some(({ approved }) => approved) &&
            "DeClawter looks again every day and tells you here. ",
          jobs.some(({ allowed, blocked }) => allowed + blocked > 0) &&
            button(`See what it sent: ${countWords(jobs)}`, {
              onClick: () => act.show("record"),
              look: "quiet",
            }),
        ),
      ),
      removals > 0 && tallyMarks(removals, screen.goneBefore),
    ),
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
      "Kept",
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
