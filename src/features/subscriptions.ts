import { type Static, Type } from "typebox";
import type { Feature, Search, Work } from "../core/feature.ts";
import { type Message, readMail, senderOf } from "../core/mail.ts";
import { nameFrom } from "../core/names.ts";
import { canOpen, isOnApprovedSite, isWithin } from "../core/sites.ts";
import type { Result } from "../core/state.ts";
import type { Finding, Found, Login, Plan } from "../core/types.ts";
import type { TestPlaces } from "../openshell/policy.ts";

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
const longestSender = 60_000;
const longestMessage = 3000;
const shortestMessage = 600;
const longestLastPage = 20_000;
const day = 24 * 60 * 60_000;

const fixedPages = [
  {
    domain: "apple.com",
    sender: /[@.]apple\.com$/,
    page: "https://account.apple.com/account/manage/section/subscriptions",
  },
  {
    domain: "google.com",
    sender: /^googleplay-noreply@google\.com$/,
    page: "https://play.google.com/store/account/subscriptions",
  },
  { domain: "paypal.com", sender: /[@.]paypal\.com$/, page: "https://www.paypal.com/myaccount/autopay/" },
  {
    domain: "amazon.com",
    sender: /[@.]amazon\.com$/,
    page: "https://www.amazon.com/yourmembershipsandsubscriptions",
  },
];
const payPal = "paypal.com";
const sharedNames = new Set(
  `2checkout amazon amazonaws amazonses aol apple bill braintreegateway chargebee cleverbridge digitalriver
  fastspring freshbooks github gitlab gmail gmx google googlemail gumroad hotmail icloud intuit klarna
  lemonsqueezy live mailchimp mailchimpapp mailgun mandrillapp myshopify onmicrosoft outlook paddle paypal
  postmarkapp proton protonmail quickbooks recurly sendgrid shopify shopifyemail square squareup stripe
  verifone xero yahoo ymail zendesk zoho`.split(/\s+/),
);
const secondLevels = new Set(["co", "com", "net", "org"]);
const flatCountries = new Set(["ai", "at", "be", "ca", "ch", "co", "de", "dk", "eu", "ie", "io", "nl", "tv"]);

const ownDomain = (host: string) => {
  if (!/^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(host)) return undefined;
  const labels = host.split(".");
  const [suffix = "", name = ""] = labels.toReversed();
  const country = suffix.length === 2;
  if (country && secondLevels.has(name)) return labels.length > 2 ? labels.slice(-3).join(".") : undefined;
  if (labels.length === 2) return host;
  if (name.length < (country ? 4 : 3) || (country && !flatCountries.has(suffix))) return undefined;
  return labels.slice(-2).join(".");
};

const isShared = (domain: string) => sharedNames.has(domain.split(".")[0] ?? "");
const domainOf = (address: string) => ownDomain(address.split("@").at(-1) ?? "");
const fixedPageFor = (address: string) => fixedPages.find(({ sender }) => sender.test(address));

