import {
  dayFirst,
  digitsOnly,
  monthFirst,
  type Price,
  priceFrom,
  pricePattern,
  yearFirst,
} from "./prices-and-dates.ts";

export const anyOf = (...words: string[]) => new RegExp(`(?:${words.join("|")})`, "iu");
export const whole = (...words: string[]) => anyOf(String.raw`\b(?:${words.join("|")})\b`);

const notPayment = String.raw`(?! (?:plans?|memberships?|subscriptions?|versions?|features?|tiers?|accounts?|monthly|annually|yearly|weekly|every|each|per)\b)`;
const notYet = String.raw`(?! (?:automatically|within|by (?:direct|bank|automatic))\b)`;
const taken = "(?:charged|billed|debited|deducted|collected)";
export const strong = anyOf(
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
export const weak = anyOf(
  String.raw`\bconfirms your (?:\w+ )?payment\b`,
  String.raw`(?<!\b(?:on|upon|of) )\breceipt\b`,
  String.raw`\bthank(?:s| you)(?: \w+){0,2} for (?:your|the) (?:\w+ )?(?:payment|purchase|order)\b`,
  String.raw`\byou(?:'ve| have)? (?:\w+ )?(?:purchased|bought|ordered)\b`,
  String.raw`\b(?:payment|order|purchase) (?:confirmation|(?:is |has been )?confirmed)\b`,
  String.raw`\binvoice (?:\S+ )?(?:is |has been )?paid\b${notYet}`,
);
export const renewed = /\b(?:(?:has|have) (?:been )?|was )renewed\b/i;
export const paidCell = anyOf(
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
export const unsettled = whole(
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
export const coming = anyOf(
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
export const isAdvert = (words: string) =>
  advertWords.test(words) || /\bfrom ¤|¤[^¤]{0,20} from ◷/i.test(words);
export const spoken = whole(
  "you|we|our|us|it|is|are|was|were|be|been|has|have|had|do|does|did|can|could|will|would|should|must",
  "get|costs?|pays?|buy|try|upgrade|switch|choose|starts?|enjoy|join|add|see|save|goes|go|changes?|increases?|needs?",
);
export const doubted = whole(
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
export const total = whole("total", "amount", "paid", "charged", "payment");
export const paidAmount = whole("paid", "charged");
export const putOff =
  /\b(?:this|the) (?:payment|charge|amount|total)\b.{0,20} will (?!appear|show)|(?:\bwill|'ll)\b.{0,20} charged?\b.{0,40} (?:when|once|as soon as|after)\b/i;
export const besidePrice =
  /\b(?:tax(?:es)?|vat|gst|hst|(?<!(?:member|subscription|monthly|annual|yearly) |membership )fees?|shipping|tip|discount|off|sav(?:ed?|ings)|credit(?! card)|balance|remaining|instead of|rather than|down from|up from|normally|usually|worth|limit|points|cash ?back)\b/i;
export const withTax =
  /\b(?:incl(?:uding|udes|uded)?|inc|with)\.? (?:vat|tax(?:es)?|gst)\b|\b(?:vat|tax|gst) incl(?:uded|\.)?|\bplus (?:applicable )?(?:tax(?:es)?|vat|gst)\b(?! ?(?:of )?¤)/gi;
export const paysNothing = [
  /\b(?:total|pay|paid|charged|amount|price|payments?|today)\b[^¤∅]{0,30}∅/i,
  /∅(?: was| has been)? (?:charged|paid)\b/i,
];
export const besideNothing = whole(
  "due|tax|vat|gst|sav(?:ed?|ings)|discount|refund(?:ed)?|balance|remaining|fees?|shipping|outstanding|credit",
);
export const unpaidCell = /\bpaid:? (?:no|not|false|none|never|0(?![.,]?\d)|[-–—✗✘❌×])(?!\w)/i;
export const paidHeading = /^paid\??:?$/i;
export const noCell = /^(?:no|false|none|not yet|[✗✘❌×])$/i;

export type Piece = { words: string; prices: Price[] };
export type Part = { isTable: boolean; pieces: Piece[] };
export type Lent = Price[] | "all" | "bare";
export type Proof = { proven: boolean; charged: Price[] };

const longestRow = 100;
const longestJoined = 300;
export const nearby = 3;

export const markFacts = (text: string) => {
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

export const partsOf = (text: string): Part[] => {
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

export const clausesOf = (words: string) =>
  words.split(/[,;()–—|]| - |\b(?:and|but|while|because|which|so)\b/i).map((clause) => clause.trim());

export const isUndone = (words: string) =>
  !words.endsWith("?") &&
  clausesOf(words).some(
    (clause) => undone.test(clause) && !onlyPossible.test(clause) && !/^refund$/i.test(clause),
  );
export const isUnsettled = (words: string) =>
  (unsettled.test(words) && !harmless.test(words) && !words.includes("∅")) || /\bpaid by ◷/i.test(words);
export const isComing = (words: string) =>
  /'ll\b|\b(?:will|shall|going to|about to|set to|soon)\b/i.test(words);
export const isAgainst = (words: string) => unsettled.test(words) || coming.test(words) || denied.test(words);
