import { inBatches } from "../core/common.ts";
import type { Feature, Search, Work } from "../core/feature.ts";
import { readMail } from "../core/mail.ts";
import type { Login } from "../core/types.ts";
import type { TestPlaces } from "../openshell/policy.ts";
import { check, isListed, joinPayments, keysOfOthers, oneForEachKey } from "./subscriptions/check.ts";
import { toFound } from "./subscriptions/finding.ts";
import { ask } from "./subscriptions/question.ts";
import { remove } from "./subscriptions/removal.ts";
import { groupBySender, isPassedOn } from "./subscriptions/senders.ts";
import { isOver } from "./subscriptions/subscription.ts";

const search = `newer_than:400d -in:sent -in:drafts -in:chats {${[
  "subject:receipt",
  "subject:invoice",
  "subject:payment",
  "subject:subscription",
  "subject:membership",
  "subject:renewal",
  "subject:renews",
  "subject:renewed",
  "subject:trial",
  "subject:cancelled",
  "subject:canceled",
  "subject:cancellation",
  '"price change"',
  '"price increase"',
  '"your subscription"',
  '"your membership"',
  '"free trial"',
  '"next billing date"',
  '"automatically renew"',
].join(" ")}}`;
const mostMessages = 400;
const sendersAtOnce = 4;

type Parts = { logins: () => Login[] | Promise<Login[]>; test?: TestPlaces; now?: () => number };

const find = async (work: Work, { logins, test, now = Date.now }: Parts): Promise<Search> => {
  const { messages, more } = await readMail(work, { search, most: mostMessages, body: true });
  const senders = groupBySender(messages.filter((message) => !isPassedOn(message)));
  const answers = (
    await Promise.all(inBatches(senders, sendersAtOnce).map((batch) => ask(work, batch)))
  ).flat();
  const saved = await logins();
  const subscriptions = answers.flatMap(({ sender, services }) =>
    oneForEachKey(services.flatMap((service) => check(sender, service, services, saved, test))),
  );
  const joined = joinPayments(subscriptions);
  const listed = joined.filter(isListed);
  const kept = new Set(listed.map(({ key }) => key));
  const time = now();
  const unclear = answers.flatMap(({ sender, services }) =>
    services.filter(
      (said) => said.kind === "paid" && check(sender, said, services, saved, test).length === 0,
    ),
  ).length;
  const notes = [
    ...(more
      ? [`Only the newest ${mostMessages} of these emails were read, so an older subscription can be missing`]
      : []),
    ...(unclear > 0 ? [`Payments without a clear name or price, not listed: ${unclear}`] : []),
  ];
  return {
    found: listed.map((subscription) => toFound(work, subscription, time)),
    over: [
      ...new Set([
        ...joined.flatMap(({ joinedKeys }) => joinedKeys),
        ...joined.filter(isOver).map(({ key }) => key),
        ...answers.flatMap(({ sender, services }) => keysOfOthers(sender, services)),
      ]),
    ].filter((key) => !kept.has(key)),
    ...(notes.length > 0 ? { note: notes.join(". ") } : {}),
  };
};

export const createSubscriptions = (parts: Parts): Feature<Search> => ({
  kind: "subscription",
  title: "Subscriptions",
  scan: {
    plan: {
      title: "Look for subscriptions in your mail each day",
      steps: [
        "Read mail of the last 400 days that looks like a receipt, a renewal, a trial or a cancellation",
        "Claude reads the text of these messages and lists the services. It has no tools and can't change anything",
      ],
      openings: [{ type: "gmail-read" }],
      details: [],
    },
    find: (work) => find(work, parts),
  },
  remove: (work, finding) => remove(work, finding, parts.test),
});
