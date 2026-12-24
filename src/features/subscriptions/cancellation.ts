import { type Message, senderOf } from "../../core/mail.ts";
import { anyOf, clausesOf, whole } from "./charge-words.ts";
import { wordsOf } from "./prices-and-dates.ts";
import { piecesOf } from "./terms.ts";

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
export const saysStarted = (message: Message) =>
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

export const confirmsCancellation = (message: Message, name: string, others: string[]) => {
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
