import type { Work } from "../../core/feature.ts";
import type { Message } from "../../core/mail.ts";
import { confirmsCancellation, saysStarted } from "./cancellation.ts";
import { chargesOf, tellsOfCharge } from "./charges.ts";
import type { Place } from "./place.ts";
import { chargeRange, day, daysIn, inWords, type Price, startOfDay, wordsOf } from "./prices-and-dates.ts";
import type { Service } from "./question.ts";
import type { Sender } from "./senders.ts";
import { stillAsks } from "./terms.ts";

export type Subscription = {
  key: string;
  joinedKeys: string[];
  sender: Sender;
  name: string;
  isNamedAfterSender: boolean;
  isTrial: boolean;
  isCharged: boolean;
  messages: Message[];
  place: Place;
  period: Service["period"];
  price?: Price | undefined;
  priceBefore?: Price | undefined;
  lastCharge?: number | undefined;
  trialEnds?: number | undefined;
  cancelledAt?: number | undefined;
};

export const later = (a: number | undefined, b: number | undefined) => Math.max(a ?? 0, b ?? 0) || undefined;

const longestDelay = 7 * day;

export type Cancellation = { at: number; text: string };

export const cancellationOf = (work: Work, subscription: Subscription): Cancellation | undefined => {
  const { key, joinedKeys, name, cancelledAt } = subscription;
  const [job] = [key, ...joinedKeys]
    .flatMap((candidate) => work.lastDone(candidate) ?? [])
    .toSorted((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  const at = later(job?.endedAt ?? undefined, cancelledAt);
  if (at === undefined) return undefined;
  const isOurs = job?.endedAt && job.proof.byPerson !== true && at - job.endedAt < day;
  const who = isOurs
    ? `An assistant cancelled my subscription to ${name} for me`
    : `I cancelled my subscription to ${name}`;
  return {
    at,
    text: at === cancelledAt ? `${who}, and you confirmed it on ${inWords(at)}` : `${who} on ${inWords(at)}`,
  };
};

const mailsAfter = ({ messages, sender }: Subscription, time: number) =>
  [...new Set([...messages, ...sender.messages])].filter(({ at }) => at > time);
const isAbout = ({ messages, name }: Subscription, message: Message) =>
  messages.includes(message) || wordsOf(message).toLowerCase().includes(name.toLowerCase());

export const isChargedAfter = (subscription: Subscription, cancelledAt: number) => {
  const { lastCharge, messages, name, price } = subscription;
  if (lastCharge === undefined || price === undefined || lastCharge <= cancelledAt) return false;
  const isExpected = (message: Message) =>
    chargesOf(message).length > 0 || confirmsCancellation(message, name, []);
  const maybeStarted = mailsAfter(subscription, cancelledAt).some(
    (message) => saysStarted(message) || (isAbout(subscription, message) && !isExpected(message)),
  );
  const provesCharge = (message: Message) => {
    const days = daysIn(wordsOf(message), message.at, chargeRange);
    if ([...days].some((named) => named <= cancelledAt)) return false;
    if (days.has(lastCharge)) return true;
    return startOfDay(message.at) === lastCharge && lastCharge > cancelledAt + longestDelay;
  };
  return (
    !maybeStarted &&
    messages.some(
      (message) => message.at > cancelledAt && tellsOfCharge(message, price) && provesCharge(message),
    )
  );
};

export const isOver = (subscription: Subscription) => {
  const { cancelledAt, lastCharge, messages, price } = subscription;
  return (
    cancelledAt !== undefined &&
    (lastCharge ?? 0) <= cancelledAt &&
    !messages.some((message) => price && message.at > cancelledAt && stillAsks(message, price)) &&
    !mailsAfter(subscription, cancelledAt).some(
      (message) => isAbout(subscription, message) && saysStarted(message),
    )
  );
};
