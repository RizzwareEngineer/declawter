import type { Message } from "../../core/mail.ts";
import { nameFrom } from "../../core/names.ts";
import { isWithin } from "../../core/sites.ts";
import type { Login } from "../../core/types.ts";
import type { TestPlaces } from "../../openshell/policy.ts";
import { confirmsCancellation } from "./cancellation.ts";
import { provenPrice, provenRise, tellsOfCharge } from "./charges.ts";
import { placeFor } from "./place.ts";
import { chargeRange, isSame, trialRange, wordsOf } from "./prices-and-dates.ts";
import type { Service } from "./question.ts";
import {
  areSigned,
  fixedPageFor,
  isNamedAfter,
  isShared,
  payPal,
  plainName,
  type Sender,
} from "./senders.ts";
import { isOver, later, type Subscription } from "./subscription.ts";
import { goesOn, onlyOffersTrial, provenDay, provenPeriod, tellsOfTrial, trialEndIn } from "./terms.ts";

const nameFor = (said: string, { key, name, domain }: Sender, messages: Message[]) => {
  const short = nameFrom(said);
  const words = [name, ...messages.map(wordsOf)].join("\n").replace(/\s+/g, " ").toLowerCase();
  const sites = short.toLowerCase().match(/[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu) ?? [];
  const isOwn = sites.every((site) => domain !== undefined && isWithin(site, domain));
  if (short && isOwn && words.includes(short.toLowerCase())) return short;
  return key === domain && !isShared(domain) ? domain : undefined;
};

const keyOf = (sender: Sender, name: string) => `${sender.key} ${plainName(name)}`;
const messagesOf = (sender: Sender, said: Service) =>
  sender.messages.filter((_message, index) => said.messages.includes(index));

export const check = (
  sender: Sender,
  said: Service,
  services: Service[],
  logins: Login[],
  test?: TestPlaces,
): Subscription[] => {
  const messages = messagesOf(sender, said);
  const name = nameFor(said.name, sender, messages);
  if (said.kind === "other" || messages.length === 0 || !name) return [];
  const price = provenPrice(messages, said.price, said.kind === "trial");
  const isCharged = price !== undefined && messages.some((message) => tellsOfCharge(message, price));
  const isTrial =
    !isCharged && (said.kind === "trial" ? !onlyOffersTrial(messages) : messages.some(tellsOfTrial));
  if (!isTrial && !price) return [];
  const others = services
    .map((service) => nameFrom(service.name))
    .filter((other) => other && plainName(other) !== plainName(name));
  const pointed = said.cancelledIn === null ? undefined : sender.messages[said.cancelledIn];
  const goodbye =
    pointed && messages.includes(pointed) && confirmsCancellation(pointed, name, others)
      ? pointed
      : undefined;
  const charges = messages.filter((message) => price && tellsOfCharge(message, price) && message !== goodbye);
  return [
    {
      key: keyOf(sender, name),
      joinedKeys: [],
      sender,
      name,
      isNamedAfterSender: isNamedAfter(name, sender.domain),
      isTrial,
      isCharged,
      messages,
      place: placeFor(sender, messages, logins, test),
      period: price && said.period && said.period !== "other" ? provenPeriod(messages, price) : "other",
      price,
      priceBefore: price && provenRise(messages, said.priceBefore, price),
      lastCharge: provenDay(charges, said.lastCharge, chargeRange, true),
      trialEnds:
        provenDay(messages, said.trialEnds, trialRange) ??
        (isTrial && said.kind === "paid" ? trialEndIn(messages) : undefined),
      cancelledAt: goodbye && areSigned([goodbye], sender.domain) ? goodbye.at : undefined,
    },
  ];
};

export const isListed = (subscription: Subscription) => {
  const { isTrial, isCharged, messages, price } = subscription;
  const isActive = isTrial || isCharged || messages.some((message) => price && goesOn(message, price));
  return isActive && !isOver(subscription);
};

export const keysOfOthers = (sender: Sender, services: Service[]) =>
  services.flatMap((said) => {
    const messages = messagesOf(sender, said);
    const name = nameFor(said.name, sender, messages);
    return said.kind === "other" && name && messages.length > 0 ? [keyOf(sender, name)] : [];
  });

export const oneForEachKey = (subscriptions: Subscription[]) => {
  const kept = new Map<string, Subscription>();
  for (const subscription of subscriptions) {
    const known = kept.get(subscription.key);
    if (!known || (subscription.lastCharge ?? 0) > (known.lastCharge ?? 0)) {
      kept.set(subscription.key, subscription);
    }
  }
  return [...kept.values()];
};

export const joinPayments = (subscriptions: Subscription[]) => {
  const isPayment = ({ sender, place, messages }: Subscription) =>
    (sender.key === payPal || !place.link) && areSigned(messages, sender.domain);
  const joined = subscriptions.filter((subscription) => !isPayment(subscription));
  for (const payment of subscriptions.filter(isPayment)) {
    const same = joined.flatMap((own, index) =>
      own.isNamedAfterSender &&
      own.place.openings.length > 0 &&
      !fixedPageFor(own.sender.address) &&
      plainName(own.name) === plainName(payment.name) &&
      isSame(own.price, payment.price)
        ? [{ own, index }]
        : [],
    );
    const [match, ...more] = same;
    if (!match || more.length > 0) joined.push(payment);
    else {
      joined[match.index] = {
        ...match.own,
        isTrial: match.own.isTrial && !payment.isCharged,
        isCharged: match.own.isCharged || payment.isCharged,
        joinedKeys: [...match.own.joinedKeys, payment.key],
        messages: [...match.own.messages, ...payment.messages].toSorted((a, b) => b.at - a.at),
        lastCharge: later(match.own.lastCharge, payment.lastCharge),
        cancelledAt: later(match.own.cancelledAt, payment.cancelledAt),
      };
    }
  }
  return joined;
};