const signers = (message: Message) => {
  const plain = (message.headers["authentication-results"] ?? "").replace(/\([^()]*\)/g, "");
  const [server, ...results] = plain.split(";");
  if (server?.trim() !== "mx.google.com" || /["()]/.test(plain)) return [];
  return results.flatMap((result) => {
    const [, host] = /^\s*dkim=pass\s+header\.[id]=(?:[^\s@]*@)?([a-z0-9.-]+)(?:\s|$)/i.exec(result) ?? [];
    return host ? [ownDomain(host.toLowerCase())] : [];
  });
};

const plainName = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const isLongEnough = (word: string) => (word.match(/\p{L}/gu) ?? []).length >= 3;

const isNamedAfter = (name: string, domain = "") => {
  const [label = ""] = domain.split(".");
  const words = name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const starts = words.map((_word, last) => words.slice(0, last + 1).join(""));
  return isLongEnough(label) && starts.includes(plainName(label));
};

const passedOn = /^\s*(?:re|fwd?|aw|wg|tr|rv|sv|antw)\s*(?:\[\d+\])?\s*:/i;
const passedOnText = /^[-_ ]*(?:begin forwarded message|forwarded message|original message)\b/im;
const isPassedOn = ({ headers, text = "" }: Message) =>
  passedOn.test(headers.subject ?? "") || passedOnText.test(text);

type Sender = { key: string; name: string; address: string; domain: string | undefined; messages: Message[] };

const groupBySender = (messages: Message[]): Sender[] => {
  const groups = new Map<string, Sender>();
  for (const message of messages.toSorted((a, b) => b.at - a.at)) {
    const { name, address } = senderOf(message);
    const domain = domainOf(address);
    const key = fixedPageFor(address)?.domain ?? (domain && !isShared(domain) ? domain : address);
    const group = groups.get(key) ?? { key, name, address, domain, messages: [] };
    group.messages.push(message);
    groups.set(key, group);
  }
  return [...groups.values()];
};

type Price = { text: string; amount: number; currency: string };

const symbols: Record<string, string> = {
  $: "USD",
  US$: "USD",
  CA$: "CAD",
  C$: "CAD",
  AU$: "AUD",
  A$: "AUD",
  NZ$: "NZD",
  "€": "EUR",
  "£": "GBP",
};
const code = "USD|EUR|GBP|CAD|AUD|NZD|CHF|JPY|INR|SEK|NOK|DKK|PLN|BRL|MXN";
const number = String.raw`(?:[1-9]\d{0,2}(?:[.,]\d{3})+(?:[.,]\d{2})?|\d+(?:[.,]\d{1,2})?)(?!\d|[.,]\d)`;
const pricePattern = new RegExp(
  String.raw`(?<![\p{L}\d$€£.,]|[-−] ?)(?:(${code}) ?)?((?:US|CA|C|AU|A|NZ)?\$|€|£)? ?(?<!\d (?=\d{3}(?!\d)))(${number})(?: ?(${code}|€|£)(?![\p{L}\d]| ?\d))?`,
  "gu",
);

const amountOf = (text: string) => {
  const [, whole = "", cents = "0"] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(text) ?? [];
  return Number(`${whole.replace(/[.,]/g, "")}.${cents}`);
};

const pricesIn = (text: string): Price[] =>
  [...text.matchAll(pricePattern)].flatMap(([all, before, symbol, digits = "", after]) => {
    const currency = before ?? (after && (symbols[after] ?? after)) ?? symbols[symbol ?? ""];
    const amount = amountOf(digits);
    return currency && amount > 0 ? [{ text: all.trim(), amount, currency }] : [];
  });

const wordsOf = (message: Message) => `${message.headers.subject ?? ""}\n${message.text ?? ""}`;

const isSame = (a: Price | undefined, b: Price | undefined) =>
  a?.amount === b?.amount && a?.currency === b?.currency;
const shows = (text: string, price: Price) => pricesIn(text).some((found) => isSame(found, price));

const provenPrice = (messages: Message[], said: string | null) => {
  const [price, ...more] = pricesIn(said ?? "");
  if (!price || more.length > 0) return undefined;
  return messages.flatMap((message) => pricesIn(wordsOf(message))).find((found) => isSame(found, price));
};

const provenRise = (messages: Message[], said: string | null, price: Price) => {
  const newest = messages.find((message) => shows(wordsOf(message), price))?.at ?? 0;
  const older = messages.filter((message) => message.at < newest && !shows(wordsOf(message), price));
  const before = provenPrice(older, said);
  return before && before.currency === price.currency && before.amount < price.amount ? before : undefined;
};

const undone =
  /\b(?:refund(?:ed|s|ing)?|credited|reversed|chargeback|fail(?:ed|ure|s)|declined|unsuccessful|(?:could not|couldn['’]t|unable to|not able to) (?:\w+ ){0,3}(?:charge|bill|process|collect|take|renew))\b/i;
const coming =
  /\b(?:upcoming|renews|about to|due (?:on|by|date)|(?:payment|is) due|will (?:\w+ ){0,2}(?:charged?|billed?|renew(?:ed)?)|next (?:payment|charge|bill(?:ing)?|invoice|renewal))\b/i;

const happened =
  /\b(?:receipt|paid|thank(?:s| you) for your (?:payment|purchase|order)|payment (?:received|confirmation)|(?:was|were|been|have|we|successfully) charged|charged on)\b/i;

const tellsOfCharge = (message: Message, price: Price) => {
  const words = wordsOf(message);
  if (!coming.test(words)) return shows(words, price);
  const rest = words
    .split(/\n|(?<=[.!?])\s+(?=\p{Lu})/u)
    .filter((sentence) => !coming.test(sentence))
    .join("\n");
  return happened.test(rest) && shows(rest, price);
};

const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const month = String.raw`\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?`;
const dayNumber = String.raw`(?<!\d)(\d{1,2})(?:st|nd|rd|th)?(?!\d)`;
const year = String.raw`(?:,? (\d{4})(?!\d))?`;
const monthFirst = new RegExp(`${month} ${dayNumber}${year}`, "gi");
const dayFirst = new RegExp(String.raw`${dayNumber}\.? ${month}${year}`, "gi");
const digitsOnly = /(?<![\d/.])(\d{1,2})([/.])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/g;
const yearFirst = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;

type Range = { back: number; ahead: number };
const chargeRange: Range = { back: 20, ahead: 0 };
const trialRange: Range = { back: 30, ahead: 330 };

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);

const daysIn = (text: string, at: number, { back, ahead }: Range) => {
  const around = new Date(at).getFullYear();
  const days = new Set<number>();
  const add = (years: number[], monthIndex: number, date: number) => {
    for (const fullYear of years) {
      const found = new Date(fullYear, monthIndex, date);
      const exists = found.getMonth() === monthIndex && found.getDate() === date;
      const time = found.getTime();
      if (exists && time >= at - back * day && time <= at + ahead * day) days.add(time);
    }
  };
  const named = (name = "", date = "", written?: string) =>
    add(
      written ? [Number(written)] : [around - 1, around, around + 1],
      months.indexOf(name.slice(0, 3).toLowerCase()),
      Number(date),
    );
  for (const [, name, date, written] of text.matchAll(monthFirst)) named(name, date, written);
  for (const [, date, name, written] of text.matchAll(dayFirst)) named(name, date, written);
  for (const [, first, mark, second, written = ""] of text.matchAll(digitsOnly)) {
    const years = [Number(written.length === 2 ? `20${written}` : written)];
    add(years, Number(second) - 1, Number(first));
    if (mark === "/") add(years, Number(first) - 1, Number(second));
  }
  for (const [, written, monthNumber, date] of text.matchAll(yearFirst)) {
    add([Number(written)], Number(monthNumber) - 1, Number(date));
  }
  return days;
};

const provenDay = (messages: Message[], said: string | null, range: Range, orReceived = false) => {
  const proven = messages.flatMap((message) => {
    const [answer, ...more] = daysIn(said ?? "", message.at, range);
    if (answer === undefined || more.length > 0) return [];
    const written = daysIn(wordsOf(message), message.at, range);
    return written.has(answer) || (orReceived && answer === startOfDay(message.at)) ? [answer] : [];
  });
  return proven.length > 0 ? Math.max(...proven) : undefined;
};

const inWords = (time: number, withoutYear?: number) =>
  new Date(time).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    ...(new Date(time).getFullYear() === withoutYear ? {} : { year: "numeric" }),
  });

const maybe = <Schema extends Parameters<typeof Type.Union>[0][number]>(schema: Schema) =>
  Type.Union([schema, Type.Null()]);
const Service = Type.Object({
  name: Type.String(),
  kind: Type.Union([Type.Literal("paid"), Type.Literal("trial"), Type.Literal("other")]),
  messages: Type.Array(Type.Integer()),
  price: maybe(Type.String()),
  period: Type.Union([
    Type.Literal("month"),
    Type.Literal("year"),
    Type.Literal("week"),
    Type.Literal("other"),
  ]),
  lastCharge: maybe(Type.String()),
  trialEnds: maybe(Type.String()),
  priceBefore: maybe(Type.String()),
  cancelledIn: maybe(Type.Integer()),
});
type Service = Static<typeof Service>;
const Verdicts = Type.Object({
  senders: Type.Array(Type.Object({ sender: Type.Integer(), services: Type.Array(Service) })),
});

const instructions = `Each entry is one sender, with messages that look like receipts, invoices, renewals, trials, price changes or cancellations. The newest message comes first. List the services that the person pays for again and again, or tries before paying. One sender, such as an app store or a payment service, can hold several services. Give each service one entry.
- "name": the short name of the service, copied from a message, without the name of the plan or the period unless two services differ only in that.
- "kind": "paid" for a subscription that charges money, "trial" for a trial that will charge money later, "other" for everything else, such as a one-time purchase, an order, a refund, a donation, a free plan or a bill for something used. When you are not sure, say "other".
- "messages": the numbers of all messages about this service.
- "price": the latest price for one period, copied exactly with its currency, such as "$14.99".
- "period": how often it charges.
- "lastCharge": the date of the last charge that already happened, copied exactly. When a receipt shows no date of its own, copy its "received" date. Never give a coming charge.
- "trialEnds": the date on which the trial ends, copied exactly.
- "priceBefore": an earlier, lower price for the same period, copied exactly.
- "cancelledIn": the number of the newest message that confirms that the person cancelled this service.
Say null for each thing that no message shows.`;

const textFor = (message: Message, longest: number) =>
  (message.text ?? "").replace(/https?:\/\/\S+ ?/gi, "").slice(0, longest);

const ask = async (work: Work, senders: Sender[]) => {
  const { senders: verdicts } = await work.judge({
    instructions,
    schema: Verdicts,
    data: senders.map(({ name, address, messages }, index) => {
      const room = Math.floor(longestSender / messages.length);
      const longest = Math.max(shortestMessage, Math.min(longestMessage, room));
      return {
        sender: index,
        name,
        address,
        messages: messages.map((message, number) => ({
          number,
          subject: (message.headers.subject ?? "").slice(0, 200),
          received: inWords(message.at),
          text: textFor(message, longest),
        })),
      };
    }),
  });
  return senders.map((sender, index) => ({
    sender,
    services: verdicts.find((verdict) => verdict.sender === index)?.services ?? [],
  }));
};

type Place = { opening?: { type: "use-site"; site: string }; link?: string; login?: Login };
type Parts = { logins: () => Login[] | Promise<Login[]>; test?: TestPlaces; now?: () => number };

const areSigned = (messages: Message[], domain: string | undefined) =>
  domain !== undefined && messages.every((message) => signers(message).includes(domain));

const placeFor = (sender: Sender, messages: Message[], logins: Login[], test?: TestPlaces): Place => {
  const { domain, address } = sender;
  const page = fixedPageFor(address)?.page;
  if (!domain || (!page && isShared(domain))) return {};
  const unsure = page ? { link: page } : {};
  if (!areSigned(messages, domain)) return unsure;
  const fixedHost = page && new URL(page).host;
  const fits = (site: string) =>
    fixedHost ? site === fixedHost : isWithin(site.replace(/:\d+$/, ""), domain);
  const login = logins.find(({ site }) => fits(site));
  const site = login?.site ?? test?.sites.find(fits) ?? fixedHost ?? domain;
  const opening = { type: "use-site" as const, site };
  if (!canOpen({ openings: [opening], details: [], ...(login ? { login } : {}) }, test)) return unsure;
  const link = page ?? `${test?.sites.includes(site) ? "http" : "https"}://${site}/`;
  return { opening, link, ...(login ? { login } : {}) };
};

const nameFor = (said: string, { key, name, domain }: Sender, messages: Message[]) => {
  const short = nameFrom(said);
  const words = [name, ...messages.map(wordsOf)].join("\n").replace(/\s+/g, " ").toLowerCase();
  const sites = short.toLowerCase().match(/[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu) ?? [];
  const isOwn = sites.every((site) => domain !== undefined && isWithin(site, domain));
  if (short && isOwn && words.includes(short.toLowerCase())) return short;
  return key === domain && !isShared(domain) ? domain : undefined;
};

type Subscription = {
  key: string;
  joinedKeys: string[];
  sender: Sender;
  name: string;
  isNamedAfterSender: boolean;
  isTrial: boolean;
  messages: Message[];
  place: Place;
  period: Service["period"];
  price?: Price | undefined;
  priceBefore?: Price | undefined;
  lastCharge?: number | undefined;
  trialEnds?: number | undefined;
  cancelledAt?: number | undefined;
};

const check = (sender: Sender, said: Service, logins: Login[], test?: TestPlaces): Subscription[] => {
  const messages = sender.messages.filter((_message, index) => said.messages.includes(index));
  const price = provenPrice(messages, said.price);
  const name = nameFor(said.name, sender, messages);
  if (said.kind === "other" || messages.length === 0 || !name || (said.kind === "paid" && !price)) return [];
  const charges = messages.filter(
    (message) =>
      price &&
      tellsOfCharge(message, price) &&
      message !== sender.messages[said.cancelledIn ?? -1] &&
      !undone.test(wordsOf(message)),
  );
  const cancelled = said.cancelledIn === null ? undefined : sender.messages[said.cancelledIn];
  return [
    {
      key: `${sender.key} ${plainName(name)}`,
      joinedKeys: [],
      sender,
      name,
      isNamedAfterSender: isNamedAfter(name, sender.domain),
      isTrial: said.kind === "trial",
      messages,
      place: placeFor(sender, messages, logins, test),
      period: said.period,
      price,
      priceBefore: price && provenRise(messages, said.priceBefore, price),
      lastCharge: provenDay(charges, said.lastCharge, chargeRange, true),
      trialEnds: provenDay(messages, said.trialEnds, trialRange),
      cancelledAt:
        cancelled && messages.includes(cancelled) && areSigned([cancelled], sender.domain)
          ? cancelled.at
          : undefined,
    },
  ];
};

const later = (a: number | undefined, b: number | undefined) => Math.max(a ?? 0, b ?? 0) || undefined;

const oneForEachKey = (subscriptions: Subscription[]) => {
  const kept = new Map<string, Subscription>();
  for (const subscription of subscriptions) {
    const known = kept.get(subscription.key);
    if (!known || (subscription.lastCharge ?? 0) > (known.lastCharge ?? 0)) {
      kept.set(subscription.key, subscription);
    }
  }
  return [...kept.values()];
};

const joinPayments = (subscriptions: Subscription[]) => {
  const isPayment = ({ sender, place, messages }: Subscription) =>
    (sender.key === payPal || !place.link) && areSigned(messages, sender.domain);
  const joined = subscriptions.filter((subscription) => !isPayment(subscription));
  for (const payment of subscriptions.filter(isPayment)) {
    const same = joined.flatMap((own, index) =>
      own.isNamedAfterSender &&
      own.place.opening &&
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
        joinedKeys: [...match.own.joinedKeys, payment.key],
        messages: [...match.own.messages, ...payment.messages].toSorted((a, b) => b.at - a.at),
        lastCharge: later(match.own.lastCharge, payment.lastCharge),
        cancelledAt: later(match.own.cancelledAt, payment.cancelledAt),
      };
    }
  }
  return joined;
};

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

const planFor = ({ name, sender, isNamedAfterSender, place: { opening, login } }: Subscription): Plan => {
  const isKnown = isNamedAfterSender || fixedPageFor(sender.address) !== undefined;
  if (!opening) {
    return {
      title: `Get help to cancel ${name} yourself`,
      steps: [`DeClawter can't tell for sure which site is the right one, so you cancel ${name} yourself`],
      openings: [],
      details: [],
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
    openings: [opening],
    details: ["email"],
    ...(login ? { login } : {}),
    ...(isKnown ? {} : { confirm: `I know that ${sender.domain} sends the mail for ${name}` }),
  };
};

type Cancellation = { at: number; text: string };

const cancellationOf = (work: Work, subscription: Subscription): Cancellation | undefined => {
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

const complaintFor = ({ price }: Subscription, charged: number, cancelled: Cancellation) =>
  [
    "Hello,",
    `${cancelled.text}. On ${inWords(charged)} I was charged ${price ? `${price.text} ` : ""}again. Please refund this charge and confirm that the subscription has ended.`,
    "Thank you",
  ].join("\n\n");

const known = (facts: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined));

const toFound = (work: Work, subscription: Subscription, now: number): Found => {
  const { key, name, messages, place, period, price, priceBefore, lastCharge, trialEnds } = subscription;
  const cancelled = cancellationOf(work, subscription);
  const again = cancelled !== undefined && lastCharge !== undefined && lastCharge > cancelled.at;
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
      yearly: price && times && Math.round(price.amount * times * 100) / 100,
      proof: messages.slice(0, 3).map(({ headers, at }) => ({ subject: headers.subject ?? "", at })),
      complaint: again ? complaintFor(subscription, lastCharge, cancelled) : undefined,
      link: place.link,
    }),
    plan: planFor(subscription),
    seenAt: lastCharge ?? Math.min(...messages.map(({ at }) => at)),
  };
};

