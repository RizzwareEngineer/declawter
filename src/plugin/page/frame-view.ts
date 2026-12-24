import { h } from "preact";
import { button, name } from "./parts.ts";
import type { Acts, Screen } from "./screen.ts";
import { when } from "./words.ts";

export const nav = (screen: Screen, act: Acts) => {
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

export const notice = (screen: Screen, act: Acts) => {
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
