import type { Message } from "../../core/mail.ts";

export const day = 24 * 60 * 60_000;

export type Price = { text: string; amount: number; currency: string };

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
export const pricePattern = new RegExp(
  String.raw`(?<![\p{L}\d$€£¥₹.,]|\d['’]|[-−] ?)(?:(${code}) ?)?(${signBefore})? ?(?<!\d (?=\d{3}(?!\d)))(${number})(?: ?(${signAfter})(?![\p{L}\d]| ?\d)|(?!\p{L}))`,
  "gu",
);

const amountOf = (text: string) => {
  const [, whole = "", cents = "0"] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(text) ?? [];
  return Number(`${whole.replace(/[.,'’]/g, "")}.${cents}`);
};

export const priceFrom = (all: string, [before, symbol, digits = "", after]: (string | undefined)[]) => {
  const sign = after ?? symbol;
  const currency = before ?? (sign && (symbols[sign] ?? sign.replace(".", "")));
  return currency ? { text: all.trim(), amount: amountOf(digits), currency } : undefined;
};
export const pricesIn = (text: string): Price[] =>
  [...text.matchAll(pricePattern)].flatMap(([all, ...groups]) => {
    const price = priceFrom(all, groups);
    return price && price.amount > 0 ? [price] : [];
  });

export const wordsOf = (message: Message) => `${message.headers.subject ?? ""}\n${message.text ?? ""}`;

export const isSame = (a: Price | undefined, b: Price | undefined) =>
  a?.amount === b?.amount && a?.currency === b?.currency;
export const shows = (text: string, price: Price) => pricesIn(text).some((found) => isSame(found, price));

const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const month = String.raw`\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?`;
const dayNumber = String.raw`(?<!\d|\d[.,])(\d{1,2})(?:st|nd|rd|th)?(?!\d)`;
const year = String.raw`(?:,? (\d{4})(?!\d))?`;
export const monthFirst = new RegExp(`${month} ${dayNumber}${year}`, "gi");
export const dayFirst = new RegExp(String.raw`${dayNumber}\.? ${month}${year}`, "gi");
export const digitsOnly = /(?<![\d/.])(\d{1,2})([/.])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/g;
export const yearFirst = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;

export const among = (prices: Price[], price: Price) => prices.some((one) => isSame(one, price));

export type Range = { back: number; ahead: number };
export const chargeRange: Range = { back: 20, ahead: 0 };
export const trialRange: Range = { back: 30, ahead: 330 };

export const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);

export const daysIn = (text: string, at: number, { back, ahead }: Range) => {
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

export const inWords = (time: number, withoutYear?: number) =>
  new Date(time).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    ...(new Date(time).getFullYear() === withoutYear ? {} : { year: "numeric" }),
  });