const isOver = ({ cancelledAt, lastCharge, messages, price }: Subscription) =>
  cancelledAt !== undefined &&
  (lastCharge ?? 0) <= cancelledAt &&
  !messages.some(
    (message) =>
      price && message.at > cancelledAt && shows(wordsOf(message), price) && !undone.test(wordsOf(message)),
  );

const find = async (work: Work, { logins, test, now = Date.now }: Parts): Promise<Search> => {
  const { messages, more } = await readMail(work, { search, most: mostMessages, body: true });
  const senders = groupBySender(messages.filter((message) => !isPassedOn(message)));
  const batches = Array.from({ length: Math.ceil(senders.length / sendersAtOnce) }, (_, index) =>
    senders.slice(index * sendersAtOnce, (index + 1) * sendersAtOnce),
  );
  const answers = (await Promise.all(batches.map((batch) => ask(work, batch)))).flat();
  const saved = await logins();
  const subscriptions = answers.flatMap(({ sender, services }) =>
    oneForEachKey(services.flatMap((service) => check(sender, service, saved, test))),
  );
  const joined = joinPayments(subscriptions);
  const time = now();
  return {
    found: joined
      .filter((subscription) => !isOver(subscription))
      .map((subscription) => toFound(work, subscription, time)),
    over: joined.flatMap((subscription) => [
      ...subscription.joinedKeys,
      ...(isOver(subscription) ? [subscription.key] : []),
    ]),
    ...(more
      ? {
          note: `Only the newest ${mostMessages} of these emails were read, so an older subscription can be missing`,
        }
      : {}),
  };
};

