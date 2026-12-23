import type { Message } from "../../core/mail.ts";
import {
  besideNothing,
  besidePrice,
  clausesOf,
  coming,
  doubted,
  isAdvert,
  isAgainst,
  isComing,
  isUndone,
  isUnsettled,
  type Lent,
  markFacts,
  nearby,
  noCell,
  type Part,
  type Piece,
  type Proof,
  paidAmount,
  paidCell,
  paidHeading,
  partsOf,
  paysNothing,
  putOff,
  renewed,
  spoken,
  strong,
  total,
  unpaidCell,
  unsettled,
  weak,
  withTax,
} from "./charge-words.ts";
import { among, isSame, type Price, pricesIn, shows, wordsOf } from "./prices-and-dates.ts";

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
export const chargesOf = (message: Message) => {
  const charges = knownCharges.get(message) ?? readCharges(message);
  knownCharges.set(message, charges);
  return charges;
};
export const tellsOfCharge = (message: Message, price: Price) => among(chargesOf(message), price);

export const provenPrice = (messages: Message[], said: string | null, isTrial: boolean) => {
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

export const provenRise = (messages: Message[], said: string | null, price: Price) => {
  const [before, ...more] = pricesIn(said ?? "");
  const newest = messages.find((message) => tellsOfCharge(message, price))?.at ?? 0;
  if (!before || more.length > 0 || before.currency !== price.currency || before.amount >= price.amount)
    return undefined;
  return messages
    .filter((message) => message.at < newest && !tellsOfCharge(message, price))
    .flatMap(chargesOf)
    .find((found) => isSame(found, before));
};
