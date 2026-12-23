import { type Static, Type } from "typebox";
import { inBatches } from "../core/common.ts";
import type { Feature, Search, Work } from "../core/feature.ts";
import { judgeLastPage } from "../core/last-page.ts";
import { type Message, readMail, senderOf, signersOf } from "../core/mail.ts";
import { nameFrom } from "../core/names.ts";
import { canOpen, isOnApprovedSite, isWithin, ownDomain } from "../core/sites.ts";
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
const isShared = (domain: string) => sharedNames.has(domain.split(".")[0] ?? "");
const domainOf = (address: string) => ownDomain(address.split("@").at(-1) ?? "");
const fixedPageFor = (address: string) => fixedPages.find(({ sender }) => sender.test(address));

const signers = (message: Message) => signersOf(message).map(ownDomain);

const plainName = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const isLongEnough = (word: string) => (word.match(/\p{L}/gu) ?? []).length >= 3;

const isNamedAfter = (name: string, domain = "") => {
  const [label = ""] = domain.split(".");
  return isLongEnough(label) && plainName(label) === plainName(name);
};
const isSurelyFrom = (name: string, domain = "") =>
  isNamedAfter(name, domain) && domain === `${plainName(name)}.com`;

const passedOn = /^\s*(?:re|fwd?|aw|wg|tr|rv|sv|antw)\s*(?:\[\d+\])?\s*:/i;
const passedOnText = /^[-_ ]*(?:begin forwarded message|forwarded message|original message)\b/im;
const isPassedOn = ({ headers, text = "" }: Message) =>
  passedOn.test(headers.subject ?? "") || passedOnText.test(text);

type Sender = { key: string; name: string; address: string; domain: string | undefined; messages: Message[] };