const goalFor = (name: string, site: string, hasLogin: boolean) =>
  [
    `Cancel the person's subscription on ${site}. Its name is "${name}".`,
    "Work in this order: sign in, find this subscription, cancel it, refuse every offer to stay.",
    "Never agree to a new price, a pause, a paid downgrade or any payment.",
    "Cancel only this subscription and keep the account.",
    'Report "done" only when the page confirms that the subscription is cancelled or will not renew.',
    hasLogin
      ? `The approved login is only for the username and password on ${site}. When the site asks for anything else, such as a code or a payment, stop`
      : "You have no approved login. When the site asks for a password, a code or a payment, stop",
  ]
    .join(" ")
    .concat(' and report "needs-person" with the link of the exact page.');

const LastPage = Type.Object({
  shows: Type.Union([
    Type.Literal("ended"),
    Type.Literal("pause"),
    Type.Literal("discount"),
    Type.Literal("active"),
    Type.Literal("unclear"),
  ]),
});
const pageInstructions = `This is the text of the last page that was open after a try to cancel one subscription. Say what the page shows about the service that "service" names.
- "ended": it says that the subscription is cancelled or will not renew, also when the person can still use it until a date.
- "pause": it says that the subscription is paused or will start again later.
- "discount": it says that a lower price, a credit or another plan was accepted or applied.
- "active": it says that the subscription goes on or will renew.
- "unclear": it says none of this, or you are not sure.`;

