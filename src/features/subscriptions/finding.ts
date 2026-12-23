import type { Work } from "../../core/feature.ts";
import type { Found, Plan } from "../../core/types.ts";
import { inWords, startOfDay } from "./prices-and-dates.ts";
import type { Service } from "./question.ts";
import { fixedPageFor, isSurelyFrom } from "./senders.ts";
import { type Cancellation, cancellationOf, isChargedAfter, type Subscription } from "./subscription.ts";

const chargesIn: Record<Service["period"], number | undefined> = {
  week: 52,
  month: 12,
  year: 1,
  other: undefined,
};

const titleFor = (
  { isTrial, price, priceBefore, period, lastCharge, trialEnds }: Subscription,
  now: number,
) => {
  const thisYear = new Date(now).getFullYear();
  const cost = price && `${price.text}${period === "other" ? "" : ` a ${period}`}`;
  if (isTrial) {
    const isPast = trialEnds !== undefined && trialEnds < startOfDay(now);
    const trial =
      trialEnds === undefined
        ? "Trial"
        : `Trial ${isPast ? "ended" : "until"} ${inWords(trialEnds, thisYear)}`;
    return cost ? `${trial}, then ${cost}` : trial;
  }
  return [
    cost,
    priceBefore && `up from ${priceBefore.text}`,
    lastCharge !== undefined && `last charged ${inWords(lastCharge, thisYear)}`,
  ]
    .filter(Boolean)
    .join(", ");
};

const planFor = ({ name, sender, place: { openings, link, login } }: Subscription): Plan => {
  const isKnown = isSurelyFrom(name, sender.domain) || fixedPageFor(sender.address) !== undefined;
  const [opening] = openings;
  if (!opening) {
    return {
      title: `Get help to cancel ${name} yourself`,
      steps: [`DeClawter can't tell for sure which site is the right one, so you cancel ${name} yourself`],
      openings: [],
      details: [],
      ...(link ? { start: link } : {}),
    };
  }
  const { site } = opening;
  return {
    title: `Cancel ${name} on ${site}`,
    steps: [
      login
        ? `Sign in on ${site} with your email and your saved login`
        : `Sign in on ${site} with your email. If it asks for a password or a code, you get the page`,
      `Cancel ${name}. You may lose access and an old price`,
      "Refuse every offer to stay: no new price, no pause, no cheaper plan",
    ],
    openings,
    details: ["email"],
    ...(link ? { start: link } : {}),
    ...(login ? { login } : {}),
    ...(isKnown ? {} : { confirm: `I know that ${sender.domain} sends the mail for ${name}` }),
  };
};

const complaintFor = ({ price }: Subscription, charged: number, cancelled: Cancellation) =>
  [
    "Hello,",
    `${cancelled.text}. On ${inWords(charged)} I was charged ${price ? `${price.text} ` : ""}again. Please refund this charge and confirm that the subscription has ended.`,
    "Thank you",
  ].join("\n\n");

const known = (facts: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined));

export const toFound = (work: Work, subscription: Subscription, now: number): Found => {
  const { key, name, messages, period, price, priceBefore, lastCharge, trialEnds } = subscription;
  const isCost = subscription.isTrial || subscription.isCharged;
  const cancelled = cancellationOf(work, subscription);
  const again =
    cancelled !== undefined && lastCharge !== undefined && isChargedAfter(subscription, cancelled.at);
  const thisYear = new Date(now).getFullYear();
  const times = chargesIn[period];
  return {
    key,
    company: name,
    title: again
      ? `Charged again on ${inWords(lastCharge, thisYear)}, after you cancelled on ${inWords(cancelled.at, thisYear)}`
      : titleFor(subscription, now),
    facts: known({
      price: price?.amount,
      currency: price?.currency,
      period,
      lastCharge,
      trialEnds,
      priceBefore: priceBefore?.amount,
      yearly: isCost && price && times ? Math.round(price.amount * times * 100) / 100 : undefined,
      proof: messages.slice(0, 3).map(({ headers, at }) => ({ subject: headers.subject ?? "", at })),
      complaint: again ? complaintFor(subscription, lastCharge, cancelled) : undefined,
    }),
    plan: planFor(subscription),
    seenAt: lastCharge ?? Math.min(...messages.map(({ at }) => at)),
  };
};
