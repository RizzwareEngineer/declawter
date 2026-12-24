import assert from "node:assert/strict";
import { test } from "node:test";
import { assertFast } from "../testing/speed.ts";
import { argumentsFor, type Command, cover, coverAll, coverLinks, fillIn, shorten } from "./browser.ts";
import type { Details, Plan } from "./types.ts";

const plan: Plan = { title: "", steps: [], openings: [], details: ["email", "full name", "city"] };
const details: Details = { email: ["m@example.com"], "full name": ["Marisol Tenley", "Marisol Q Tenley"] };

test("approved words are filled in, and every other word is refused", () => {
  assert.equal(fillIn("{{ Full Name }} <{{email}}>", plan, details), "Marisol Tenley <m@example.com>");
  assert.throws(() => fillIn("{{phone}}", plan, details), /did not approve sharing their phone/);
  assert.throws(() => fillIn("{{city}}", plan, details), /has not filled in their city/);
  for (const word of ["social security", "email-anything", "emails", "my email", "start"])
    assert.throws(() => fillIn(`{{${word}}}`, plan, details), /no personal detail/, word);
  assert.throws(() => fillIn("{{password}}", plan, details), /no approved login/);
});

test("a form with two name fields gets the first and the last name", () => {
  const longer = { "full name": ["Marisol Q. Tenley"] };
  assert.equal(fillIn("{{last name}}, {{first name}}", plan, longer), "Tenley, Marisol");
  for (const fullName of [
    "Marisol",
    "Marisol Tenley Jr.",
    "Marisol Jr.",
    "Marisol de la Cruz",
    "Marisol Ana Tenley",
    "Tenley, Marisol",
  ]) {
    for (const part of ["first name", "last name"]) {
      const fill = () => fillIn(`{{${part}}}`, plan, { "full name": [fullName] });
      assert.throws(fill, /report "needs-person"/, fullName);
    }
  }
  assert.throws(() => fillIn("{{constructor}}", plan, longer), /no personal detail/);
  assert.throws(() => fillIn("{{first name}}", { ...plan, details: [] }, longer), /did not approve/);
});

test("a login is typed only from what the job was lent, and its user name is covered on the page", () => {
  const signIn = { username: "lamp.reader", password: "openshell:resolve:env:v1_DECLAWTER_PASSWORD" };
  assert.equal(fillIn("{{username}}/{{ Password }}", plan, {}, signIn), Object.values(signIn).join("/"));
  assert.throws(() => fillIn("{{username}}", plan, {}), /no approved login/);
  assert.equal(cover("Hi Lamp.Reader, lamp-reader", {}, "lamp.reader"), "Hi {{username}}, lamp-reader");
  assert.deepEqual(coverAll({ text: ["lamp.reader"] }, {}, "lamp.reader"), { text: ["{{username}}"] });
});

test("the password goes only into fill and only alone, and its placeholder is never taken as text", () => {
  const signIn = { username: "lamp.reader", password: "openshell:resolve:env:v1_DECLAWTER_PASSWORD" };
  const make = (command: Command) => argumentsFor(command, plan, details, signIn);
  for (const text of ["{{password}}", "{{ Password }}"]) {
    assert.deepEqual(make({ command: "fill", target: "e2", text }), ["fill", "e2", signIn.password]);
  }
  for (const command of ["find", "select", "press"] as const) {
    assert.throws(() => make({ command, target: "e2", text: "{{password}}" }), /only with fill/, command);
  }
  for (const text of ["my name is {{password}}", "{{ Password }} ", "{{username}}{{PASSWORD}}"]) {
    assert.throws(() => make({ command: "fill", target: "e2", text }), /only with fill/, text);
  }
  const copies: Command[] = [
    { command: "fill", target: "e2", text: `I am ${signIn.password}` },
    { command: "fill", target: "e2", text: "OPENSHELL:RESOLVE:env:DECLAWTER_PASSWORD" },
    { command: "goto", target: `https://www.example.com/?q=${signIn.password}` },
    { command: "goto", target: `https://www.example.com/?q=${encodeURIComponent(signIn.password)}` },
  ];
  for (const command of copies) assert.throws(() => make(command), /Never copy/, JSON.stringify(command));
});

test("the start link is shown as its name, and a longer link that begins like it stays whole", () => {
  const start = "https://www.example.com";
  const page = `- Page URL: ${start}/\n- /url: ${start}/plans\n"${start}" (${start}/)`;
  assert.equal(
    coverLinks(page, start),
    `- Page URL: {{start}}\n- /url: ${start}/plans\n"{{start}}" ({{start}})`,
  );
});

