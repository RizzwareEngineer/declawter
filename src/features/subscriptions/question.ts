import { type Static, Type } from "typebox";
import type { Work } from "../../core/feature.ts";
import type { Message } from "../../core/mail.ts";
import { inWords } from "./prices-and-dates.ts";
import type { Sender } from "./senders.ts";

const longestSender = 60_000;
const longestMessage = 3000;
const shortestMessage = 600;
const maybe = <Schema extends Parameters<typeof Type.Union>[0][number]>(schema: Schema) =>
  Type.Union([schema, Type.Null()]);
export const Service = Type.Object({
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
export type Service = Static<typeof Service>;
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

export const ask = async (work: Work, senders: Sender[]) => {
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
