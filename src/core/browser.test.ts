import assert from "node:assert/strict";
import { test } from "node:test";
import { argumentsFor, type Command, cover, coverAll, coverLinks, fillIn, shorten } from "./browser.ts";
import type { Details, Plan } from "./types.ts";

const plan: Plan = { title: "", steps: [], openings: [], details: ["email", "full name", "city"] };
const details: Details = { email: ["m@example.com"], "full name": ["Marisol Tenley", "Marisol Q Tenley"] };

test("approved words are filled in, and every other word is refused", () => {
  assert.equal(fillIn("{{ Full Name }} <{{email}}>", plan, details), "Marisol Tenley <m@example.com>");
  assert.throws(() => fillIn("{{phone}}", plan, details), /did not approve sharing their phone/);
  assert.throws(() => fillIn("{{city}}", plan, details), /has not filled in their city/);
  for (const other of ["social security", "email-anything", "my email", "start"]) {
    assert.throws(() => fillIn(`{{${other}}}`, plan, details), /no personal detail/, other);
  }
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