test("page text shows the names of the details and not their values", () => {
  assert.equal(
    cover("MARISOL Q TENLEY, Marisol Tenley, m@example.com, sam@example.com, Marisol Tenleys", details),
    "{{full name}}, {{full name}}, {{email}}, sam@example.com, {{first name}} Tenleys",
  );
  const forms: [string, string, string][] = [
    [
      "Marisol Tenley",
      "First name: MARISOL  Last name: Tenley",
      "First name: {{first name}}  Last name: {{last name}}",
    ],
    [
      "Marisol de la Cruz",
      "Marisol / de la / Cruz",
      "{{part of the full name}} / de la / {{part of the full name}}",
    ],
    ["Al Tenley", "Al Tenley, Al, Alone", "{{full name}}, Al, Alone"],
    ["Marisol", "Hi Marisol", "Hi {{full name}}"],
    ["Ana Kim", "Dear Kim, Ana", "Dear {{last name}}, {{first name}}"],
    ["Mari First", "Mari First and First", "{{full name}} and {{last name}}"],
  ];
  for (const [fullName, page, covered] of forms)
    assert.equal(cover(page, { "full name": [fullName] }), covered);
  assert.equal(coverAll("Hi, Marisol.", {}), "Hi, Marisol.");
});

test("a detail that holds a shorter one is covered whole", () => {
  assert.equal(
    cover("Marisol Tenley, 12 Lakeside Way", {
      "full name": ["Marisol", "Marisol Tenley"],
      "street address": ["12 Lakeside", "12 Lakeside Way"],
    }),
    "{{full name}}, {{street address}}",
  );
});

test("a command can't carry an option or leave the web", () => {
  const refused: [Command, RegExp][] = [
    [{ command: "click", target: "--config=/tmp/x" }, /start with a dash/],
    [{ command: "fill", target: "e1", text: "-x" }, /start with a dash/],
    [{ command: "goto", target: "file:///etc/passwd" }, /Only web addresses/],
    [{ command: "goto", target: "javascript:alert(1)" }, /Only web addresses/],
    [{ command: "click" }, /needs a target/],
    [{ command: "eval" as Command["command"], target: "1" }, /no command eval/],
  ];
  for (const [command, reason] of refused) assert.throws(() => argumentsFor(command, plan, details), reason);
  assert.deepEqual(argumentsFor({ command: "press", target: "ignored", text: "Enter" }, plan, details), [
    "press",
    "Enter",
  ]);
});

test("a long page is cut and says so", () => {
  assert.equal(shorten("a".repeat(24_000)).length, 24_000);
  assert.match(shorten("a".repeat(24_001)), /The page goes on/);
});

test("a short state name leaves the word that looks like it", () => {
  assert.equal(
    cover("Portland, OR 97201, or in Salem", { state: ["or"] }),
    "Portland, {{state}} 97201, or in Salem",
  );
  assert.equal(cover("oregon and Oregon", { state: ["Oregon"] }), "{{state}} and {{state}}");
});

const saved: Details = {
  email: ["marisol.t@example.com", "larks+home@example.org"],
  phone: ["5550104477", "+44 20 7946 0958"],
  "birth date": ["1990-04-02"],
  "street address": ["482 Larkspur Avenue, Apt 9"],
};