const checkLastPage = async (work: Work, company: string, result: Result): Promise<Result> => {
  const read = async () => {
    const { text } = await work.lastPage();
    const data = { service: company, text: text.slice(0, longestLastPage) };
    return (await work.judge({ instructions: pageInstructions, schema: LastPage, data })).shows;
  };
  const shows = await read().catch(() => "unclear" as const);
  if (shows === "ended") return result;
  const problem = {
    pause: `The last page speaks of a pause, so ${company} is not cancelled`,
    discount: `The last page speaks of a discount or another plan, so ${company} is not cancelled`,
    active: `The last page shows that ${company} is still active`,
    unclear: `DeClawter could not see on the last page that ${company} is cancelled. Check it on the site`,
  };
  return { ...result, status: "failed", summary: problem[shows] };
};

const remove = async (work: Work, { company, facts }: Finding, test?: TestPlaces): Promise<Result> => {
  const { openings, login } = work.job.plan;
  const [site] = openings.flatMap((opening) => (opening.type === "use-site" ? [opening.site] : []));
  const link = typeof facts.link === "string" ? facts.link : undefined;
  if (!site || !link) {
    return {
      status: "needs-person",
      summary: `Only you can cancel ${company}`,
      steps: [
        link
          ? { reason: `Cancel ${company} on this page`, link }
          : {
              reason: `Cancel ${company} on its own site. Type the address yourself, and don't use a link from the mail`,
            },
      ],
    };
  }
  const result = await work.browse({ goal: goalFor(company, site, login !== undefined), start: link });
  if (result.status === "done") return checkLastPage(work, company, result);
  if (!result.steps) return result;
  return {
    ...result,
    steps: result.steps.map((step) =>
      isOnApprovedSite(step.link, openings, test) ? step : { ...step, link },
    ),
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