const groupBySender = (messages: Message[]): Sender[] => {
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

type Price = { text: string; amount: number; currency: string };

const symbols: Record<string, string> = {
  $: "USD",
  US$: "USD",
  CA$: "CAD",
  C$: "CAD",
  AU$: "AUD",
  A$: "AUD",
  NZ$: "NZD",
  HK$: "HKD",
  S$: "SGD",
  R$: "BRL",
  "€": "EUR",
  "£": "GBP",
  "¥": "JPY",
  円: "JPY",
  "₹": "INR",
  Rs: "INR",
  "Rs.": "INR",
};
const code = "USD|EUR|GBP|CAD|AUD|NZD|HKD|SGD|CHF|JPY|INR|SEK|NOK|DKK|PLN|BRL|MXN";
const signBefore = String.raw`(?:US|CA|C|AU|A|NZ|HK|S|R)?\$|[€£¥₹]|Rs\.?|kr\.?`;
const signAfter = `${code}|[€£¥₹円]|kr`;
const grouped = String.raw`[1-9]\d{0,2}(?:(?:[.,]\d{3})+|(?:['’]\d{3})+|(?:,\d{2})+,\d{3})(?:[.,]\d{2})?`;
const loneCents = String.raw`(?: ?\.| ,)? ?\d{2}(?!\d|[/.-])`;
const number = String.raw`(?:${grouped}|\d+(?:[.,]\d{1,2}|(?!\d|${loneCents}| \d{3}(?!\d))))(?!\d|[.,'’·]\d)`;
const pricePattern = new RegExp(
  String.raw`(?<![\p{L}\d$€£¥₹.,]|\d['’]|[-−] ?)(?:(${code}) ?)?(${signBefore})? ?(?<!\d (?=\d{3}(?!\d)))(${number})(?: ?(${signAfter})(?![\p{L}\d]| ?\d)|(?!\p{L}))`,
  "gu",
);

const amountOf = (text: string) => {
  const [, whole = "", cents = "0"] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(text) ?? [];
  return Number(`${whole.replace(/[.,'’]/g, "")}.${cents}`);
};

const priceFrom = (all: string, [before, symbol, digits = "", after]: (string | undefined)[]) => {
  const sign = after ?? symbol;
  const currency = before ?? (sign && (symbols[sign] ?? sign.replace(".", "")));
  return currency ? { text: all.trim(), amount: amountOf(digits), currency } : undefined;
};
const pricesIn = (text: string): Price[] =>
  [...text.matchAll(pricePattern)].flatMap(([all, ...groups]) => {
    const price = priceFrom(all, groups);
    return price && price.amount > 0 ? [price] : [];
  });

const wordsOf = (message: Message) => `${message.headers.subject ?? ""}\n${message.text ?? ""}`;

const isSame = (a: Price | undefined, b: Price | undefined) =>
  a?.amount === b?.amount && a?.currency === b?.currency;
const shows = (text: string, price: Price) => pricesIn(text).some((found) => isSame(found, price));

const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const month = String.raw`\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?`;
const dayNumber = String.raw`(?<!\d|\d[.,])(\d{1,2})(?:st|nd|rd|th)?(?!\d)`;
const year = String.raw`(?:,? (\d{4})(?!\d))?`;
const monthFirst = new RegExp(`${month} ${dayNumber}${year}`, "gi");
const dayFirst = new RegExp(String.raw`${dayNumber}\.? ${month}${year}`, "gi");
const digitsOnly = /(?<![\d/.])(\d{1,2})([/.])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/g;
const yearFirst = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;

const anyOf = (...words: string[]) => new RegExp(`(?:${words.join("|")})`, "iu");
const whole = (...words: string[]) => anyOf(String.raw`\b(?:${words.join("|")})\b`);

const notPayment = String.raw`(?! (?:plans?|memberships?|subscriptions?|versions?|features?|tiers?|accounts?|monthly|annually|yearly|weekly|every|each|per)\b)`;
const notYet = String.raw`(?! (?:automatically|within|by (?:direct|bank|automatic))\b)`;
const taken = "(?:charged|billed|debited|deducted|collected)";
const strong = anyOf(
  String.raw`\byou(?:'ve| have)?(?: \w+)? paid\b`,
  String.raw`\bwe(?:'ve| have)?(?: \w+)? ${taken}\b`,
  String.raw`\b(?:was|were|been)(?: \w+)? (?:${taken}|paid)\b`,
  String.raw`¤(?: [A-Z]{3})?(?: was| has been)? (?:${taken}|paid)\b${notPayment}`,
  String.raw`^\W*(?:successfully )?(?:${taken}|paid)\b${notPayment}`,
  String.raw`\bpaid (?:on |in full|with |via |◷)`,
  String.raw`\b(?:amount|total|date) (?:paid|charged)\b`,
  String.raw`\bpayment\b(?: (?:of|for|to|from|by|with) .{0,60}?)?(?: was| has been| is)? (?:successfully )?(?:received|successful|succeeded|confirmed|completed?|processed|accepted|approved|went through)\b`,
  String.raw`\b(?:received|got) your (?!payment request)(?:\w+ )?payment\b`,
  String.raw`\byou(?:'ve| have)? sent (?:an? )?(?:automatic )?(?:payment|¤)`,
);
const weak = anyOf(
  String.raw`\bconfirms your (?:\w+ )?payment\b`,
  String.raw`(?<!\b(?:on|upon|of) )\breceipt\b`,
  String.raw`\bthank(?:s| you)(?: \w+){0,2} for (?:your|the) (?:\w+ )?(?:payment|purchase|order)\b`,
  String.raw`\byou(?:'ve| have)? (?:\w+ )?(?:purchased|bought|ordered)\b`,
  String.raw`\b(?:payment|order|purchase) (?:confirmation|(?:is |has been )?confirmed)\b`,
  String.raw`\binvoice (?:\S+ )?(?:is |has been )?paid\b${notYet}`,
);
const renewed = /\b(?:(?:has|have) (?:been )?|was )renewed\b/i;
const paidCell = anyOf(
  String.raw`\bpaid\b${notPayment}${notYet}`,
  String.raw`\bstatus:? (?:completed?|successful|succeeded)\b`,
);

const undone = whole(
  "refund(?:ed|ing)?",
  String.raw`reimburs\w+`,
  "credited",
  "revers(?:ed|al)",
  "chargeback",
  "void(?:ed)?",
  "we(?:'ve| have)? returned",
  "returned (?:¤|the|your|this)",
  "fail(?:ed|ure|s)",
  "declined",
  "rejected",
  "unsuccessful",
  String.raw`(?:not|\w+n't) (?!be\b)(?:\w+ ){0,2}(?:go through|gone through|successful|${taken}|paid|processed|completed?|captured|taken|received)`,
  String.raw`(?:could not|couldn't|unable to|not able to|cannot|can't) (?:\w+ ){0,3}(?:charge|bill|process|collect|take|renew)`,
  "(?:problem|issue|trouble) with (?:your|the|this) (?:payment|card|charge|order)",
  "payment (?:error|problem)",
  "cancell?ed (?:payment|charge|order)",
  "(?:payment|charge|order) (?:was |is |has been )?cancell?ed",
  "cancell?ed (?:your|the|this) (?:payment|charge|order)",
  "(?:no|nothing) (?:charge |payment )?(?:was|has been)",
  "paid nothing",
  "disputed",
  "bounced",
  "blocked",
  "insufficient funds",
  "(?:way|sent|sending) back",
  "back to (?:you|your card)",
  "(?:gave|given|giving|sent|sending|paid|paying) (?:it|this|that|you|the money|your money) back",
  "returning (?:¤|the|your|this)",
);
const onlyPossible = whole(
  "can(?!'t|not)",
  "may",
  "might",
  "if",
  "whether",
  "would",
  "unless",
  "polic(?:y|ies)",
  "eligible",
  "guarantee",
  "no refunds?",
  "need",
  "how to",
  "want",
  "to (?:request|ask|get|receive)",
  "(?:request|ask for|get) (?:a|an|your)",
);
const unsettled = whole(
  "pending",
  "unpaid",
  "overdue",
  "being processed",
  "in progress",
  "authori[sz]ed(?! (?:by|a payment))",
  "authori[sz]ation (?:hold|only)",
  "uncaptured",
  "draft",
  "on hold",
  "quot(?:es?|ation)",
  "estimate",
  "estimated (?:total|price|cost|charge)",
  "pro ?-?forma",
  "gift(?:ed|s)?",
  "proposal",
  "upcoming",
  "scheduled",
  "to pay",
  "pay (?:now|by|before|here|online)",
  "payable",
  "to be paid",
  "please (?:send|pay|transfer|confirm|complete)",
  "awaiting",
  "under review",
  "payment request",
  "on delivery",
  "pay (?:in|at|on) (?:store|the|pick-?up|arrival)",
  "(?:sample|example) (?:receipt|invoice|payment)",
  "outstanding",
  "due",
);
const coming = anyOf(
  String.raw`'ll\b`,
  String.raw`\b(?:will|shall|going to|about to|set to|soon|next|renews|tomorrow|later|planned|to be)\b`,
);
const denied = anyOf(
  String.raw`n't\b`,
  String.raw`\b(?:not|never|cannot|nothing|if|unless|would|may|might|in advance|by mistake|in error|tried|trying|attempt\w*|requested)\b`,
  String.raw`\bno\b(?!\.| ?[\d#:])`,
  String.raw`\b(?:is|are|be|being|gets?|getting)(?: \w+)? ${taken}\b`,
  String.raw`\b(?:be|being|gets?|getting) paid\b`,
  String.raw`\byou(?:'ve| have)?(?: been| were| got| are) paid\b`,
  String.raw`\bpaid (?:to )?you\b`,
  String.raw`\byou(?:'ve| have)? (?:received|earned)\b`,
  String.raw`\b(?:payout|deposit\w*)\b`,
);
const advertWords = whole(
  "welcome",
  "trial",
  "offers?",
  "deals?",
  String.raw`promo\w*`,
  "coupon",
  "voucher",
  "upgrade",
  "switch",
  "only",
  "start(?:s|ing)?",
  "price (?:change|increase|after)",
  "(?:new|old|current|regular|list) price",
  "costs?",
  "get",
  "join",
  "subscribe",
  "try",
  "save",
  "instead",
  "normally",
  "worth",
  "miss you",
  "come back",
  "complete your",
  "confirm",
  "checkout",
  "cart",
  "waiting",
  "then",
  "after",
  "when",
  "once",
  "until",
  "now",
  "can",
  "could",
);
const isAdvert = (words: string) => advertWords.test(words) || /\bfrom ¤|¤[^¤]{0,20} from ◷/i.test(words);
const spoken = whole(
  "you|we|our|us|it|is|are|was|were|be|been|has|have|had|do|does|did|can|could|will|would|should|must",
  "get|costs?|pays?|buy|try|upgrade|switch|choose|starts?|enjoy|join|add|see|save|goes|go|changes?|increases?|needs?",
);
const doubted = whole(
  "renews?",
  "renewal",
  "reminder",
  "bill",
  "paused",
  "started",
  "subscription is confirmed",
  "updated?",
  "ready",
  "autopay",
  "action (?:needed|required)",
  "first (?:payment|charge)",
  "paid (?:plans?|memberships?|subscriptions?)",
);
const harmless = whole("next", "future", "renews?", "renewal", "no (?:payment|amount|balance)");
const total = whole("total", "amount", "paid", "charged", "payment");
const paidAmount = whole("paid", "charged");
const putOff =
  /\b(?:this|the) (?:payment|charge|amount|total)\b.{0,20} will (?!appear|show)|(?:\bwill|'ll)\b.{0,20} charged?\b.{0,40} (?:when|once|as soon as|after)\b/i;
const besidePrice =
  /\b(?:tax(?:es)?|vat|gst|hst|(?<!(?:member|subscription|monthly|annual|yearly) |membership )fees?|shipping|tip|discount|off|sav(?:ed?|ings)|credit(?! card)|balance|remaining|instead of|rather than|down from|up from|normally|usually|worth|limit|points|cash ?back)\b/i;
const withTax =
  /\b(?:incl(?:uding|udes|uded)?|inc|with)\.? (?:vat|tax(?:es)?|gst)\b|\b(?:vat|tax|gst) incl(?:uded|\.)?|\bplus (?:applicable )?(?:tax(?:es)?|vat|gst)\b(?! ?(?:of )?¤)/gi;
const paysNothing = [
  /\b(?:total|pay|paid|charged|amount|price|payments?|today)\b[^¤∅]{0,30}∅/i,
  /∅(?: was| has been)? (?:charged|paid)\b/i,
];
const besideNothing = whole(
  "due|tax|vat|gst|sav(?:ed?|ings)|discount|refund(?:ed)?|balance|remaining|fees?|shipping|outstanding|credit",
);
const unpaidCell = /\bpaid:? (?:no|not|false|none|never|0(?![.,]?\d)|[-–—✗✘❌×])(?!\w)/i;
const paidHeading = /^paid\??:?$/i;
const noCell = /^(?:no|false|none|not yet|[✗✘❌×])$/i;

type Piece = { words: string; prices: Price[] };
type Part = { isTable: boolean; pieces: Piece[] };
type Lent = Price[] | "all" | "bare";
type Proof = { proven: boolean; charged: Price[] };

const longestRow = 100;
const longestJoined = 300;
const nearby = 3;

const markFacts = (text: string) => {
  const prices: Price[] = [];
  const dated = [monthFirst, dayFirst, digitsOnly, yearFirst].reduce(
    (rest, form) => rest.replace(form, "◷"),
    text
      .replace(/[¤∅◷]/g, " ")
      .replace(/https?:\/\/\S+|[^\s@<>]{1,64}@[^\s@<>]+/gi, " ")
      .replace(/[^\S\n]+/g, " ")
      .replace(/^ ?(?:hi|hello|hey|dear)(?: [^\s,!]+){0,3}[,!]/gim, " "),
  );
  const words = dated.replace(pricePattern, (all, ...groups) => {
    const price = priceFrom(all, groups);
    if (!price) return all;
    if (price.amount === 0) return "∅";
    prices.push(price);
    return "¤";
  });
  return { words: words.replaceAll("’", "'"), prices };
};

const continues = (before: string, line: string) => {
  if (before.length > longestJoined || /[.!?]$/.test(before)) return false;
  if (
    /^\p{Ll}/u.test(line) ||
    /(?:,|\b(?:the|an?|for|of|on|to|and|your|is|in|by|with|from|at))$/i.test(before)
  )
    return true;
  if (/^[¤∅]/.test(line)) return !/[¤∅]/.test(before) && !(coming.test(before) && before.includes("◷"));
  if (line.startsWith("◷")) return !/[¤∅◷]/.test(before);
  if (/^(?:yes|no|not yet)$/i.test(line)) return paidHeading.test(before);
  return before.length >= 60 && !/[¤∅◷\d:]$/.test(before);
};

const joinLines = (lines: string[]) => {
  const joined: string[] = [];
  for (const line of lines.map((one) => one.trim()).filter(Boolean)) {
    const before = joined.at(-1);
    if (before !== undefined && continues(before, line)) joined[joined.length - 1] = `${before} ${line}`;
    else joined.push(line);
  }
  return joined;
};

const partsOf = (text: string): Part[] => {
  const { words, prices } = markFacts(text);
  const parts: Part[] = [];
  let next = 0;
  for (const line of joinLines(words.split("\n"))) {
    for (const sentence of line.split(
      /(?<=[.!?])(?<!\b(?:[Ii]ncl?|[Nn][or]|vs|Mrs?|Ms|Dr|St)\.) +(?=["'(]?[\p{Lu}\d¤∅◷])| +(?=Questions\?)/u,
    )) {
      const count = sentence.split("¤").length - 1;
      const piece = { words: sentence, prices: prices.slice(next, next + count) };
      next += count;
      const isSaid =
        /[.!?]$/.test(sentence) && spoken.test(sentence) && !/\btotal (?:is|was) ¤/i.test(sentence);
      const isRow = sentence.length <= longestRow && !isSaid;
      const last = parts.at(-1);
      if (isRow && last?.isTable) last.pieces.push(piece);
      else parts.push({ isTable: isRow, pieces: [piece] });
    }
  }
  return parts;
};

const clausesOf = (words: string) =>
  words.split(/[,;()–—|]| - |\b(?:and|but|while|because|which|so)\b/i).map((clause) => clause.trim());

const isUndone = (words: string) =>
  !words.endsWith("?") &&
  clausesOf(words).some(
    (clause) => undone.test(clause) && !onlyPossible.test(clause) && !/^refund$/i.test(clause),
  );
const isUnsettled = (words: string) =>
  (unsettled.test(words) && !harmless.test(words) && !words.includes("∅")) || /\bpaid by ◷/i.test(words);
const isComing = (words: string) => /'ll\b|\b(?:will|shall|going to|about to|set to|soon)\b/i.test(words);
const isAgainst = (words: string) => unsettled.test(words) || coming.test(words) || denied.test(words);

const mainPrices = (words: string, prices: Price[]) => {
  const gaps = words.replace(withTax, "").split("¤");
  return prices.filter((_price, index) => {
    const before = (gaps[index] ?? "").trim().split(" ").slice(-3).join(" ");
    const after = (gaps[index + 1] ?? "").trim().split(" ").slice(0, 2).join(" ");
    const isFormer = /\bwas$/i.test(before) && !total.test(before);
    return (
      !isFormer && !besidePrice.test(before) && !(index === prices.length - 1 && besidePrice.test(after))
    );
  });
};

const proofIn = ({ words, prices }: Piece): Proof => {
  const nothing = { proven: false, charged: [] };
  if (words.endsWith("?") || isUndone(words)) return nothing;
  const charged: Price[] = [];
  let next = 0;
  let isPaid = false;
  let isSpoiled = false;
  let proven = false;
  for (const clause of clausesOf(words)) {
    const count = clause.split("¤").length - 1;
    const own = prices.slice(next, next + count);
    next += count;
    const isOffer = isAdvert(clause);
    const hasSubject = /\b(?:you|we|was|were|been)\b/i.test(clause);
    if (isAgainst(clause)) {
      isSpoiled = true;
      isPaid = false;
    } else if (strong.test(clause) && (!isSpoiled || hasSubject)) {
      isSpoiled = false;
      isPaid = true;
    } else if (weak.test(clause) && !isOffer && !isSpoiled) isPaid = true;
    else if (isOffer) isPaid = false;
    else if (count > 0)
      isPaid &&=
        charged.length === 0 ? !spoken.test(clause) : /^(?:(?:in |a )?total(?: of)? )?¤/i.test(clause);
    proven ||= isPaid;
    if (isPaid) charged.push(...mainPrices(clause, own));
  }
  return { proven, charged };
};

const among = (prices: Price[], price: Price) => prices.some((one) => isSame(one, price));

const chargesInTable = (pieces: Piece[], lent?: Lent): Proof => {
  const proofs = pieces.map(proofIn);
  const isDated = pieces.some(({ words }) => /\b(?:amount|date) paid\b|\bpaid (?:on )?◷/i.test(words));
  const isOpen = (words: string) =>
    isUnsettled(words) && !(isDated && /\bdue\b/i.test(words) && !words.includes("¤"));
  const hasHeading = pieces.some(({ words }) => paidHeading.test(words));
  const isVoid = pieces.some(
    ({ words }) =>
      isUndone(words) || isOpen(words) || unpaidCell.test(words) || (hasHeading && noCell.test(words)),
  );
  if (isVoid) return { proven: false, charged: [] };
  const proven =
    proofs.some((proof) => proof.proven) ||
    pieces.some(({ words }) => paidCell.test(words) && !isAgainst(words));
  const own = proofs.flatMap(({ charged }) => charged);
  if (!proven && !lent) return { proven, charged: own };
  const isUnclear = !proven && lent === "bare";
  const rows = pieces.map(({ words, prices }) => ({
    words,
    prices:
      isAgainst(words) || isAdvert(words) || (isUnclear && !/¤(?:\/\w+)?\.?$/.test(words))
        ? []
        : mainPrices(words, prices),
  }));
  const paid = rows.some(({ words, prices }) => prices.length > 0 && paidAmount.test(words));
  const isTotal = ({ words, prices }: Piece) => prices.length > 0 && (paid ? paidAmount : total).test(words);
  const totals = rows.filter(isTotal).flatMap(({ prices }) => prices);
  const lastTotal = rows.findLastIndex(isTotal);
  const isBelow = (price: Price) =>
    totals.some(({ amount, currency }) => currency === price.currency && price.amount <= amount);
  const items = rows.flatMap(({ prices }, index) => (index < lastTotal ? prices.filter(isBelow) : []));
  const all = pieces.flatMap(({ words, prices }) => mainPrices(words, prices));
  const [first] = all;
  const single =
    first && all.every((price) => isSame(price, first)) ? rows.flatMap(({ prices }) => prices) : [];
  const found = totals.length > 0 ? [...totals, ...items] : single;
  const allowed = proven || !Array.isArray(lent) ? found : found.filter((price) => among(lent, price));
  return { proven, charged: [...own, ...allowed] };
};

const readCharges = (message: Message): Price[] => {
  const subject = markFacts(message.headers.subject ?? "");
  const parts = partsOf(message.text ?? "");
  const pieces = [subject, ...parts.flatMap((part) => part.pieces)];
  const isFree = pieces.some(
    ({ words }) => paysNothing.some((form) => form.test(words)) && !besideNothing.test(words),
  );
  if (isFree || isUndone(subject.words) || unsettled.test(subject.words) || coming.test(subject.words))
    return [];
  const isLost = parts.map((part) => part.pieces.some(({ words }) => isUndone(words)));
  const isWaiting = parts.map((part) =>
    part.pieces.some(({ words }) => isUnsettled(words) || putOff.test(words)),
  );
  const isDoubtful = parts.map(
    (part, index) =>
      isLost[index] ||
      isWaiting[index] ||
      part.pieces.some(({ words }) => isComing(words) || isAdvert(words)),
  );
  const proofs = parts.map(({ isTable, pieces: own }) => {
    if (isTable) return chargesInTable(own);
    const [sentence] = own;
    return sentence ? proofIn(sentence) : { proven: false, charged: [] };
  });
  const isPlain = ({ isTable, pieces: own }: Part) =>
    (isTable || own.some(({ words }) => renewed.test(words))) &&
    !own.some(({ words }) => doubted.test(words));
  const firstDoubt = parts.findIndex((part, index) => isDoubtful[index] || !isPlain(part));
  const subjectProof = proofIn(subject);
  const lentTo = (index: number): Lent | undefined => {
    const below = isDoubtful[index + 1] ? undefined : parts[index + 1];
    if (
      below?.pieces.some(({ words }) =>
        /^(?:this|your) invoice (?:is|was|has been) paid(?: in full| on ◷)?\W*$/i.test(words),
      )
    )
      return "all";
    for (let above = index - 1; above >= Math.max(0, index - nearby); above--) {
      const proof = proofs[above];
      if (proof?.proven)
        return parts[above]?.pieces.some(({ prices }) => prices.length > 0) ? proof.charged : "all";
      if (isDoubtful[above]) return undefined;
      if (parts[above]?.isTable) break;
    }
    return subjectProof.proven && (firstDoubt < 0 || firstDoubt > index) ? "bare" : undefined;
  };
  const undonePrices = pieces.flatMap(({ words, prices }) => (isUndone(words) ? prices : []));
  const charged = parts.flatMap(({ isTable, pieces: own }, index) => {
    const around = [isLost.slice(Math.max(0, index - 2), index), isLost.slice(index + 1, index + 1 + nearby)];
    if (around.flat().includes(true) || isWaiting.slice(index + 1, index + 1 + nearby).includes(true))
      return [];
    return isTable ? chargesInTable(own, lentTo(index)).charged : (proofs[index]?.charged ?? []);
  });
  const isRefuted = [...isLost, ...isWaiting].includes(true);
  return [...(isRefuted ? [] : subjectProof.charged), ...charged].filter(
    (price) => !among(undonePrices, price),
  );
};

const knownCharges = new WeakMap<Message, Price[]>();
const chargesOf = (message: Message) => {
  const charges = knownCharges.get(message) ?? readCharges(message);
  knownCharges.set(message, charges);
  return charges;
};
const tellsOfCharge = (message: Message, price: Price) => among(chargesOf(message), price);

const provenPrice = (messages: Message[], said: string | null, isTrial: boolean) => {
  const [price, ...more] = pricesIn(said ?? "");
  if (!price || more.length > 0) return undefined;
  const same = (prices: Price[]) => prices.find((found) => isSame(found, price));
  const charged = same(messages.flatMap(chargesOf));
  if (charged) return charged;
  const stated = same(messages.flatMap((message) => pricesIn(wordsOf(message))));
  const newest = messages.find((message) => chargesOf(message).length > 0);
  if (!stated || isTrial || !newest || shows(wordsOf(newest), price)) return stated;
  const [paid, ...others] = chargesOf(newest);
  return others.every((other) => isSame(other, paid)) ? paid : stated;
};

const provenRise = (messages: Message[], said: string | null, price: Price) => {
  const [before, ...more] = pricesIn(said ?? "");
  const newest = messages.find((message) => tellsOfCharge(message, price))?.at ?? 0;
  if (!before || more.length > 0 || before.currency !== price.currency || before.amount >= price.amount)
    return undefined;
  return messages
    .filter((message) => message.at < newest && !tellsOfCharge(message, price))
    .flatMap(chargesOf)
    .find((found) => isSame(found, before));
};

const offered = whole(
  "save",
  "offers?",
  "deals?",
  "only",
  "get",
  "join",
  "try",
  "upgrade",
  "switch",
  "subscribe",
  "come back",
  "miss you",
  String.raw`promo\w*`,
);
const notPlan = whole(
  "(?<!in )orders?(?! (?:number|date|id|receipt)\\b)",
  "refund(?:ed)?",
  "trial",
  "gift(?:ed|s)?",
  "quot(?:es?|ation)",
  "estimate",
);
const ongoing = anyOf(
  String.raw`(?<!\b(?:not|longer)|n't) (?:auto-?)?renews?\b`,
  String.raw`\b(?:renewal|recurring|auto-?renewing|(?:new|current) price|price (?:change|increase))\b`,
  String.raw`\bnext (?:payment|charge|bill|billing|invoice)\b`,
  renewed.source,
  String.raw`\b(?:continues|changes to|increases to|goes up|goes from)\b`,
  String.raw`\byour (?:\S+ ){0,4}(?:plan|subscription|membership) costs\b`,
);

const piecesOf = (message: Message) => [
  markFacts(message.headers.subject ?? ""),
  ...partsOf(message.text ?? "").flatMap(({ pieces }) => pieces),
];

const partsThatAsk = (message: Message, price: Price) =>
  isUndone(markFacts(message.headers.subject ?? "").words)
    ? []
    : partsOf(wordsOf(message)).filter(
        ({ pieces }) =>
          pieces.some(({ prices }) => among(prices, price)) && !pieces.some(({ words }) => isUndone(words)),
      );
const stillAsks = (message: Message, price: Price) => partsThatAsk(message, price).length > 0;

const goesOn = (message: Message, price: Price) => {
  const isOther = ({ words }: Piece) => notPlan.test(words) || offered.test(words);
  return (
    !isOther(markFacts(message.headers.subject ?? "")) &&
    piecesOf(message).some(({ words }) => ongoing.test(words)) &&
    partsThatAsk(message, price).some(({ pieces }) => !pieces.some(isOther))
  );
};

const offersTrial =
  /\b(?:start|try|claim|get|begin|activate|redeem|enjoy) (?:(?:your|an?|our|the|this) )?(?:\S+ ){0,3}trial\b/i;
const startedTrial = anyOf(
  String.raw`\byour (?:\S+ ){0,4}trial\b(?: \S+){0,6}? (?:started|begun|activated|confirmed|is (?:now )?active)\b`,
  String.raw`\byou(?:'ve| have)? (?:just )?(?:started|begun|activated|signed up for) (?:\S+ ){0,5}trial\b`,
  String.raw`\bwelcome to your (?:\S+ ){0,4}trial\b`,
  String.raw`\byou(?:'re| are) (?:now )?on (?:\S+ ){0,4}trial\b`,
);
const runningTrial = anyOf(
  String.raw`\byour (?:\S+ ){0,4}trial\b(?: \S+){0,6}? (?:runs|lasts|ends|expires|will (?:end|expire)|is (?:ending|about to end))\b`,
);
const tellsOfTrial = (message: Message) => {
  const said = piecesOf(message).filter(
    ({ words }) => !/\?$|\b(?:if|once|when|not|never)\b|n't\b/i.test(words),
  );
  const isOffer = said.some(({ words }) => offersTrial.test(words));
  return said.some(({ words }) => startedTrial.test(words) || (!isOffer && runningTrial.test(words)));
};
const onlyOffersTrial = (messages: Message[]) =>
  messages.some((message) => offersTrial.test(wordsOf(message))) && !messages.some(tellsOfTrial);

const unit = "months?|mo|years?|yr|weeks?|wk|quarters?";
const adverb = "(?<!(?:semi|bi)-)(?:monthly|yearly|annual(?:ly)?|weekly|quarterly)";
const howMany = String.raw`(?:(\d+|one|two|three|four|six|twelve)[ -])?`;
const besideRhythm = String.raw`(?! (?:ago|free|trial|newsletter|report|update|digest|summary|statement|emails?|tips)\b)`;
const afterPrice = new RegExp(
  String.raw`^(?: [A-Z]{3}\b)? ?(?:[/(,–—-] ?)?(?:(?:is|was|billed|charged|paid|due|recurring|for|per|an?|each|every|once) ){0,4}${howMany}(${unit}|${adverb})\b${besideRhythm}`,
  "i",
);
const beforePrice = new RegExp(String.raw`\b(?:billed|charged|paid) (${adverb}) (?:at|as|for) $`, "i");
const rhythm = new RegExp(
  String.raw`(?:(?<!\b(?:days|hours|times) )\b(?:each|every|per) |\b(?=(?:one|1)[ -])|\/ ?)${howMany}(${unit})\b${besideRhythm}|\b(${adverb}|(?:month|year|week|quarter)(?= (?:plan|subscription|membership)))\b${besideRhythm}`,
  "gi",
);
const periodFrom = (count: string | undefined, name: string): Service["period"] => {
  const word = name.toLowerCase();
  if (/^(?:12|twelve)$/i.test(count ?? "") && word.startsWith("mo")) return "year";
  if (count && !/^(?:1|one)$/i.test(count)) return "other";
  if (word.startsWith("mo")) return "month";
  if (/^[ya]/.test(word)) return "year";
  return word.startsWith("w") ? "week" : "other";
};
const billing = whole("plan|subscription|membership|billed|billing|charged?|pay|paid|payment|renews?|price");
const periodsIn = ({ words }: Piece) => {
  const isBilling = billing.test(words);
  if (offered.test(words) || (!isBilling && spoken.test(words))) return [];
  return [...words.matchAll(rhythm)].flatMap(([, count, name, adverbial]) =>
    isBilling || adverbial ? [periodFrom(count, name ?? adverbial ?? "")] : [],
  );
};
const periodsBeside = ({ words, prices }: Piece, price: Price) => {
  const gaps = words.split("¤");
  return prices.flatMap((found, index) => {
    if (!isSame(found, price)) return [];
    const [, count, after] = afterPrice.exec(gaps[index + 1] ?? "") ?? [];
    const name = after ?? beforePrice.exec(gaps[index] ?? "")?.[1];
    return name ? [periodFrom(count, name)] : [];
  });
};

const provenPeriod = (messages: Message[], price: Price): Service["period"] => {
  const pieces = messages.filter((message) => shows(wordsOf(message), price)).flatMap(piecesOf);
  const isAlone = ({ prices }: Piece) => prices.every((found) => isSame(found, price));
  const readings = [
    () => pieces.flatMap((piece) => periodsBeside(piece, price)),
    () => pieces.filter((piece) => piece.prices.length > 0 && isAlone(piece)).flatMap(periodsIn),
    () => pieces.filter(isAlone).flatMap(periodsIn),
  ];
  const isTotal = messages.some(
    (message) => shows(wordsOf(message), price) && /\b(?:tax|vat|gst)\b/i.test(wordsOf(message)),
  );
  const isDearer = ({ prices }: Piece) => prices.some(({ amount }) => amount > price.amount);
  if (isTotal) readings.push(() => pieces.filter((piece) => !isDearer(piece)).flatMap(periodsIn));
  for (const read of readings) {
    const [period, ...more] = new Set(read());
    if (period) return more.length > 0 ? "other" : period;
  }
  return "other";
};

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

const trialEndIn = (messages: Message[]) => {
  const ends = messages.flatMap((message) =>
    wordsOf(message)
      .split(/\n|(?<=[.!?]) /)
      .filter((words) => /\b(?:trial|it)\b.*\b(?:until|through|ends?|ending|expires?)\b/i.test(words))
      .flatMap((words) => [...daysIn(words, message.at, { ...trialRange, back: 0 })]),
  );
  const [end, ...more] = new Set(ends);
  return more.length > 0 ? undefined : end;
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

type SiteOpening = { type: "use-site"; site: string };
type Place = { openings: SiteOpening[]; link?: string; login?: Login };
type Parts = { logins: () => Login[] | Promise<Login[]>; test?: TestPlaces; now?: () => number };

const areSigned = (messages: Message[], domain: string | undefined) =>
  domain !== undefined && messages.every((message) => signers(message).includes(domain));

const placeFor = (sender: Sender, messages: Message[], logins: Login[], test?: TestPlaces): Place => {
  const { domain, address } = sender;
  const page = fixedPageFor(address)?.page;
  if (!domain || (!page && isShared(domain))) return { openings: [] };
  const unsure = { openings: [], ...(page ? { link: page } : {}) };
  if (!areSigned(messages, domain)) return unsure;
  const fixedHost = page && new URL(page).host;
  const fits = (site: string) =>
    fixedHost ? site === fixedHost : isWithin(site.replace(/:\d+$/, ""), domain);
  const login = logins.find(({ site }) => fits(site));
  const site = login?.site ?? test?.sites.find(fits) ?? fixedHost ?? domain;
  const sites = [site, ...(site === domain ? [`www.${site}`] : [])];
  const openings = sites.map((name) => ({ type: "use-site" as const, site: name }));
  if (!canOpen({ openings, details: [], ...(login ? { login } : {}) }, test)) return unsure;
  const link = page ?? `${test?.sites.includes(site) ? "http" : "https"}://${site}/`;
  return { openings, link, ...(login ? { login } : {}) };
};

const nameFor = (said: string, { key, name, domain }: Sender, messages: Message[]) => {
  const short = nameFrom(said);
  const words = [name, ...messages.map(wordsOf)].join("\n").replace(/\s+/g, " ").toLowerCase();
  const sites = short.toLowerCase().match(/[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu) ?? [];
  const isOwn = sites.every((site) => domain !== undefined && isWithin(site, domain));
  if (short && isOwn && words.includes(short.toLowerCase())) return short;
  return key === domain && !isShared(domain) ? domain : undefined;
};

const plainWords = "premium|pro|plus|basic|standard|monthly|annual|yearly|weekly|paid|free|family|individual";
const planWords = "subscription|membership|plan|trial|automatic payments?|recurring payments?";
const otherThing =
  "orders?|payments?|charges?|purchases?|deliver(?:y|ies)|bookings?|appointments?|gifts?|add-?ons?";
const conditional = whole("if|when|once|unless|whether|after(?! ◷)|as soon as|in case|should|how|what|why");
const unsaid = whole(
  "would|could|may|might|not|never|yet|to (?:confirm|have|get|make|be)|said|thinks?|thought|by mistake|in error",
);
const takenBack = anyOf(
  String.raw`\b(?:declined|expired|failed|unsuccessful|reactivated|resumed|restored|reinstated|welcome back|active again|continues|(?:plan|subscription|membership) starts)\b`,
  String.raw`\b(?:is|still|now) active\b(?! (?:until|till|through|for)\b)`,
  String.raw`\b(?:(?:moved|switched) (?:you )?to|you now have|new (?:plan|subscription))\b`,
  String.raw`(?:\bnot|n't) (?:\w+ ){0,2}cancell?ed\b`,
  String.raw`(?:^|\b(?:please|must|need to|to) )confirm (?:(?:your|the|this) )?(?:cancell?ation|request|to cancel|that you)\b`,
);

const startedAgain = whole(
  "(?:reactivat|resum|restor|reinstat|restart|(?:re-?)?join|(?:re-?)?subscrib)(?:ed|ing)",
  "(?<!always )welcome(?! to (?:write|contact|reply|call|ask)\\b)",
  "active again",
  "(?:is|now|again) active(?! (?:until|till|through|for)\\b)",
  "sign(?:ed|ing) up",
  "you(?:'ve| have)? (?:just )?renewed",
  "you(?:'re| are) back",
  "undone",
  "un-?cancell?ed",
  "(?:order|plan|subscription|membership|trial) (?:(?:is|was|has been) confirmed|starts|(?:has |was )?started|begins|has begun)",
  "new (?:plan|subscription|membership)",
);
const saysStarted = (message: Message) =>
  piecesOf(message).some(
    ({ words }) =>
      !words.endsWith("?") &&
      !conditional.test(words) &&
      clausesOf(words).some(
        (clause) => startedAgain.test(clause) && !/\b(?:no longer|not|never)\b/i.test(clause),
      ),
  );

const endedIn = (isBare: boolean) => {
  const named = `(?:(?:your|the|this) )?(?:(?:${plainWords}) ){0,3}ThisOne(?: (?:${plainWords})){0,3}(?: (?:${planWords}))?`;
  const bare = `(?:your|the|this) (?:(?:${plainWords}) ){0,3}(?:${planWords})`;
  const service = String.raw`(?:${bare} (?:to|for|of|with) ${named}|${named}${isBare ? `|${bare}` : ""})(?! (?:\S+ )?(?:${otherThing})\b)`;
  const thing = String.raw`(?<!\b(?:at|by|from|with|in|for|to|on|of|cancel|pause) |'s )\b${service}`;
  const verb = "(?:(?:now|just|successfully|recently|already|also|been) ){0,2}cancell?ed";
  const confirmed = String.raw`(?:(?:is|was|has been) )?(?:confirmed|completed?|successful|processed)\b`;
  return anyOf(
    String.raw`${thing} (?:is|was|has|are|were|have) ${verb}\b(?! (?:for|by (?!you\b)))`,
    String.raw`\b(?:you|we)(?:'ve| have)? ${verb} ${service}`,
    String.raw`^\W*${thing} cancell?ed\W*$`,
    `${thing} cancell?ation ${confirmed}`,
    String.raw`\bcancell?ation of ${service} ${confirmed}`,
    `(?:${thing}|^${isBare ? "it" : "ThisOne"}) stopped`,
  );
};
const stops =
  /\b(?:will not|won't|will no longer|does not|doesn't) (?:automatically |auto-?)?renew\b(?! (?:at|for|until|before|with|without)\b)/gi;

const withNames = (text: string, name: string, others: string[]) => {
  const names = [...others, name]
    .toSorted((a, b) => b.length - a.length)
    .map((one) => one.replace(/[.*+?]/g, String.raw`\$&`));
  return text.replace(
    new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${names.join("|")})(?![\p{L}\p{N}])`, "giu"),
    (found) => (found.toLowerCase() === name.toLowerCase() ? "ThisOne" : "OtherOne"),
  );
};

const confirmsCancellation = (message: Message, name: string, others: string[]) => {
  const rename = (text = "") => withNames(text, name, others);
  const renamed = {
    ...message,
    headers: { subject: rename(message.headers.subject) },
    text: rename(message.text),
  };
  const { name: from, address } = senderOf(message);
  const all = wordsOf(renamed);
  const isBare = `${rename(`${from} ${address}`)}\n${all}`.includes("ThisOne") && !all.includes("OtherOne");
  const ended = endedIn(isBare);
  const pieces = piecesOf(renamed);
  return (
    !pieces.some(({ words }) => takenBack.test(words)) &&
    pieces.some(
      ({ words }) =>
        !words.endsWith("?") &&
        !conditional.test(words) &&
        clausesOf(words.replace(stops, "stopped")).some(
          (clause) => ended.test(clause) && !unsaid.test(clause),
        ),
    )
  );
};

type Subscription = {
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

const keyOf = (sender: Sender, name: string) => `${sender.key} ${plainName(name)}`;
const messagesOf = (sender: Sender, said: Service) =>
  sender.messages.filter((_message, index) => said.messages.includes(index));

const check = (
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
      period: price && said.period !== "other" ? provenPeriod(messages, price) : "other",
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

const isListed = (subscription: Subscription) => {
  const { isTrial, isCharged, messages, price } = subscription;
  const isActive = isTrial || isCharged || messages.some((message) => price && goesOn(message, price));
  return isActive && !isOver(subscription);
};

const keysOfOthers = (sender: Sender, services: Service[]) =>
  services.flatMap((said) => {
    const messages = messagesOf(sender, said);
    const name = nameFor(said.name, sender, messages);
    return said.kind === "other" && name && messages.length > 0 ? [keyOf(sender, name)] : [];
  });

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

const longestDelay = 7 * day;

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

const mailsAfter = ({ messages, sender }: Subscription, time: number) =>
  [...new Set([...messages, ...sender.messages])].filter(({ at }) => at > time);
const isAbout = ({ messages, name }: Subscription, message: Message) =>
  messages.includes(message) || wordsOf(message).toLowerCase().includes(name.toLowerCase());

const isChargedAfter = (subscription: Subscription, cancelledAt: number) => {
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

const toFound = (work: Work, subscription: Subscription, now: number): Found => {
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

const isOver = (subscription: Subscription) => {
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
  return {
    found: listed.map((subscription) => toFound(work, subscription, time)),
    over: [
      ...new Set([
        ...joined.flatMap(({ joinedKeys }) => joinedKeys),
        ...joined.filter(isOver).map(({ key }) => key),
        ...answers.flatMap(({ sender, services }) => keysOfOthers(sender, services)),
      ]),
    ].filter((key) => !kept.has(key)),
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
  const { shows } = await judgeLastPage(work, {
    instructions: pageInstructions,
    schema: LastPage,
    about: { service: company },
  }).catch(() => ({ shows: "unclear" as const }));
  if (shows === "ended") return result;
  const problem = {
    pause: `The last page speaks of a pause, so ${company} is not cancelled`,
    discount: `The last page speaks of a discount or another plan, so ${company} is not cancelled`,
    active: `The last page shows that ${company} is still active`,
    unclear: `DeClawter could not see on the last page that ${company} is cancelled. Check it on the site`,
  };
  return { ...result, status: "failed", summary: problem[shows] };
};

const remove = async (work: Work, { company }: Finding, test?: TestPlaces): Promise<Result> => {
  const { openings, login, start: link } = work.job.plan;
  const [site] = openings.flatMap((opening) => (opening.type === "use-site" ? [opening.site] : []));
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
