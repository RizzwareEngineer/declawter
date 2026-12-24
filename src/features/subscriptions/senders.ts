import { type Message, senderOf, signersOf } from "../../core/mail.ts";
import { ownDomain } from "../../core/sites.ts";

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
export const payPal = "paypal.com";
const sharedNames = new Set(
  `2checkout amazon amazonaws amazonses aol apple bill braintreegateway chargebee cleverbridge digitalriver
  fastspring freshbooks github gitlab gmail gmx google googlemail gumroad hotmail icloud intuit klarna
  lemonsqueezy live mailchimp mailchimpapp mailgun mandrillapp myshopify onmicrosoft outlook paddle paypal
  postmarkapp proton protonmail quickbooks recurly sendgrid shopify shopifyemail square squareup stripe
  verifone xero yahoo ymail zendesk zoho`.split(/\s+/),
);
export const isShared = (domain: string) => sharedNames.has(domain.split(".")[0] ?? "");
const domainOf = (address: string) => ownDomain(address.split("@").at(-1) ?? "");
export const fixedPageFor = (address: string) => fixedPages.find(({ sender }) => sender.test(address));

const signers = (message: Message) => signersOf(message).map(ownDomain);

export const plainName = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const isLongEnough = (word: string) => (word.match(/\p{L}/gu) ?? []).length >= 3;

export const isNamedAfter = (name: string, domain = "") => {
  const [label = ""] = domain.split(".");
  return isLongEnough(label) && plainName(label) === plainName(name);
};
export const isSurelyFrom = (name: string, domain = "") =>
  isNamedAfter(name, domain) && domain === `${plainName(name)}.com`;

const passedOn = /^\s*(?:re|fwd?|aw|wg|tr|rv|sv|antw)\s*(?:\[\d+\])?\s*:/i;
const passedOnText = /^[-_ ]*(?:begin forwarded message|forwarded message|original message)\b/im;
export const isPassedOn = ({ headers, text = "" }: Message) =>
  passedOn.test(headers.subject ?? "") || passedOnText.test(text);

export type Sender = {
  key: string;
  name: string;
  address: string;
  domain: string | undefined;
  messages: Message[];
};

export const groupBySender = (messages: Message[]): Sender[] => {
  const groups = new Map<string, Sender>();
  for (const message of messages.toSorted((a, b) => b.at - a.at)) {
    const { name, address } = senderOf(message);
    if (!address) continue;
    const domain = domainOf(address);
    const key = fixedPageFor(address)?.domain ?? (domain && !isShared(domain) ? domain : address);
    const group = groups.get(key) ?? { key, name, address, domain, messages: [] };
    group.messages.push(message);
    groups.set(key, group);
  }
  return [...groups.values()];
};
export const areSigned = (messages: Message[], domain: string | undefined) =>
  domain !== undefined && messages.every((message) => signers(message).includes(domain));
