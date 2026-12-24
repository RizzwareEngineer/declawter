import { h } from "preact";
import type { JobView } from "../contract.ts";
import { band, button, name } from "./parts.ts";
import { type JobRecord, type Place, recordOf, sealsOf, tally } from "./record.ts";
import type { Parts } from "./screen.ts";
import { clock, count, when } from "./words.ts";

const mostJobs = 20;

export const shownJobs = ({ screen, overview }: Pick<Parts, "screen" | "overview">) =>
  overview.jobs.slice(0, screen.opened.has("all jobs") ? undefined : mostJobs);

const statusWords = {
  waiting: "Waiting for its turn",
  running: "Working on it now",
  "needs-person": "Needs you",
  done: "Done",
  failed: "Did not work",
};

const placeRow = ({ host, verdict, reason, count: requests }: Place) =>
  h(
    "li",
    { key: `${host} ${verdict} ${reason}`, class: name("place", `place-${verdict}`) },
    h("span", { class: name("host") }, host),
    h("span", { class: name("path"), "aria-hidden": true }),
    h(
      "span",
      { class: name("verdict") },
      h("b", null, verdict === "blocked" ? "Blocked" : "Let through"),
      requests > 1 && ` ${requests} times`,
      reason && h("small", null, reason),
    ),
  );

const picture = ({ job }: JobRecord, { screen, act }: Parts) => {
  const { status, text } = screen.pictures.get(job.id) ?? {};
  if (status === "shown")
    return h("img", {
      class: name("picture"),
      src: `data:image/png;base64,${text}`,
      alt: `The last page of the job: ${job.title}`,
    });
  if (status === "failed") return h("p", { class: name("warning"), role: "alert" }, text);
  return button(status === "loading" ? "Getting the picture" : "Show the last page it saw", {
    onClick: () => act.showPicture(job.id),
    disabled: status === "loading",
  });
};

const requestList = ({ requests }: JobRecord) =>
  h(
    "ol",
    { class: name("requests"), tabIndex: 0, "aria-label": "Every request" },
    requests.map(({ at, method, target, verdict }, index) =>
      h(
        "li",
        { key: index, class: name(`request-${verdict}`) },
        h("time", null, clock(at)),
        h("span", null, method),
        h("span", { class: name("target") }, target),
        h("span", null, verdict === "blocked" ? "Blocked" : ""),
      ),
    ),
  );

const partMissing = "Part of the record is missing";

const emptyWords = ({ allowed, blocked, endedAt }: JobView) => {
  if (allowed + blocked > 0) return "Reading its requests.";
  return endedAt === undefined
    ? "Its requests show up here when it ends."
    : "It sent nothing that is on record.";
};

const jobView = (record: JobRecord, parts: Parts) => {
  const { screen, act, now } = parts;
  const { job, places, requests } = record;
  const { allowed, blocked, partRecord } = job;
  const key = `requests ${job.id}`;
  const isOpened = screen.opened.has(key);
  return band(
    [when(job.createdAt, now).replace(/^(on )?./, (start) => start.slice(-1).toUpperCase())],
    [
      h("p", { key: "yes" }, job.findingId ? "You said yes to this" : "A daily search that you turned on"),
      sealsOf(job).map(({ good, text }) =>
        h("p", { key: text, class: name("seal", !good && "seal-open") }, text),
      ),
    ],
    [
      h("h3", { key: "title", class: name("company"), dir: "auto" }, job.title),
      h(
        "p",
        { key: "status", class: name("outcome", `outcome-${job.status}`) },
        h("b", null, statusWords[job.status]),
        job.summary && h("span", { dir: "auto" }, `. ${job.summary}`),
      ),
      places.length > 0
        ? h("ul", { key: "places", class: name("places") }, places.map(placeRow))
        : (allowed + blocked > 0 || !partRecord) &&
          h("p", { key: "none", class: name("empty") }, emptyWords(job)),
      partRecord && h("p", { key: "part", class: name("warning") }, `${partMissing}.`),
      h(
        "div",
        { key: "more", class: name("actions") },
        requests.length > 0 &&
          button(isOpened ? "Hide the requests" : `Show ${count(requests.length, "request")}`, {
            onClick: () => act.toggle(key),
          }),
        job.hasPicture && picture(record, parts),
      ),
      isOpened && requestList(record),
    ],
    { key: job.id },
  );
};

export const recordView = (parts: Parts) => {
  const { screen, overview, act } = parts;
  const { jobs } = overview;
  const { allowed, blocked } = tally(jobs);
  const shown = shownJobs(parts);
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
          allowed + blocked === 0
            ? jobs.some(({ partRecord }) => partRecord)
              ? `${partMissing}.`
              : "Nothing sent so far."
            : [
                `${allowed.toLocaleString("en-US")} allowed, `,
                h("span", { class: name("accent") }, `${blocked.toLocaleString("en-US")} blocked.`),
              ],
        ),
        h(
          "p",
          { class: name("lead") },
          "Each job runs in its own closed box on this computer. Your yes opens only the places it named, and OpenShell checks that before the job starts. Every other request stops at the wall.",
        ),
      ),
    ),
    shown.map((job) => jobView(recordOf(job, screen.requests.get(job.id)?.entries ?? []), parts)),
    jobs.length === 0 &&
      h("p", { key: "empty", class: name("empty") }, "Each job shows up here with all that it sent."),
    jobs.length > shown.length &&
      button(`Show ${jobs.length - shown.length} older jobs`, { onClick: () => act.toggle("all jobs") }),
  ];
};