test("a detail is covered in its usual spellings", () => {
  const spelled: [string, string[]][] = [
    [
      "phone",
      [
        "5550104477",
        "555-010-4477",
        "555.010.4477",
        "555 010 4477",
        "(555) 010-4477",
        "(555)010-4477",
        "+1 (555) 010-4477",
        "+15550104477",
        "1-555-010-4477",
        "%2B1%20%28555%29%20010-4477",
        "+44 20 7946 0958",
        "+44 (0)20 7946 0958",
        "020 7946 0958",
      ],
    ],
    [
      "birth date",
      [
        "1990-04-02",
        "04/02/1990",
        "4/2/1990",
        "4/2/90",
        "04/02/90",
        "April 2, 1990",
        "APRIL 2nd, 1990",
        "Apr. 2, 1990",
        "2 Apr 1990",
        "2 April 1990",
        "04%2F02%2F1990",
      ],
    ],
    [
      "street address",
      [
        "482 Larkspur Avenue, Apt 9",
        "482 Larkspur Avenue",
        "482 larkspur ave",
        "482 Larkspur Ave.",
        "482 LARKSPUR AVE APT 9",
        "482 Larkspur Ave #9",
        "482 Larkspur Avenue, Unit 9",
        "482+Larkspur+Ave",
        "482%20Larkspur%20Avenue%2C%20Apt%209",
        "482 Larkspur",
      ],
    ],
    [
      "email",
      [
        "marisol.t@example.com",
        "MARISOL.T@example.com",
        "marisol.t%40example.com",
        "marisol.t%2540example.com",
        "marisol%2Et%40example%2Ecom",
        "marisol.t+shop@example.com",
        "larks+home@example.org",
        "larks%2Bhome%40example.org",
        "larks%252Bhome%2540example.org",
        "larks@example.org",
      ],
    ],
  ];
  for (const [name, forms] of spelled)
    for (const form of forms) {
      const isDotted = form.endsWith(".");
      const covered = `{{${name}}}${isDotted ? "." : ""}`;
      for (const [before, after] of [
        ["", ""],
        ["See ", " now"],
        ["\n", "\n"],
        ["<b>", "</b>"],
        ['{"text":"\\n', '\\n"}'],
        ["https://a.example.net/?q%3D", "&x=1"],
        ["(", ")"],
      ] as const) {
        const short = /^\d+\/\d+\/90$/.test(form) && /%3D|\\n/.test(before);
        if (!short)
          assert.equal(cover(before + form + after, saved), before + covered + after, before + form);
      }
    }
  assert.equal(
    cover("5550104477/020 7946 0958 marisol.t@example.com,larks@example.org", saved),
    "{{phone}}/{{phone}} {{email}},{{email}}",
  );
  assert.equal(cover("5550104477Call", saved), "{{phone}}Call");
  assert.equal(cover("https://a.example.net/04/02/1990/x", saved), "https://a.example.net/{{birth date}}/x");
  assert.deepEqual(coverAll([{ a: "Born 4/2/90" }, 3, null], saved), [{ a: "Born {{birth date}}" }, 3, null]);
});

test("ordinary text is not covered", () => {
  const ordinary = [
    "$482.00",
    "$1,990.04",
    "Total: $5,550.10, tax $44.77",
    "482 items in stock",
    "482 larkspur seeds",
    "Larkspur Avenue is closed",
    "1482 Larkspur Avenue",
    "484 Larkspur Avenue",
    "482 Larkspur Lane",
    "482 Oak Avenue",
    "Open since 482, Larkspur Avenue",
    "Order 555010447",
    "Order 55501044771",
    "Order 1990-0402-17",
    "Tracking 1Z5550104478",
    "(555) 010-4478",
    "+1 (554) 010-4477",
    "555-010-447",
    "+44 20 7946 0959",
    "April 2, 1991",
    "April 12, 1990",
    "April 2",
    "4/3/90",
    "14/2/1990",
    "1990-04-03",
    "1990-04",
    "version 1.4.2.1990",
    "Section 4.2, 1990 edition",
    "4.2.90",
    "marisol.u@example.com",
    "ann.marisol.t@example.com",
    "marisol.t@example.net",
    "larks-home@example.org",
    "clarks@example.org",
    "https://a.example.net/2026/04/02/news?id=482",
    "Mo-Fr 9:00-19:90, 4 to 2",
  ];
  for (const text of ordinary) assert.equal(cover(text, saved), text);
  const common = { "street address": ["12 Spring Street"] };
  for (const text of ["12 Spring Rolls", "12 spring days"]) assert.equal(cover(text, common), text);
});

test("a street is covered without its type when one of its words is rare, and with a hidden character", () => {
  const church = { "street address": ["12 Larkspur Church Road"] };
  assert.equal(cover("at 12 Larkspur Church now", church), "at {{street address}} now");
  assert.equal(cover("12 \u200b Larkspur Church Road", church), "{{street address}}");
});

test("a page is covered in time, whatever it holds", async () => {
  const length = 200_000;
  const fill = (text: string) => text.repeat(Math.ceil(length / text.length)).slice(0, length);
  const pages = [
    ...[
      "Lorem ipsum dolor, sit amet 482 items. ",
      "482 Larkspur ",
      "482 Larkspur Avenue Apt ",
      "marisol.t+",
      "marisol.t%40",
      "(555) 010-4477\n",
      "555 0104 ",
      "5 ",
      "04/02/",
      "April 2, ",
      "%25",
      "%",
      "\\",
      "&amp;",
      ".",
      "m.",
      "é ",
      "½ ",
      "\u0301",
      "\n",
      "a",
      "0",
    ].map(fill),
    `%${fill("25")}`,
    `&${fill("amp;")}`,
    `m${fill(".")}`,
    `marisol.t+${fill("a")}`,
  ];
  for (const page of pages) {
    await assertFast(JSON.stringify(page.slice(0, 12)), () => cover(page, saved));
  }
});
