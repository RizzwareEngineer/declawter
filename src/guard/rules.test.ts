import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { type TestContext, test } from "node:test";
import zlib, { deflateSync, gzipSync } from "node:zlib";
import { type DetailName, type Details, detailNames } from "../core/types.ts";
import { assertFast } from "../testing/speed.ts";
import { fieldsOf } from "./fields.ts";
import { judge, type OutgoingRequest, prepare } from "./rules.ts";

const person: Details = {
  "full name": ["Marisol Tenley"],
  email: ["marisol.tenley@example.com"],
  phone: ["+1 (555) 013-4467"],
  "street address": ["482 Larkspur Avenue, Apt 9"],
  city: ["Springfield"],
  state: ["IL", "Illinois"],
  "zip code": ["62799"],
  "birth date": ["1990-04-02"],
};
const known = prepare(person);

const request = (parts: Partial<OutgoingRequest>): OutgoingRequest => ({
  method: "POST",
  host: "shop.example.com",
  path: "/form",
  query: "",
  headers: [],
  ...parts,
});
const inBody = (body: string, allow: DetailName[] = [], details = known) =>
  judge(details, allow, request({ body }));
const byPlace = (one: string, other: string) =>
  detailNames.indexOf(one as DetailName) - detailNames.indexOf(other as DetailName);
const base64 = (text: string) => Buffer.from(text).toString("base64");
const asGzip = (text: string) => gzipSync(text).toString("base64");
const asZlib = (text: string) => deflateSync(text).toString("base64");
const asUtf16 = (text: string) => Buffer.from(text, "utf16le").toString("base64");
const everyByte = (text: string) =>
  [...Buffer.from(text)].map((byte) => `%${byte.toString(16).padStart(2, "0")}`).join("");
const everyUnit = (text: string) =>
  Array.from(text, (_, at) => `\\u${text.charCodeAt(at).toString(16).padStart(4, "0")}`).join("");
const everyEntity = (text: string) => Array.from(text, (char) => `&#${char.codePointAt(0)};`).join("");

test("a detail is found in each part of a request", () => {
  const places: Partial<OutgoingRequest>[] = [
    { host: "marisol-tenley.shop.example.com" },
    { path: "/people/Marisol_Tenley/edit" },
    { query: "who=marisol+tenley" },
    { headers: [{ name: "x-note", value: "for Marisol Tenley" }] },
    { headers: [{ name: "x-note", value: Buffer.from("for Marisol Tenley") }] },
    { headers: [{ name: "x-marisol-tenley", value: "1" }] },
    { body: "Dear Marisol Tenley," },
    { method: "Marisol-Tenley" },
  ];
  for (const place of places)
    assert.deepEqual(judge(known, [], request(place)), ["full name"], JSON.stringify(place));
  assert.equal(judge(known, [], request({ body: "" })), "pass");
});

test("a mail that Gmail is asked to send shows each detail in it", () => {
  const mail = [
    `From: =?utf-8?B?${base64("Marisol Te")}?= =?utf-8?B?${base64("nley")}?= <marisol.tenley@example.com>`,
    "To: privacy@example.net",
    "",
    "Name: Marisol Tenley",
    "Phone: +1 (555) 013-4467",
  ].join("\r\n");
  const body = JSON.stringify({ raw: Buffer.from(mail).toString("base64url") });
  assert.deepEqual(inBody(body), ["full name", "email", "phone"]);
  assert.deepEqual(inBody(body, ["full name", "email"]), ["phone"]);
});

test("a detail is found in any letter case and in every encoding", () => {
  const email = "marisol.tenley@example.com";
  const forms = {
    "upper case": email.toUpperCase(),
    percent: email.replace("@", "%40"),
    "percent twice": email.replace("@", "%2540"),
    "every byte percent": everyByte(email),
    "every byte percent twice": encodeURIComponent(everyByte(email)),
    "JSON escape": everyUnit(email),
    "HTML numbers": everyEntity(email),
    "HTML name": email.replace("@", "&commat;"),
    base64: base64(email),
    "base64 of JSON": base64(JSON.stringify({ to: email })),
    "base64 twice": base64(base64(`mail ${email}`)),
    "base64 in a path": `/v1/track/${base64(email)}`,
    "base64 in lines": base64(`${"-".repeat(70)} ${email}`).replace(/(.{76})/, "$1\r\n"),
  };
  for (const [form, text] of Object.entries(forms)) assert.deepEqual(inBody(text), ["email"], form);
  assert.deepEqual(inBody("a=b&who=marisol+tenley"), ["full name"]);
  assert.deepEqual(inBody('{"text":"Hello\\nMarisol Tenley"}'), ["full name"]);
  assert.deepEqual(inBody("C:\\nora blythe", [], prepare({ "full name": ["Nora Blythe"] })), ["full name"]);
});

test("base64 is found at each offset, in both alphabets", () => {
  for (const before of ["", "?", "??"]) {
    const bytes = Buffer.from(`${before}~~~ marisol.tenley@example.com ???>>>`);
    for (const alphabet of ["base64", "base64url"] as const)
      assert.deepEqual(inBody(`x=${bytes.toString(alphabet)}`), ["email"], `${before} ${alphabet}`);
  }
  for (const glued of ["a", "ab", "abc"])
    assert.deepEqual(inBody(`${glued}${base64("marisol.tenley@example.com")}`), ["email"], glued);
  assert.deepEqual(inBody(`${"word ".repeat(2000)}${base64("marisol.tenley@example.com")}`), ["email"]);
});

test("a phone number is found with any separators, with and without the country code", () => {
  for (const phone of [
    "5550134467",
    "15550134467",
    "+15550134467",
    "0015550134467",
    "555-013-4467",
    "(555) 013-4467",
    "+1 555.013.4467",
    "%2B1%20555%20013%204467",
    "tel:555013-4467",
    "5-5-5-0-1-3-4-4-6-7",
    "area=555&prefix=013&line=4467",
  ])
    assert.deepEqual(inBody(phone), ["phone"], phone);
  assert.equal(inBody("order 95550134467, order 55501344670"), "pass");
  for (const stored of ["555 013 4467 ext. 12", "1-555-013-4467"])
    assert.deepEqual(inBody("5550134467", [], prepare({ phone: [stored] })), ["phone"]);
});

test("a phone number is found in separate fields with others between them", () => {
  for (const body of [
    "area=555&country=US&prefix=013&ext=&line=4467",
    "line=4467&x=a&prefix=013&y=b&area=555",
    "a=(555)&x=a&b=013-4467",
    "a=555013&x=a&b=4467",
    "area=%2B1+555&x=a&number=0134467",
    '{"phone":["555","home","013","none","4467"]}',
    '{"tel":{"area":"555","type":"home","number":"0134467"}}',
  ])
    assert.deepEqual(inBody(body), ["phone"], body);
  assert.equal(inBody("area=555&country=US&prefix=013&ext=&line=4467", ["phone"]), "pass");
  for (const body of [
    "area=555&country=US&prefix=014&ext=&line=4467",
    "area=555&x=a&prefix=013",
    '{"timings":[555,20,"013",7,4467]}',
    "area=555&x=a&number=0139821",
    "min=555&x=a&page=013&y=b&line=4467",
  ])
    assert.equal(inBody(body), "pass", body);
  const british = prepare({ phone: ["+44 20 7946 0958"] });
  for (const body of ["code=44&x=a&number=2079460958", "a=4420&x=a&b=7946&y=b&c=0958"])
    assert.deepEqual(inBody(body, [], british), ["phone"], body);
  const two = prepare({ phone: ["555-013-4467", "555-019-2283"] });
  assert.deepEqual(inBody("a=555&x=a&b=019&y=b&c=2283", [], two), ["phone"]);
  assert.equal(inBody("a=555&x=a&b=019&y=b&c=4467", [], two), "pass");
});

const hashKinds = ["md5", "sha1", "sha256"];
const hash = (kind: string, text: string) => createHash(kind).update(text).digest("hex");

test("the hashes of a phone number are found with and without the country code", () => {
  for (const kind of hashKinds)
    for (const digits of ["5550134467", "15550134467", "+15550134467"]) {
      const body = `v=1&ph=${hash(kind, digits)}`;
      assert.deepEqual(inBody(body), ["phone"], `${kind} ${digits}`);
      assert.deepEqual(inBody(body.toUpperCase()), ["phone"], `${kind} ${digits}`);
      assert.equal(inBody(body, ["phone"]), "pass", `${kind} ${digits}`);
    }
  assert.equal(inBody(`ph=${hash("sha256", "5550134468")}`), "pass");
  const british = prepare({ phone: ["+44 20 7946 0958"] });
  for (const digits of ["442079460958", "+442079460958", "02079460958"])
    assert.deepEqual(inBody(hash("sha256", digits), [], british), ["phone"], digits);
});

test("the hashes of a first and a last name are found in one request", () => {
  for (const kind of hashKinds) {
    const [first, last] = [hash(kind, "marisol"), hash(kind, "tenley")];
    assert.deepEqual(inBody(`fn=${first}&x=1&ln=${last}`), ["full name"], kind);
    assert.deepEqual(judge(known, [], request({ query: `ud[fn]=${first}`, body: `{"ln":"${last}"}` })), [
      "full name",
    ]);
    assert.equal(inBody(`fn=${first}&x=1&ln=${last}`, ["full name"]), "pass", kind);
    assert.equal(inBody(`fn=${first}&x=1&ln=${hash(kind, "other")}`), "pass", kind);
    assert.equal(inBody(`ln=${last}`), "pass", kind);
  }
  const accented = prepare({ "full name": ["Zoé Müller"] });
  for (const [first, last] of [
    ["zoé", "müller"],
    ["zoe", "muller"],
  ] as const)
    assert.deepEqual(
      inBody(`fn=${hash("sha256", first)}&ln=${hash("sha256", last)}`, [], accented),
      ["full name"],
      first,
    );
});

test("a birth date is found in the usual orders", () => {
  for (const date of [
    "1990-04-02",
    "1990/4/2",
    "04/02/1990",
    "4/2/1990",
    "02.04.1990",
    "2.4.1990",
    "April 2, 1990",
    "Apr 2nd, 1990",
    "2 April 1990",
    "02-Apr-1990",
    "19900402",
    "04021990",
    "1990-04-02T00:00:00Z",
    "04%2F02%2F1990",
    "month=4&day=2&year=1990",
    '{"born":{"year":1990,"month":4,"day":2}}',
  ])
    assert.deepEqual(inBody(date), ["birth date"], date);
  for (const other of ["1990-04-12", "14/02/1990", "April 2, 1991", "119900402"])
    assert.equal(inBody(other), "pass", other);
  const september = prepare({ "birth date": ["1990-09-05"] });
  for (const date of ["Sep 5, 1990", "Sept 5, 1990", "5 September 1990"])
    assert.deepEqual(inBody(date, [], september), ["birth date"], date);
});

test("a full name is found in each order and in separate form fields", () => {
  for (const name of [
    "Marisol Tenley",
    "Tenley, Marisol",
    "MarisolTenley",
    "Marisol Q. Tenley",
    "first=Marisol&last=Tenley",
    "last=Tenley&middle=&first=Marisol",
    "first=Marisol&company=none&last=Tenley",
    '{"first":"Marisol","age":3,"last":"Tenley"}',
    `data=${encodeURIComponent('{"first":"Marisol","age":3,"last":"Tenley"}')}`,
    "first=%4Darisol&x=1&last=T%65nley",
    '--b\r\nContent-Disposition: form-data; name="a"\r\n\r\nMarisol\r\n--b\r\nContent-Disposition: form-data; name="b"\r\n\r\nTenley\r\n--b--\r\n',
  ])
    assert.deepEqual(inBody(name), ["full name"], name);
  assert.deepEqual(judge(known, [], request({ query: "first=Marisol", body: "x=1&last=Tenley" })), [
    "full name",
  ]);
  for (const part of ["first=Marisol", "Marisol went home", "last=Tenley&x=1"])
    assert.equal(inBody(part), "pass", part);
});

test("a name with more than two words is found without its middle and its suffix", () => {
  const longer = prepare({ "full name": ["Marisol Beth Tenley Jr."] });
  for (const name of [
    "Marisol Beth Tenley Jr.",
    "Marisol Tenley",
    "Marisol B. Tenley",
    "Tenley, Marisol Beth",
    "f=Marisol+Beth&x=1&l=Tenley",
  ])
    assert.deepEqual(inBody(name, [], longer), ["full name"], name);
});

test("a name is found in its other common forms", () => {
  for (const [stored, sent] of [
    ["Marisol Tenley", "first=Marisol+Beth&last=Tenley"],
    ["Marisol Tenley", "x=Marisol+Beth&x=1&surname=Tenley"],
    ["Marisol Tenley", "first=Dr.+Marisol&x=1&last=Tenley"],
    ["Ana Pérez-Lugo", "first=Ana&last=Perez"],
    ["Ana Pérez-Lugo", "first=Ana&x=1&last=Lugo"],
    ["Ana Pérez-Lugo", "Ana Perez"],
    ["Ana Pérez-Lugo", "Ana Pérez-Lugo"],
    ["Søren Ødegård", "Soren Odegard"],
    ["Søren Ødegård", "Søren Ødegård"],
    ["Søren Ødegård", "Soeren Oedegard"],
    ["Łukasz Đurić", "Lukasz Duric"],
    ["Lukasz Duric", "Łukasz Đurić"],
    ["Ægir Œdmann", "Aegir Oedmann"],
    ["Jörg Müller", "Joerg Mueller"],
    ["Jörg Müller", "Jorg Muller"],
    ["Jörg Müller", "first=Joerg&x=1&last=Mueller"],
    ["Käthe Tenley", "Kaethe Tenley"],
    ["Dr. Marisol Tenley", "Marisol Tenley"],
    ["Prof. Dr. Marisol Tenley", "Tenley, Marisol"],
    ["Mrs Marisol Tenley Jr.", "first=Marisol&x=1&last=Tenley"],
  ] as const)
    assert.deepEqual(
      inBody(sent, [], prepare({ "full name": [stored] })),
      ["full name"],
      `${stored}: ${sent}`,
    );
  const word = prepare({ "full name": ["Will Page"] });
  assert.deepEqual(inBody("first=Will+James&x=1&last=Page", [], word), ["full name"]);
  for (const text of ["title=will+call&x=1&type=page", "it will load the page", "page=2", "Will+Young"])
    assert.equal(inBody(text, [], word), "pass", text);
  assert.equal(inBody("first=Ana&x=1&last=Santos", [], prepare({ "full name": ["Ana Pérez-Lugo"] })), "pass");
  const single = prepare({ "full name": ["Young"] });
  assert.deepEqual(inBody("name=Young", [], single), ["full name"]);
  assert.equal(inBody("name=Younger", [], single), "pass");
});

test("an accent, an apostrophe and a hyphen do not hide a name", () => {
  const named = prepare({ "full name": ["Zoé O'Brannigan-Straße"] });
  for (const name of [
    "Zo\u00e9 O'Brannigan-Stra\u00dfe",
    "Zoe\u0301 O\u2019Brannigan-Stra\u00dfe",
    "ZOE OBRANNIGAN STRASSE",
    "Zo%C3%A9+O%27Brannigan-Stra%C3%9Fe",
    "Zo%E9+O%27Brannigan-Stra%DFe",
    "Zo\\u00e9 O'Brannigan-Stra\\u00dfe",
    "Zo&eacute; O&apos;Brannigan&#45;Stra&szlig;e",
    "Zo\u00ade O\u200bBrannigan-Strasse",
    "first=Zo\u00e9&x=1&last=O'Brannigan-Stra\u00dfe",
  ])
    assert.deepEqual(inBody(name, [], named), ["full name"], name);
  const marked = prepare({ "full name": ["Fran\u00e7ois \u00c5str\u00f6m-Ko\u0161\u00f8nen"] });
  const inHtml = "Fran&ccedil;ois &Aring;str&ouml;m-Ko&scaron;&oslash;nen";
  assert.deepEqual(inBody(inHtml, [], marked), ["full name"]);
});

test("a street address is found without its unit and with a short street type", () => {
  for (const street of [
    "482 Larkspur Avenue, Apt 9",
    "482 larkspur ave",
    "482 Larkspur Ave.",
    "number=482&street=Larkspur+Avenue",
  ])
    assert.deepEqual(inBody(street), ["street address"], street);
  assert.equal(inBody("1482 Larkspur Avenue"), "pass");
});

test("a street address is found without its street type", () => {
  for (const text of [
    "482 Larkspur",
    "ship to 482 larkspur, please",
    "482%20Larkspur",
    "address=482+Larkspur",
    '{"to":"482 Larkspur #9"}',
    base64("ship to 482 Larkspur"),
  ])
    assert.deepEqual(inBody(text), ["street address"], text);
  assert.equal(inBody("482 Larkspur", ["street address"]), "pass");
  const main = prepare({ "street address": ["482 Main Street"] });
  for (const text of [
    "count=482&main=1",
    '{"count":482,"main":true}',
    "count%22%3A482%2C%22main%22",
    "id=482&view=main",
    "482 maintenance items",
    "/482/main",
  ])
    assert.equal(inBody(text, [], main), "pass", text);
  assert.equal(inBody("482 E", [], prepare({ "street address": ["482 E Street"] })), "pass");
  const mail = prepare({ "street address": ["482 Larkspur Avenue"], email: ["482.larkspur@example.com"] });
  assert.equal(inBody("482.larkspur@example.com", ["email"], mail), "pass");
});

test("a street address is found in separate fields with others between them", () => {
  for (const body of [
    "street_number=482&unit=9&street_name=Larkspur+Ave",
    '{"houseNumber":"482","apt":"9","street":"Larkspur Avenue","zip":"62798"}',
    '{"address":{"number":482,"unit":"9","road":"Larkspur"}}',
    "street=Larkspur&x=1&number=482",
    "street_number=482&predir=&name=Larkspur&type=Ave",
    "a=482&x=1&b=Larkspur+Ave+Apt+9",
    "house=482&x=1&line1=Larkspur+Apt+9",
  ])
    assert.deepEqual(inBody(body), ["street address"], body);
  assert.deepEqual(judge(known, [], request({ path: "/street/larkspur/number/482" })), ["street address"]);
  assert.equal(inBody("number=482&x=1&street=Larkspur+Ave", ["street address"]), "pass");
  assert.equal(inBody("number=484&x=1&street=Larkspur+Ave"), "pass");
  const north = prepare({ "street address": ["9 Oak Road", "482 North Larkspur Avenue"] });
  for (const street of ["Larkspur+Ave", "N+Larkspur", "North+Larkspur+Avenue"])
    assert.deepEqual(inBody(`number=482&x=1&street=${street}`, [], north), ["street address"], street);
  assert.equal(inBody("number=9&x=1&street=Larkspur+Ave", [], north), "pass");
  const main = prepare({ "street address": ["1990 Main Street"] });
  for (const body of [
    "year=1990&genre=drama&store=Main+Street",
    "qty=1990&x=1&section=main",
    '{"id":1990,"kind":"tab","view":"main"}',
    '{"number":1990,"kind":"tab","view":"main"}',
    '{"store":{"id":1990,"city":"Springfield","street":"Main Street","houseNumber":"12"}}',
    "filter%5Bprice%5D=1990&x=1&street=Main",
  ])
    assert.equal(inBody(body, [], main), "pass", body);
});

test("the words of a street address are found in their long and their short forms", () => {
  for (const [long, short] of [
    ["482 Larkspur Alley", "482 Larkspur Aly"],
    ["482 Larkspur Cove", "482 Larkspur Cv"],
    ["482 Larkspur Loop", "482 Larkspur Loops"],
    ["482 Larkspur Expressway", "482 Larkspur Expy"],
    ["482 Larkspur Parkway", "482 Larkspur Pkwy"],
    ["482 Larkspur Parkway", "482 Larkspur Pky"],
    ["482 Larkspur Terrace", "482 Larkspur Ter"],
    ["482 Larkspur Street", "482 Larkspur Str"],
    ["482 Saint Larkspur Street", "482 St. Larkspur St"],
    ["482 Mount Larkspur Road", "482 Mt Larkspur Rd"],
    ["482 Fifth Avenue", "482 5th Ave"],
    ["482 Twentieth Street", "482 20th St"],
    ["12 Avenue B", "12 Ave B"],
    ["482 Highway 50", "482 Hwy 50"],
    ["482 Old Mill Road", "482 Old Ml Rd"],
    ["PO Box 771", "P.O. Box 771"],
    ["Post Office Box 771", "pobox=771"],
  ] as const)
    for (const [stored, sent] of [
      [long, short],
      [short, long],
    ] as const) {
      if (stored.includes("=")) continue;
      const details = prepare({ "street address": [stored] });
      assert.deepEqual(inBody(sent, [], details), ["street address"], `${stored}: ${sent}`);
    }
  for (const [stored, sent] of [
    ["482 Larkspur Avenue Spring Valley", "482 Larkspur Ave"],
    ["482-B Larkspur Avenue", "482-b larkspur ave"],
    ["482 1/2 Larkspur Avenue", "482 Larkspur Ave"],
    ["Apt 9, 482 Larkspur Avenue", "482 Larkspur Ave"],
    ["5th Avenue", "Fifth Ave"],
    ["PO Box 771", "kind=PO+Box&x=1&number=771"],
    ["482 5th Avenue", "number=482&x=1&street=Fifth"],
  ] as const)
    assert.deepEqual(
      inBody(sent, [], prepare({ "street address": [stored] })),
      ["street address"],
      `${stored}: ${sent}`,
    );
  const fifth = prepare({ "street address": ["482 5th Ave", "PO Box 771"] });
  for (const text of ["482 items on 5th Ave", "5th Ave", "PO Box 772", "box 771", "482 5"])
    assert.equal(inBody(text, [], fifth), "pass", text);
});

test("a direction in a street address is found in its long and its short form", () => {
  const check = (stored: string, sent: string) => inBody(sent, [], prepare({ "street address": [stored] }));
  for (const [stored, sent] of [
    ["482 North Larkspur Avenue", "482 N Larkspur Ave"],
    ["482 N. Larkspur Ave.", "482 north larkspur avenue"],
    ["482 South Larkspur Avenue", "482 S. Larkspur Av"],
    ["482 E Larkspur Avenue", "482 East Larkspur Avenue"],
    ["482 West Larkspur Avenue", "482 W Larkspur Avenue"],
    ["482 Larkspur Avenue Northeast", "482 Larkspur Ave NE Apt 9"],
    ["482 NW Larkspur Avenue", "482 Northwest Larkspur Ave"],
    ["482 Southeast Larkspur Avenue", "482 S.E. Larkspur Ave"],
    ["482 SW Larkspur", "482 South West Larkspur"],
  ] as const)
    assert.deepEqual(check(stored, sent), ["street address"], `${stored}: ${sent}`);
  assert.equal(check("482 North Larkspur Avenue", "482 S Larkspur Ave"), "pass");
});

test("a street without a number is found, but its short form alone is no street", () => {
  const larkspur = prepare({ "street address": ["North Larkspur Avenue"] });
  assert.deepEqual(inBody("N Larkspur Ave", [], larkspur), ["street address"]);
  const plain = prepare({ "street address": ["North Street"] });
  assert.deepEqual(inBody("12 North Street", [], plain), ["street address"]);
  for (const text of ["N", "n st", "north", "st"]) assert.equal(inBody(text, [], plain), "pass", text);
});

test("a long zip code is found by its first five digits next to the full name", () => {
  const long = prepare({ "full name": ["Marisol Tenley"], "zip code": ["62799-1234"] });
  for (const zip of ["62799", "62799-1234", "627991234", "62799+1234"])
    assert.deepEqual(inBody(`name=Marisol+Tenley&zip=${zip}`, ["full name"], long), ["zip code"], zip);
  assert.equal(inBody("name=Marisol+Tenley&zip=62798", ["full name"], long), "pass");
  assert.equal(inBody("order 62799", [], long), "pass");
});

test("a state is found by its code and by its name next to the full name", () => {
  for (const [stored, sent] of [
    ["IL", "Illinois"],
    ["Illinois", "IL"],
    ["NC", "north carolina"],
    ["North Carolina", "nc"],
    ["DC", "District of Columbia"],
    ["OR", "Oregon"],
    ["Oregon", "or"],
    ["Wyoming", "WY"],
    ["WY", "wyoming"],
  ] as const) {
    const lives = prepare({ "full name": ["Marisol Tenley"], state: [stored] });
    assert.deepEqual(inBody(`name=Marisol+Tenley&a=1&state=${sent}`, ["full name"], lives), ["state"], sent);
    assert.equal(inBody(`state=${sent}`, [], lives), "pass", sent);
  }
});

test("a state code in unreadable bytes does not count", () => {
  const blob = Buffer.concat([
    Buffer.from([0xff, 0xfe, 0x01]),
    Buffer.from(" IL "),
    Buffer.from([0xff, 0x02]),
  ]);
  const body = (bytes: Buffer) => `name=Marisol+Tenley&blob=${bytes.toString("base64")}`;
  assert.equal(inBody(body(blob), ["full name"]), "pass");
  assert.deepEqual(
    judge(known, ["full name"], request({ query: "q=Marisol+Tenley", body: base64("from IL to you") })),
    ["state"],
  );
});

test("a city that is also the name of the state counts as both", () => {
  const york = prepare({ "full name": ["Marisol Tenley"], city: ["New York"], state: ["NY"] });
  assert.deepEqual(inBody("Marisol Tenley, New York", ["full name"], york), ["city", "state"]);
  assert.equal(inBody("Marisol Tenley, New York", ["full name", "city"], york), "pass");
});

test("a state code that is a word counts only in a field of its own or before a zip code", () => {
  for (const [code, name] of [
    ["IN", "Indiana"],
    ["OR", "Oregon"],
    ["ME", "Maine"],
  ] as const)
    for (const stored of [code, name]) {
      const lives = prepare({ "full name": ["Marisol Tenley"], state: [stored] });
      const check = (body: string) => inBody(body, ["full name"], lives);
      for (const text of [
        `MARISOL TENLEY LOG ${code} NOW`,
        `Marisol Tenley, SIGN ${code}`,
        `Marisol Tenley: AND/${code}`,
        `Marisol Tenley ${code.toLowerCase()} more`,
      ])
        assert.equal(check(text), "pass", text);
      for (const text of [
        `Marisol Tenley, ${code}`,
        `Marisol Tenley, Springfield ${code} 62799`,
        `Marisol+Tenley,+${code}+62799`,
        `<b>Marisol Tenley</b><i>${code}</i>`,
        `{"name":"Marisol Tenley","state":"${code}"}`,
        `name=Marisol+Tenley&state=${code.toLowerCase()}`,
      ])
        assert.deepEqual(check(text), ["state"], text);
      const inPath = (path: string) => judge(lives, ["full name"], request({ path }));
      assert.equal(inPath(`/${code.toLowerCase()}/people/marisol-tenley`), "pass");
      assert.deepEqual(inPath(`/state/${code.toLowerCase()}/marisol-tenley`), ["state"]);
    }
});

test("a birth date is found with a year of two digits", () => {
  for (const date of [
    "04/02/90",
    "4/2/90",
    "02/04/90",
    "04-02-90",
    "02.04.90",
    "2-Apr-90",
    "born=04%2F02%2F90",
    '{"born":"04\\/02\\/90"}',
    base64('{"born":"04/02/90"}'),
  ])
    assert.deepEqual(inBody(date), ["birth date"], date);
  assert.equal(inBody("04/02/90", ["birth date"]), "pass");
  for (const other of [
    "04/03/90",
    "04/02/91",
    "104/02/90",
    "04/02/901",
    "4.2.90",
    "4.2.90.1",
    "04.0290",
    "AB-04-02-90",
    "04 02 90",
    "040290",
  ])
    assert.equal(inBody(other), "pass", other);
});

test("a birth date is found in three form fields with others between them", () => {
  for (const body of [
    "bmonth=4&bday=2&byear=1990",
    "bmonth=4&x=1&bday=2&gender=f&byear=1990",
    "year=90&x=1&month=April&y=2&day=02",
    "birthday%5Bmonth%5D=4&x=1&birthday%5Bday%5D=2&x=2&birthday%5Byear%5D=1990",
    "dob1=4&x=1&dob2=2&x=1&dob3=1990",
    '{"birthDate":{"month":4,"era":"x","day":2,"zone":0,"year":1990}}',
    '--b\r\nContent-Disposition: form-data; name="mm"\r\n\r\n4\r\n--b\r\nContent-Disposition: form-data; name="a"\r\n\r\nx\r\n--b\r\nContent-Disposition: form-data; name="dd"\r\n\r\n2\r\n--b\r\nContent-Disposition: form-data; name="yyyy"\r\n\r\n1990\r\n--b--\r\n',
  ])
    assert.deepEqual(inBody(body), ["birth date"], body);
  assert.deepEqual(judge(known, [], request({ query: "bmonth=4&bday=2", body: "a=1&byear=1990" })), [
    "birth date",
  ]);
  const same = prepare({ "birth date": ["2004-04-04"] });
  assert.deepEqual(inBody("dob1=04&x=1&dob2=04&x=1&dob3=04", [], same), ["birth date"]);
  assert.equal(inBody("dob=04", [], same), "pass");
  assert.equal(inBody("dob1=04&x=1&dob2=04", [], same), "pass");
  for (const body of [
    "bmonth=4&x=1&bday=3&x=1&byear=1990",
    "bmonth=4&x=1&byear=1990",
    "page=4&x=1&size=2&x=1&offset=1990",
    "dob=4&x=1&year=1990",
  ])
    assert.equal(inBody(body), "pass", body);
});

test("an email is found with a tag added and with its own tag removed", () => {
  for (const text of [
    "marisol.tenley+shop@example.com",
    "Marisol.Tenley+a.b-c@example.com",
    "e=marisol.tenley%2Bshop%40example.com",
    "e=marisol%2Etenley%252Bshop%2540example.com",
    '{"e":"marisol.tenley\\u002bshop\\u0040example.com"}',
    "marisol.tenley&#43;shop&commat;example.com",
    base64("marisol.tenley+shop@example.com"),
  ]) {
    assert.deepEqual(inBody(text), ["email"], text);
    assert.equal(inBody(text, ["email"]), "pass", text);
  }
  assert.deepEqual(inBody("marisol.tenley+shop@example.org"), ["full name"]);
  const withTag = prepare({ email: ["marisol+home@example.com"] });
  for (const text of ["marisol+home@example.com", "marisol@example.com", "marisol+x@example.com"])
    assert.deepEqual(inBody(text, [], withTag), ["email"], text);
});

test("the hex text and the hashes of an email are found", () => {
  const email = "marisol.tenley@example.com";
  const stored = prepare({ email: ["Marisol.Tenley@example.com"] });
  const hex = Buffer.from(email).toString("hex");
  const forms = [hex, hex.toUpperCase(), Buffer.from(`to ${email} now`).toString("hex")];
  for (const kind of ["md5", "sha1", "sha256"]) {
    const digest = createHash(kind).update(email).digest();
    forms.push(digest.toString("hex"), digest.toString("hex").toUpperCase());
    forms.push(digest.toString("base64"), digest.toString("base64url"));
    forms.push(encodeURIComponent(digest.toString("base64")));
  }
  for (const form of forms) {
    assert.deepEqual(inBody(`{"em":"${form}"}`, [], stored), ["email"], form);
    assert.deepEqual(judge(stored, [], request({ query: `v=1&em=${form}` })), ["email"], form);
    assert.equal(inBody(form, ["email"], stored), "pass", form);
  }
  assert.equal(inBody(createHash("sha256").update("other@example.com").digest("hex"), [], stored), "pass");
});

test("a full name is found in separate parts of a path", () => {
  const inPath = (path: string, details = known) => judge(details, [], request({ path }));
  assert.deepEqual(inPath("/first/Marisol/last/Tenley"), ["full name"]);
  assert.deepEqual(inPath("/tenley/x/%4Darisol"), ["full name"]);
  const headers = [{ name: "referer", value: "https://a.example.com/first/Marisol/last/Tenley?x=1" }];
  assert.deepEqual(judge(known, [], request({ headers })), ["full name"]);
  assert.equal(inPath("/first/Marisol/last/Other"), "pass");
  const initial = prepare({ "full name": ["M Tenley"] });
  assert.deepEqual(inPath("/first/M/last/Tenley", initial), ["full name"]);
  assert.equal(inPath("/m/shop/tenley", initial), "pass");
});

test("a first name of one letter is found beside the last name only", () => {
  const initial = prepare({ "full name": ["M Tenley"] });
  for (const text of ["M Tenley", "M. Tenley", "Tenley, M", "first=M&x=1&last=Tenley"])
    assert.deepEqual(inBody(text, [], initial), ["full name"], text);
  for (const text of ["size=M&color=red", "m", "Tenley"])
    assert.equal(inBody(text, [], initial), "pass", text);
});

test("an initial with the last name counts next to another detail, but the state alone is not enough", () => {
  assert.equal(inBody("M Tenley, IL"), "pass");
  assert.deepEqual(inBody("M Tenley, 62799"), ["full name", "zip code"]);
});

test("a name field with more than 40 characters, or after many others, is found", () => {
  const long = prepare({ "full name": ["Maximiliana-Bernadetta Featherstonehaugh-Larkspur"] });
  const body = "first=Maximiliana-Bernadetta&x=1&last=Featherstonehaugh-Larkspur";
  assert.deepEqual(inBody(body, [], long), ["full name"]);
  const longer = prepare({ "full name": ["Maximiliana-Bernadetta-Clementina-Josephina Tenley"] });
  const first = "first=Maximiliana-Bernadetta-Clementina-Josephina";
  assert.deepEqual(inBody(`${first}&x=1&last=Tenley`, [], longer), ["full name"]);
  const others = Array.from({ length: 200 }, (_, at) => `field${at}=${at}`).join("&");
  assert.deepEqual(inBody(`${others}&first=Marisol&x=1&last=Tenley`), ["full name"]);
});

test("a detail is found under five levels of escapes, and a deeper text can't be inspected", () => {
  const email = "marisol.tenley@example.com";
  const escaped = (levels: number, text = everyByte(email)) => {
    for (let level = 1; level < levels; level += 1) text = encodeURIComponent(text);
    return text;
  };
  assert.deepEqual(inBody(escaped(5)), ["email"]);
  assert.equal(inBody(escaped(5), ["email"]), "pass");
  for (const text of [
    escaped(6),
    escaped(9),
    escaped(6, everyByte("nothing here")),
    `x=1&y=${base64(escaped(6))}`,
  ])
    assert.notEqual(inBody(text, ["email"]), "pass", text);
  assert.equal(inBody(escaped(6, "nothing%20here")), "cannot_inspect");
  assert.equal(inBody(`mail=${email}&x=${escaped(6, "nothing%20here")}`, ["email"]), "cannot_inspect");
  assert.deepEqual(inBody(`${escaped(6, "a%20b")} ${email}`), ["email"]);
  let backslashes = '"';
  for (let level = 0; level < 4; level += 1) backslashes = JSON.stringify(backslashes);
  assert.equal(inBody(backslashes), "pass");
  assert.equal(inBody("\\".repeat(1000)), "cannot_inspect");
});

test("a text in base64 is found in two levels, and a third one can't be inspected", () => {
  const nested = (levels: number, text: string) => {
    for (let level = 0; level < levels; level += 1) text = base64(text);
    return text;
  };
  assert.deepEqual(inBody(nested(2, "marisol.tenley@example.com")), ["email"]);
  for (const text of ["marisol.tenley@example.com", "5550134467", "Zoé wohnt in Zürich"])
    for (const body of [nested(3, text), `x=${encodeURIComponent(nested(3, text))}`])
      assert.equal(inBody(body), "cannot_inspect", body);
  const glued = `${base64("marisol.tenley@example.com").replace(/=+$/, "")}_9_9`;
  assert.equal(inBody(nested(2, glued)), "cannot_inspect");
  const digest = createHash("sha256").update("x").digest("base64url");
  for (const text of [
    `{"iss":"https://auth.example.com","applicationIdentifier":"internationalization","at_hash":"${digest}"}`,
    hash("sha256", "x"),
  ])
    assert.equal(inBody(nested(2, text)), "pass", text);
});

test("a cookie and an authorization header are searched", () => {
  const email = "marisol.tenley@example.com";
  for (const [name, value, detail] of [
    ["cookie", `id=1; mail=${encodeURIComponent(email)}`, "email"],
    ["cookie", "first=Marisol; theme=dark; last=Tenley", "full name"],
    ["authorization", `Basic ${base64(`${email}:x`)}`, "email"],
    ["authorization", `Bearer ${base64('{"alg":"x"}')}.${base64(`{"email":"${email}"}`)}.x`, "email"],
  ] as const) {
    const sent = request({ headers: [{ name, value }] });
    assert.deepEqual(judge(known, [], sent), [detail], value);
    assert.equal(judge(known, [detail], sent), "pass", value);
  }
});

test("ordinary requests pass", () => {
  const everything = prepare({
    ...person,
    "full name": ["Marisol Tenley", "M Tenley"],
    "street address": ["482 North Larkspur Avenue, Apt 9"],
    state: ["OR", "IN", "ME"],
    "zip code": ["62799-1234"],
  });
  const ordinary: Partial<OutgoingRequest>[] = [
    { path: "/search", query: "q=log+in+or+sign+up+for+me" },
    { path: "/search", query: "q=best+avenue+in+north+springfield" },
    { path: "/search", query: "q=weather+oregon+april+2" },
    { path: "/s", query: "k=larkspur+seeds&ref=nb_sb_noss&crid=2X4B90" },
    { path: "/collect", query: "v=2&tid=G-4B2C90XY&cid=1990402.1713222145&sr=1920x1080&_s=4" },
    {
      path: "/tr",
      query: "id=402199004021&ev=PageView&dl=https%3A%2F%2Fshop.example.com%2Fin%2Fme&ts=1713222145990",
    },
    { path: "/pixel", query: `em=${createHash("sha256").update("nobody@example.com").digest("hex")}` },
    { path: "/orders/482-1990402-6279901", query: "status=IN&sort=OR" },
    { path: "/archive/2024/04/02/north-avenue" },
    { path: "/calendar", query: "month=4&day=2&year=2027" },
    { path: "/calendar", query: "from=04/02/27&to=04/09/27" },
    { path: "/lib/jquery/4.2.90/jquery.min.js", query: "v=4.2.90" },
    { path: "/list", query: "page=4&size=20&offset=1990" },
    { path: "/movies", query: "year=1990&genre=drama&page=4" },
    { path: "/map", query: "ll=39.7817,-89.6501&z=14&near=Springfield" },
    { path: "/stores", query: "zip=62799&state=OR&city=Springfield" },
    { path: "/me/in/or", query: "size=M&color=red" },
    {
      headers: [
        { name: "user-agent", value: "Mozilla/5.0 (X11; Linux x86_64) Chrome/149.0.0.0 Safari/537.36" },
      ],
    },
    { headers: [{ name: "cookie", value: "_ga=GA1.1.1990402.1713222145; lang=en; consent=OK" }] },
    {
      body: '{"event":"click","t":1713222145990,"order":"55501344","items":[4,2,90],"note":"SIGN IN OR ELSE"}',
    },
  ];
  assert.equal(ordinary.length, 20);
  for (const sent of ordinary)
    assert.equal(judge(everything, [], request(sent)), "pass", JSON.stringify(sent));
});

test("more ordinary requests pass, and two that match by chance are refused", () => {
  const json = (value: unknown) => ({ body: JSON.stringify(value) });
  const ordinary: [string, Partial<OutgoingRequest>][] = [
    [
      "GA4",
      {
        path: "/g/collect",
        query: "v=2&tid=G-AB12CD34EF&cid=482.555013446&en=page_view&_et=4467&sr=1920x1080",
      },
    ],
    [
      "GA4 body",
      { query: "v=2&cid=482.555013446", body: "en=scroll&epn.percent_scrolled=90\r\nen=click&_et=2004" },
    ],
    [
      "GraphQL",
      json({
        operationName: "Product",
        variables: { id: 482, first: 20, after: base64("cursor:4467") },
        query: "query Product($id: ID!) { product(id: $id) { name price } }",
      }),
    ],
    ["GraphQL GET", { query: `operationName=Cart&variables=${encodeURIComponent('{"first":4,"last":2}')}` }],
    [
      "cart",
      json({
        items: [
          { sku: "LARK-482", qty: 2, price: 19.9 },
          { sku: "OAK-9", qty: 4, price: 5.55 },
        ],
        currency: "USD",
      }),
    ],
    ["cart form", { body: "product_id=482&quantity=4&variant=larkspur-seeds&return_to=%2Fcart" }],
    [
      "multipart",
      {
        body: '--b\r\nContent-Disposition: form-data; name="q"\r\n\r\nlarkspur seeds\r\n--b\r\nContent-Disposition: form-data; name="page"\r\n\r\n482\r\n--b--\r\n',
      },
    ],
    [
      "Segment",
      json({
        batch: [
          {
            type: "track",
            event: "Order Viewed",
            messageId: "ajs-482-555-013",
            timestamp: "2026-04-02T09:19:00Z",
            properties: { value: 4467 },
          },
        ],
      }),
    ],
    [
      "Sentry",
      {
        body: '{"event_id":"9ec79c33ec9942ab8353589fcb2e04dc","sent_at":"2026-04-02T01:02:03Z"}\n{"type":"event"}\n{"message":"x is undefined","lineno":482,"colno":9}',
      },
    ],
    [
      "cookies",
      {
        headers: [
          {
            name: "cookie",
            value: "_fbp=fb.1.1713222145990.482555013; OptanonConsent=groups=C0001:1,C0002:0; cart=482",
          },
        ],
      },
    ],
    [
      "JWT",
      {
        headers: [
          {
            name: "authorization",
            value: `Bearer ${base64('{"alg":"HS256","typ":"JWT"}')}.${base64('{"sub":"482","iat":1713222145,"scope":"read write"}')}.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk0`,
          },
        ],
      },
    ],
    [
      "consent",
      json({ purposes: { 1: true, 2: false, 4: true }, version: 2, locale: "en-US", region: "IL" }),
    ],
    ["store finder", { path: "/stores", query: "city=Springfield&state=IL&zip=62799&radius=25" }],
    [
      "shop address",
      json({
        store: { id: 482, name: "Seeds", street: "Larkspur Avenue", houseNumber: "12", city: "Springfield" },
      }),
    ],
    ["shop in a street", { query: "q=pharmacy+larkspur+avenue+springfield+il" }],
    ["another phone", { body: "contact=555-013-9821&shop=555-019-4467" }],
    ["price filter", { path: "/shoes", query: "min=482&max=555&sort=price&page=4" }],
    ["year filter", { path: "/cars", query: "year_from=1990&year_to=2004&make=larkspur" }],
    ["timings", json({ dns: 13, tcp: 555, ttfb: 482, load: 4467, path: "/avenue" })],
    ["image", { path: "/img/482x555/larkspur_4467.webp", query: "w=482&h=555&q=90" }],
    ["login page", { path: "/login", query: "next=%2Faccount%3Ftab%3Dmain%26id%3D482" }],
  ];
  assert.equal(ordinary.length, 21);
  for (const [name, sent] of ordinary) assert.equal(judge(known, [], request(sent)), "pass", name);
  assert.deepEqual(judge(known, [], request({ query: "month=4&day=2&year=1990" })), ["birth date"]);
  assert.deepEqual(judge(known, [], request({ query: "brand=Tenley&style=Marisol" })), ["full name"]);
});

test("a match needs a word border", () => {
  const short = prepare({ "full name": ["Ann Lee"], email: ["ann@example.com"] });
  assert.equal(inBody("the channel leeway", [], short), "pass");
  assert.equal(inBody("joann leeds", [], short), "pass");
  assert.equal(inBody("joann@example.com", [], short), "pass");
  assert.deepEqual(inBody("to:ann lee.", [], short), ["full name"]);
});

test("a city, a state and a zip code count only next to a detail of the person", () => {
  const place = "Springfield, IL 62799";
  const all = ["city", "state", "zip code"];
  assert.equal(inBody(place), "pass");
  assert.deepEqual(inBody(`${place} marisol.tenley@example.com`, ["email"]), all);
  const form = "city=Springfield&state=IL&zip=62799";
  assert.equal(inBody(form), "pass");
  for (const [name, value] of [
    ["email", "marisol.tenley@example.com"],
    ["phone", "5550134467"],
    ["birth date", "1990-04-02"],
  ] as const) {
    assert.deepEqual(inBody(`a=${value}&${form}`, [name]), all, name);
    assert.deepEqual(inBody(`a=${value}&${form}`), [name, ...all].toSorted(byPlace), name);
    assert.deepEqual(inBody(`a=${value}&city=Springfield&zip=62799`, [name]), ["city", "zip code"], name);
    assert.deepEqual(inBody(`a=${value}&city=Springfield&state=il`, [name, "city"]), ["state"], name);
    assert.equal(inBody(`a=${value}&${form}`, [name, "city", "state", "zip code"]), "pass", name);
    for (const one of ["city=Springfield", "state=IL", "zip=62799"])
      assert.equal(inBody(`a=${value}&${one}`, [name]), "pass", one);
  }
  assert.deepEqual(inBody(`Marisol Tenley, ${place}`, ["full name"]), ["city", "state", "zip code"]);
  assert.deepEqual(inBody(`482 Larkspur Ave ${place}`, ["street address", "state"]), ["city", "zip code"]);
  assert.deepEqual(inBody("first=Marisol&x=1&last=Tenley&zip=62799", ["full name"]), ["zip code"]);
  assert.deepEqual(
    judge(known, ["full name"], request({ query: "q=Marisol+Tenley", body: "city=springfield" })),
    ["city"],
  );
});

test("a state code that is also a word counts in capitals or as a whole field", () => {
  const oregon = prepare({ "full name": ["Marisol Tenley"], state: ["OR"] });
  const check = (body: string) => inBody(body, ["full name"], oregon);
  assert.equal(check("Marisol Tenley: delete or hide my data"), "pass");
  assert.deepEqual(check("Marisol Tenley, OR"), ["state"]);
  assert.deepEqual(check("name=Marisol+Tenley&state=or"), ["state"]);
});

test("an allowed detail passes, with the parts that it contains and no others", () => {
  const email = "marisol.tenley@example.com";
  for (const text of [
    email,
    `email=${encodeURIComponent(email)}`,
    encodeURIComponent(encodeURIComponent(email)),
    `{"email":"${email.replace("@", "\\u0040")}"}`,
    email.replace("@", "&commat;"),
    base64(`{"email":"${email}"}`),
    `email=${encodeURIComponent(email)}&city=Springfield`,
  ])
    assert.equal(inBody(text, ["email"]), "pass", text);
  assert.deepEqual(inBody(`${email} Marisol Tenley`, ["email"]), ["full name"]);
  assert.deepEqual(inBody(email, ["full name"]), ["email"]);
  assert.equal(inBody("482 Larkspur Avenue, Apt 9", ["street address"]), "pass");
  assert.equal(
    inBody("Marisol Tenley 555-013-4467 1990-04-02", ["full name", "phone", "birth date"]),
    "pass",
  );
});

test("each value of a detail counts", () => {
  const two = prepare({ email: ["one@example.com", "two@example.org"] });
  assert.deepEqual(inBody("two@example.org", [], two), ["email"]);
});

test("a value that could never be found is refused", () => {
  const wrong: Details[] = [
    { email: ["nobody"] },
    { phone: ["12"] },
    { "birth date": ["04/02/1990"] },
    { "birth date": ["1990-02-31"] },
    { city: ["--"] },
  ];
  for (const details of wrong) {
    const [name = "", [value = ""] = []] = Object.entries(details)[0] ?? [];
    assert.throws(
      () => prepare(details),
      (error: Error) => error.message.includes(name) && !error.message.includes(value),
    );
  }
});

test("a large body is judged in time", async () => {
  const largest = 262_144;
  const bodies = [
    "marisol.tenley@example.com ".repeat(9700),
    "\\".repeat(48_000),
    "%25".repeat(largest / 3),
    "\\u0041".repeat(largest / 6),
    "1 ".repeat(largest / 2),
    "a".repeat(largest),
    "a=&".repeat(largest / 3),
    "[".repeat(largest),
    "{\n".repeat(largest / 2),
    "<&#".repeat(largest / 3),
    Buffer.alloc((largest / 4) * 3, 7).toString("base64"),
    "marisol.tenley+".repeat(largest / 15),
    "/a".repeat(largest / 2),
    "m=4&".repeat(largest / 4),
    "04/02/".repeat(largest / 6),
    `[${"4,".repeat(largest / 2 - 2)}4]`,
  ];
  for (const body of bodies) {
    await assertFast(body.slice(0, 12), () => inBody(body, ["email"]));
  }
});

const five: Details = {
  "full name": ["Marisol Tenley", "Ann Lee", "Will Page", "Marisol Beth Tenley", "Ana Pérez-Lugo"],
  email: [1, 2, 3, 4, 5].map((at) => `marisol.tenley${at}@example.com`),
  phone: [3, 4, 5, 6, 7].map((at) => `555-013-446${at}`),
  "street address": [2, 3, 4, 5, 6].map((at) => `48${at} Larkspur Avenue`),
  city: ["Springfield", "New York", "Salem", "Dover", "Aurora"],
  state: ["IL", "NY", "OR", "DE", "CO"],
  "zip code": ["62799", "10001", "97301", "19901", "80010"],
  "birth date": ["1990-04-02", "1990-05-02", "1990-06-02", "1990-07-02", "1990-08-02"],
};

test("fields that hold only some parts of a detail are judged in time", async () => {
  const largest = 262_144;
  const cycle = (forms: string[]) => {
    let text = "";
    for (let at = 0; text.length < largest; at += 1)
      text += `${at.toString(36)}_${forms[at % forms.length]}&`;
    return text.slice(0, largest);
  };
  const reviewed = Array.from({ length: 40_000 }, (_, at) => `${at}_m=4&${at}_y=90`)
    .join("&")
    .slice(0, 262_141);
  const bodies: [string, string][] = [
    ["the body of the review", reviewed],
    ["month and year", cycle(["m=4", "y=90"])],
    ["years and months", cycle(["m=4", "y=90", "m=5", "y=1990", "m=6", "m=7", "m=8"])],
    ["one day for all", cycle(["dob=4"])],
    ["month and day", cycle(["m=4", "d=2"])],
    ["first names", cycle(["first=Marisol", "first=Ana", "first=Will", "first=Ann"])],
    ["last names", cycle(["last=Tenley", "last=Lugo", "last=Page", "last=Lee"])],
    ["initials", cycle(["first=M", "first=A", "first=W"])],
    ["area codes", cycle(["a=555", "a=013", "a=55501"])],
    ["phone ends", cycle(["a=4463", "a=4464", "a=0134465", "a=34466"])],
    ["house numbers", cycle(["n=482", "n=483", "n=484"])],
    ["streets", cycle(["s=Larkspur Avenue", "s=Larkspur"])],
    ["places", cycle(["c=Springfield", "s=IL", "z=62799"])],
    ["a little of all", cycle(["m=4", "first=Marisol", "a=555", "n=482", "c=Salem", "s=IL", "y=90"])],
    ["different streets", `${Array.from({ length: 12_000 }, (_, at) => `s=Larkspur Ave ${at}`).join("&")}`],
    ["hash runs", "-/".repeat(largest / 2)],
    ["quotation marks", `"' `.repeat(largest / 3)],
    ["brackets", "a[b]".repeat(largest / 4)],
    ["packed", `${asGzip(" ").replace(/=+$/, "")} `.repeat(8000).slice(0, largest)],
    ["part heads", 'content-disposition: x; name="a"\n'.repeat(largest / 34)],
    ["mail escapes", "=4D".repeat(largest / 3)],
  ];
  for (const details of [{ ...person }, five]) {
    const prepared = prepare(details);
    for (const [name, body] of bodies) {
      assert.ok(body.length <= largest, name);
      await assertFast(name, () => inBody(body, ["email"], prepared));
    }
  }
});

const repeated = ["%", "\\", "&", "#", "+", "/", "=", "-", " ", '"', "0", "5", "1 ", "a", "A", "é"];

test("a body of repeated or nested text is judged in time", async () => {
  const largest = 262_144;
  const fill = (text: string) => text.repeat(Math.ceil(largest / text.length)).slice(0, largest);
  const numbered = (form: (at: number) => string) =>
    Array.from({ length: 30_000 }, (_, at) => form(at))
      .join("&")
      .slice(0, largest);
  const deep = (key: string, depth: number) =>
    `${`{"${key}":`.repeat(depth)}[${"4,".repeat(90_000)}4]${"}".repeat(depth)}`;
  const nested = (at: number) => encodeURIComponent(base64(encodeURIComponent(base64(`a=482&%25 ${at}`))));
  const bodies: [string, string][] = [
    ...repeated.map((text): [string, string] => [`run of ${text}`, fill(text)]),
    ...["\\u00", "\\\\u002", "%2525", "&amp;amp;", "&#x0", "&#0", "%5cu0025"].map(
      (text): [string, string] => [`run of ${text}`, fill(text)],
    ),
    ["short fields", numbered((at) => `${at.toString(36)}=${at % 997}`)],
    ["number fields", numbered((at) => `a${at}=482`)],
    ["name fields", numbered((at) => `a${at}=Marisol+Beth`)],
    ["deep object", deep("month", 2000)],
    ["deep object with long names", deep("m".repeat(100), 700)],
    ["nested base64", numbered(nested)],
    ["almost an address", fill("482 larkspur aven ")],
  ];
  for (const [name, body] of bodies) {
    assert.ok(body.length <= largest, name);
    await assertFast(name, () => inBody(body, ["email"]));
  }
});

test("a body that needs too much reading can't be inspected, and a large ordinary one can", () => {
  const escaped = (text: string, times: number) => {
    for (let level = 0; level < times; level += 1) text = encodeURIComponent(text);
    return text;
  };
  const nested = (at: number) => escaped(base64(escaped(base64(escaped(`a&=${at}`, 2)), 4)), 4);
  const pieces = Array.from({ length: 30_000 }, (_, at) => nested(at));
  assert.equal(inBody(pieces.join("&").slice(0, 262_144)), "cannot_inspect");
  const events = Array.from({ length: 1000 }, (_, at) => ({
    event: "page_view",
    id: at,
    at: 1713222145990 + at,
    url: `https://shop.example.com/a/b?x=${at}&utm=c`,
    item: { price: at * 3.5, name: `Garden "chair" ${at}`, sku: `SKU-${at}` },
  }));
  const text = JSON.stringify(events);
  for (const body of [text, JSON.stringify({ text }), `data=${encodeURIComponent(base64(text))}`]) {
    assert.ok(body.length > 150_000 && body.length <= 262_144, String(body.length));
    assert.equal(inBody(body), "pass");
  }
});

const will: Details = {
  "full name": ["Will Page"],
  email: ["will.page@example.com"],
  phone: ["555-013-4467"],
  "street address": ["12 Main Street"],
  city: ["Springfield"],
  state: ["IL"],
  "zip code": ["62799"],
  "birth date": ["1984-10-12"],
};

test("a detail that is split over any structured text is found", () => {
  const inJson = (value: unknown, times: number): string =>
    times === 0 ? JSON.stringify(value) : inJson({ text: inJson(value, times - 1) }, 0);
  const quoted = { first: "Marisol", note: 'a "b"', last: "Tenley" };
  const names = [
    "<first>Marisol</first><x>1</x><last>Tenley</last>",
    "<first>Marisol</first><last>Tenley</last>",
    "<first>\n  Marisol\n</first>\n<x>1</x>\n<last>\n  Tenley\n</last>",
    '<p first="Marisol" x="1" last="Tenley"/>',
    "<p first='Marisol' x='1' last='Tenley'/>",
    '<input name="first" value="Marisol"><input name="x" value="1"><input name="last" value="Tenley">',
    '{"query":"{ u(first:\\"Marisol\\",x:1,last:\\"Tenley\\") { id } }"}',
    'u(first: "Marisol" x: 1 last: "Tenley")',
    inJson(quoted, 1),
    inJson(quoted, 2),
    inJson(quoted, 3),
    `data=${encodeURIComponent(JSON.stringify(quoted))}&x=1`,
    `data=${encodeURIComponent(inJson(quoted, 1))}&x=1`,
    '[[["rpc","[\\"Marisol\\",null,\\"q\\",\\"Tenley\\"]"]]]',
    '["Marisol",1,"Tenley"]',
    'callback({"first":"Marisol","x":1,"last":"Tenley"});',
    "First name: Marisol\nCountry: US\nLast name: Tenley",
    "Marisol\t1\tTenley",
    "x[=1&first=Marisol&x=1&last=Tenley",
  ];
  for (const text of names) {
    assert.deepEqual(inBody(text), ["full name"], text);
    assert.equal(inBody(text, ["full name"]), "pass", text);
  }
  const others = Array.from({ length: 30 }, (_, at) => `x${at}=a`).join("&");
  assert.deepEqual(inBody(`a=482&${others}&b=Larkspur+Avenue`), ["street address"]);
  assert.deepEqual(inBody(`a=555&${others}&b=0134467`), ["phone"]);
  const headers = [
    { name: "x-first", value: "Marisol" },
    { name: "x-last", value: "Tenley" },
  ];
  assert.deepEqual(judge(known, [], request({ headers })), ["full name"]);
  assert.deepEqual(judge(known, [], request({ headers: headers.slice(0, 1), body: "last=Tenley" })), [
    "full name",
  ]);
  for (const [detail, texts] of [
    [
      "phone",
      [
        "<area>555</area><x>1</x><number>0134467</number>",
        "area: 555\nx: 1\nnumber: 0134467",
        "a=55501&x=1&b=34467",
        "a=55501&b=34467",
        '{"tel":"(555) 013","x":1,"rest":"4467"}',
      ],
    ],
    [
      "street address",
      [
        "<number>482</number><x>1</x><street>Larkspur Avenue</street>",
        "House number: 482\nx: 1\nStreet: Larkspur Avenue",
        'u(number:482,x:1,street:"Larkspur Avenue, Apt 9")',
      ],
    ],
    [
      "birth date",
      [
        "<month>4</month><x>1</x><day>2</day><x>1</x><year>1990</year>",
        '<f name="month">4</f><f name="x">1</f><f name="day">2</f><f name="x">1</f><f name="year">1990</f>',
        '[{"name":"month","value":"4"},{"name":"x","value":"1"},{"name":"day","value":"2"},{"name":"x","value":"1"},{"name":"year","value":"1990"}]',
        "dob%5B0%5D=4&x=1&dob%5B1%5D=2&x=1&dob%5B2%5D=1990",
      ],
    ],
  ] as const)
    for (const text of texts) assert.deepEqual(inBody(text), [detail], `${detail}: ${text}`);
  const mail = prepare({ email: ["marisol.tenley@example.com"] });
  for (const text of [
    "user=marisol.tenley&domain=example.com",
    '{"user":"marisol.tenley","x":"example.com"}',
  ])
    assert.deepEqual(inBody(text, [], mail), ["email"], text);
});

test("every saved detail is found hashed in its usual written forms", () => {
  const usual: [DetailName, string[]][] = [
    ["full name", ["marisol tenley", "Marisol Tenley", "marisoltenley", "tenley marisol", "MARISOL TENLEY"]],
    [
      "email",
      [
        "marisol.tenley@example.com",
        "Marisol.Tenley@example.com",
        "marisol.tenley@example.com".toUpperCase(),
      ],
    ],
    [
      "phone",
      [
        "5550134467",
        "15550134467",
        "+15550134467",
        "+1 (555) 013-4467",
        "(555) 013-4467",
        "555-013-4467",
        "+1-555-013-4467",
        "555.013.4467",
      ],
    ],
    [
      "street address",
      [
        "482 larkspur avenue, apt 9",
        "482 larkspur avenue apt 9",
        "482 larkspur avenue",
        "482 Larkspur Avenue",
        "482 larkspur ave",
        "482larkspuravenue",
      ],
    ],
    ["birth date", ["19900402", "1990-04-02", "04/02/1990", "04021990"]],
  ];
  for (const kind of ["md5", "sha1", "sha224", "sha256", "sha384", "sha512"])
    for (const [name, forms] of usual)
      for (const form of forms) {
        const digest = createHash(kind).update(form).digest();
        for (const text of [
          digest.toString("hex"),
          digest.toString("hex").toUpperCase(),
          digest.toString("base64"),
          digest.toString("base64url"),
          encodeURIComponent(digest.toString("base64")),
        ]) {
          assert.deepEqual(inBody(`v=1&u=${text}&x=1`), [name], `${kind} ${form}`);
          assert.deepEqual(judge(known, [], request({ path: `/p/${text}` })), [name], `${kind} ${form}`);
          assert.equal(inBody(`{"u":"${text}"}`, [name]), "pass", `${kind} ${form}`);
        }
      }
  for (const [first, last] of [
    ["Marisol", "Tenley"],
    ["MARISOL", "TENLEY"],
  ] as const)
    for (const kind of ["sha256", "sha512"])
      assert.deepEqual(inBody(`fn=${hash(kind, first)}&x=1&ln=${hash(kind, last)}`), ["full name"]);
  assert.deepEqual(inBody(`fn=${hash("sha256", "marisol")}&x=1&ln=Tenley`), ["full name"]);
  const born = ["1990", "04", "02"].map((part) => hash("sha256", part));
  assert.deepEqual(inBody(`doby=${born[0]}&x=1&dobm=${born[1]}&x=1&dobd=${born[2]}`), ["birth date"]);
  assert.deepEqual(inBody(hash("sha256", "marisoltenley@example.com")), ["email"]);
  const accented = prepare({ "full name": ["Zoé Müller"] });
  assert.deepEqual(inBody(hash("sha256", "zoé müller"), [], accented), ["full name"]);
  const drive = prepare({ "street address": ["482 North Larkspur Drive"] });
  assert.deepEqual(inBody(hash("sha256", "482 n larkspur dr"), [], drive), ["street address"]);
});

test("a hashed city, state and zip code count beside a detail of the person", () => {
  for (const kind of ["md5", "sha256", "sha512"]) {
    const place = `ct=${hash(kind, "springfield")}&st=${hash(kind, "il")}&zp=${hash(kind, "62799")}`;
    assert.equal(inBody(place), "pass", kind);
    assert.deepEqual(inBody(`em=${hash(kind, "marisol.tenley@example.com")}&${place}`, ["email"]), [
      "city",
      "state",
      "zip code",
    ]);
    assert.deepEqual(inBody(`n=Marisol+Tenley&zp=${hash(kind, "62799")}`, ["full name"]), ["zip code"]);
  }
  const york = prepare({ phone: ["555-013-4467"], city: ["New York"], state: ["New York"] });
  const place = `ct=${hash("sha256", "newyork")}&x=1&st=${hash("sha256", "ny")}`;
  assert.deepEqual(inBody(`tel=5550134467&${place}`, ["phone"], york), ["city", "state"]);
});

test("a middle name or an initial that is not saved does not hide a name", () => {
  for (const text of [
    "Marisol Anne Tenley",
    "Marisol+Anne+Tenley",
    "Marisol Anne-Beth Tenley",
    "MARISOL ANNE TENLEY",
    '{"name":"Marisol Anne Tenley"}',
    "Tenley, Marisol Anne",
  ])
    assert.deepEqual(inBody(text), ["full name"], text);
  const email = "marisol.tenley@example.com";
  for (const text of ["M. Tenley", "M Tenley", "first=M&x=1&last=Tenley"]) {
    assert.equal(inBody(text), "pass", text);
    assert.deepEqual(inBody(`a=${text}&e=${email}`, ["email"]), ["full name"], text);
    assert.deepEqual(inBody(`a=${text}&e=5550134467`, ["phone"]), ["full name"], text);
    assert.equal(inBody(`a=${text}&e=${email}`, ["email", "full name"]), "pass", text);
  }
  assert.equal(inBody(`first=Marisol&email=${email}`, ["email"]), "pass");
  assert.equal(inBody(`Dear Marisol, ${email}`, ["email"]), "pass");
  assert.equal(inBody(`brand=Tenley&size=M&e=${email}`, ["email"]), "pass");
  const own = prepare({ "full name": ["Marisol Tenley"], email: ["m.tenley@example.com"] });
  assert.equal(inBody("e=m.tenley@example.com&x=1", ["email"], own), "pass");
  const common = prepare(will);
  assert.deepEqual(inBody("Will James Page", [], common), ["full name"]);
  for (const text of ["When Will The Page Load", "will james page"])
    assert.equal(inBody(text, [], common), "pass", text);
});

test("a house number after the street is found, and a quantity after it is not", () => {
  for (const text of [
    "Larkspur Avenue 482",
    "Larkspur Ave. 482, Springfield",
    "I live at Larkspur Avenue 482. Thanks",
    "larkspur+avenue+482+springfield",
    "Larkspur Avenue 482 apt 9",
    "Larkspur Avenue 482 62799",
    '{"to":"Larkspur Avenue 482"}',
    "Larkspur Avenue, 482",
  ]) {
    const found = inBody(text);
    assert.ok(Array.isArray(found) && found.includes("street address"), text);
  }
  assert.equal(inBody("Larkspur Avenue 482", ["street address"]), "pass");
  const main = prepare(will);
  assert.deepEqual(inBody("Main St 12", [], main), ["street address"]);
  for (const text of ["shops in Main Street 12 results", "Main Street 120", "Main Street 1984"])
    assert.equal(inBody(text, [], main), "pass", text);
});

test("a detail is found behind the other escapes and in the digits of other scripts", () => {
  const escapes: ((char: string) => string)[] = [
    (char) => `\\x${char.charCodeAt(0).toString(16)}`,
    (char) => `\\u{${char.charCodeAt(0).toString(16)}}`,
    (char) => `%u00${char.charCodeAt(0).toString(16)}`,
    (char) => `=${char.charCodeAt(0).toString(16).toUpperCase()}`,
    (char) => `&#x${char.charCodeAt(0).toString(16)};`,
  ];
  for (const encode of escapes) {
    const email = `marisol.tenley${encode("@")}example.com`;
    assert.deepEqual(inBody(email), ["email"], email);
    assert.equal(inBody(email, ["email"]), "pass", email);
    const all = Array.from("Marisol Tenley", encode).join("");
    assert.deepEqual(inBody(all), ["full name"], all);
    const tagged = `marisol.tenley${encode("+")}shop${encode("@")}example.com`;
    assert.deepEqual(inBody(tagged), ["email"], tagged);
  }
  assert.deepEqual(inBody("=6Darisol=2Etenley=40exam=\r\nple.com"), ["email"]);
  assert.deepEqual(inBody("Mari&shy;sol Ten&shy;ley"), ["full name"]);
  assert.deepEqual(inBody("Mari&zwnj;sol Ten&#173;ley"), ["full name"]);
  const inScript = (text: string, zero: number) =>
    text.replace(/\d/g, (digit) => String.fromCodePoint(zero + Number(digit)));
  for (const zero of [0x660, 0x6f0, 0x966, 0x9e6, 0xe50, 0xff10, 0x1d7ce, 0x1d7d8])
    for (const [text, name] of [
      ["5550134467", "phone"],
      ["1990-04-02", "birth date"],
      ["04/02/90", "birth date"],
      ["a=555&x=1&b=0134467", "phone"],
    ] as const)
      assert.deepEqual(inBody(inScript(text, zero)), [name], `${zero.toString(16)} ${text}`);
});

test("packed or UTF-16 text in base64 is read, or can't be inspected", () => {
  const text = '{"mail":"marisol.tenley@example.com","note":"Zoé"}';
  for (const pack of [asGzip, asZlib, asUtf16, (plain: string) => asGzip(plain).replace(/=+$/, "")]) {
    for (const body of [pack(text), `data=${encodeURIComponent(pack(text))}`, `{"d":"${pack(text)}"}`]) {
      assert.deepEqual(inBody(body), ["email"], body);
      assert.equal(inBody(body, ["email"]), "pass", body);
    }
    assert.deepEqual(judge(known, [], request({ path: `/v1/${pack(text)}` })), ["email"]);
    assert.equal(inBody(pack('{"event":"click"}')), "pass");
  }
  assert.equal(inBody(asGzip(" ".repeat(20_000_000))), "cannot_inspect");
  const broken = Buffer.from(asGzip(text), "base64").fill(255, 12, 30).toString("base64");
  assert.equal(inBody(broken), "cannot_inspect");
  assert.equal(inBody(base64(base64(asGzip(text)))), "cannot_inspect");
});

test("a detail that lies across two lines of base64 is found", () => {
  const text = base64(`${"-".repeat(40)} marisol.tenley@example.com ${"-".repeat(40)}`);
  for (const [width, gap] of [
    [76, "\r\n"],
    [64, "\n"],
    [20, "\n"],
    [20, " "],
  ] as const) {
    const lines = text.match(new RegExp(`.{1,${width}}`, "g"))?.join(gap) ?? "";
    assert.deepEqual(inBody(lines), ["email"], `${width}`);
  }
});

test("an approved address covers all that is saved after its street", () => {
  const saved = prepare({
    ...person,
    "street address": ["482 Larkspur Avenue, Apt 9, Springfield, IL 62799"],
  });
  for (const text of [
    "482 Larkspur Avenue, Apt 9, Springfield, IL 62799",
    '{"to":{"address":"482 Larkspur Ave, Apt 9, Springfield, IL 62799"}}',
  ])
    assert.equal(inBody(text, ["street address"], saved), "pass", text);
});

test("a saved name with a suffix after a comma is no last name first", () => {
  for (const stored of [
    "Marisol Tenley, Jr.",
    "Marisol Tenley, III",
    "Tenley, Marisol, Jr.",
    "Tenley Jr., Marisol",
    "Marisol Tenley Jr.",
    "Marisol Tenley, Ph.D.",
  ]) {
    const details = prepare({ "full name": [stored] });
    for (const sent of ["Marisol Tenley", "Tenley, Marisol", stored, "first=Marisol&x=1&last=Tenley"])
      assert.deepEqual(inBody(sent, [], details), ["full name"], `${stored}: ${sent}`);
    assert.equal(inBody("Jr. Marisol", [], details), "pass", stored);
  }
});

test("a name of common words needs capitals or a field", () => {
  const common = prepare(will);
  for (const query of [
    "q=how+will+page+speed+change",
    "q=how%20will%20page%20speed%20change",
    "q=when+a+page+will+load",
  ])
    assert.equal(judge(common, [], request({ path: "/search", query })), "pass", query);
  for (const text of [
    '{"text":"how will page speed change"}',
    '["how","will","page","speed","change"]',
    "/blog/how-will-page-speed-change",
  ])
    assert.equal(inBody(text, [], common), "pass", text);
  for (const text of [
    "Dear Will Page,",
    "ask Will Page about it",
    "WILL PAGE",
    "will page",
    "Page, Will",
    "name=will+page",
    '{"name":"will page"}',
    "first=will&x=1&last=page",
    '["Will",1,"Page"]',
    '{"action":"will","target":"page"}',
    `fn=${hash("sha256", "will")}&x=1&ln=${hash("sha256", "page")}`,
  ])
    assert.deepEqual(inBody(text, [], common), ["full name"], text);
  assert.deepEqual(inBody("dear marisol tenley, hello"), ["full name"]);
  const young = prepare({ "full name": ["Young"] });
  assert.equal(inBody("q=books+for+young+adults", [], young), "pass");
  for (const text of ["name=young", "Dear Young, hello"])
    assert.deepEqual(inBody(text, [], young), ["full name"], text);
});

test("ordinary requests with many short values pass", () => {
  const words = ["how", "will", "page", "main", "street", "north", "avenue", "in", "or", "me", "il", "load"];
  const script = Array.from(
    { length: 9000 },
    (_, at) => `f${at}("${words[at % words.length]}","${words[(at * 7) % words.length]}");`,
  ).join("\n");
  const entries = Array.from({ length: 2000 }, (_, at) => ({
    sku: `S${at}`,
    left: (at * 7919) % 5000,
    month: (at % 12) + 1,
    day: (at % 28) + 1,
  }));
  const years = Array.from({ length: 40 }, (_, at) => ({
    year: 1984 + at,
    month: (at % 12) + 1,
    day: (at % 28) + 1,
    hour: 12,
  }));
  const shop = { name: "Seeds", street: "Main Street", city: "Springfield", state: "IL", zip: "62799" };
  const ordinary: [string, string][] = [
    ["script", script.slice(0, 250_000)],
    ["file", JSON.stringify({ n: 12, entries, shop })],
    ["shop", JSON.stringify({ shop: { ...shop, houseNumber: "48" } })],
    ["shop with a phone", JSON.stringify({ shop: { ...shop, phone: "555-019-2283" } })],
    ["shop in a cart", JSON.stringify({ items: [{ qty: 12 }], shop })],
    ["quantity before a street", '{"qty":12,"street":"Main Street"}'],
    ["store finder", "city=Springfield&state=IL&zip=62799"],
    ["weather", "q=weather+62799"],
    ["job search", "q=jobs+in+Springfield,+IL"],
    ["place", "Springfield, IL 62799"],
    ["list", "<ul><li>will</li><li>page</li><li>il</li></ul>"],
    ["calendar", JSON.stringify({ entries: years })],
  ];
  for (const details of [known, prepare(will)])
    for (const [name, body] of ordinary) assert.equal(inBody(body, [], details), "pass", name);
});

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
};

test("a generated body of parts of details is judged in time", async () => {
  const seed = Number(process.env.GUARD_SEED ?? Date.now() % 1_000_000);
  const random = seeded(seed);
  const pick = <Item>(items: readonly Item[]) => items[Math.floor(random() * items.length)] as Item;
  const largest = 262_144;
  const values = Object.values(five).flatMap((all) => all.flatMap((value) => value.split(/[ @-]/)));
  const between = [
    "&",
    "=",
    "\n",
    " ",
    '"',
    "<",
    ">",
    "{",
    "[",
    ",",
    "\\",
    "%",
    "%25",
    "/",
    "=4D",
    "H4sI",
    "eJw",
    "x=1",
  ];
  const labels = ["first=", "last=", "m=", "d=", "dob=", "y=", "phone=", "street=", '"number":', "<name>"];
  const encodings: ((text: string) => string)[] = [
    (text) => text,
    (text) => encodeURIComponent(text),
    (text) => JSON.stringify(text),
    base64,
    asUtf16,
    asGzip,
  ];
  const prepared = prepare(five);
  for (let round = 0; round < 25; round += 1) {
    const pieces = Array.from({ length: 1 + Math.floor(random() * 5) }, () => [
      pick(labels),
      pick(values),
      pick(between),
    ]).flat();
    const inner = pick(encodings);
    let text = "";
    for (let at = 0; text.length < largest; at += 1) text += inner(`${at.toString(36)}${pieces.join("")}`);
    const body = pick(encodings)(text.slice(0, largest * 0.7).replace(/[^\0-\x7f]/g, "")).slice(0, largest);
    await assertFast(`GUARD_SEED=${seed} round ${round}`, () => inBody(body, ["email"], prepared));
  }
});

test("a generated detail in a random place is found in each encoding, and random text passes", () => {
  const seed = Number(process.env.GUARD_SEED ?? Date.now() % 1_000_000);
  const random = seeded(seed);
  const under = (limit: number) => Math.floor(random() * limit);
  const pick = <Item>(items: readonly Item[]) => items[under(items.length)] as Item;
  const word = (letters: string, length: number) => Array.from({ length }, () => pick([...letters])).join("");
  const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);
  const name = () => capital(word("bcdfgkmpvzéüñ", 6 + under(4)));
  const digits = (length: number) => word("23456789", length);
  const filler = () =>
    Array.from({ length: under(12) }, () => word("aehilnorstuwy-_.,/'", 1 + under(9))).join(" ");
  const encodings: ((text: string) => string)[] = [
    (text) => text,
    (text) => text.toUpperCase(),
    encodeURIComponent,
    (text) => encodeURIComponent(encodeURIComponent(text)),
    (text) => `v=${new URLSearchParams([["v", text]]).toString().slice(2)}`,
    everyByte,
    (text) => JSON.stringify({ text }),
    everyUnit,
    (text) => text.replace(/[^a-z0-9 ]/gi, everyEntity),
    base64,
    (text) => Buffer.from(text).toString("base64url"),
  ];
  for (let round = 0; round < 300; round += 1) {
    const details: Details = {
      "full name": [`${name()} ${name()}`],
      email: [`${word("bcdfgkmpvz", 7)}.${word("bcdfgkmpvz", 7)}@example.com`],
      phone: [`${digits(3)}-${digits(3)}-${digits(4)}`],
      "street address": [`${digits(4)} ${name()} Road`],
      "birth date": [`19${digits(2)}-0${1 + under(9)}-1${under(10)}`],
    };
    const prepared = prepare(details);
    const [before, after] = [filler(), filler()];
    for (const encode of encodings) {
      const where = `GUARD_SEED=${seed} round ${round} ${encode}`;
      const clean = encode(`${before} ${after}`);
      assert.equal(inBody(clean, [], prepared), "pass", `${where}: ${clean}`);
      for (const detail of detailNames) {
        const value = details[detail]?.[0];
        if (!value) continue;
        const text = encode(`${before} ${value} ${after}`);
        assert.deepEqual(inBody(text, [], prepared), [detail], `${where}: ${text}`);
        assert.equal(inBody(text, [detail], prepared), "pass", `${where}: ${text}`);
      }
    }
  }
});

test("a birth date as a number of seconds or milliseconds is found", () => {
  const day = 86_400;
  const thirty = new Date();
  thirty.setUTCFullYear(thirty.getUTCFullYear() - 30);
  for (const born of [
    "1990-04-02",
    "1957-10-12",
    "1931-01-31",
    "1971-06-15",
    thirty.toISOString().slice(0, 10),
  ]) {
    const details = prepare({ "birth date": [born] });
    const start = Date.parse(`${born}T00:00:00Z`) / 1000;
    const isRound = start > 0 && start < 100_000_000;
    for (const hours of [0, 4, 5, 6, 7, 8, 9, 10])
      for (const time of [start + hours * 3600, (start + hours * 3600) * 1000]) {
        for (const body of [
          `dob=${time}`,
          `{"birthDate":${time}}`,
          `{"user":{"birthday":"${time}"}}`,
          `born=${encodeURIComponent(`at ${time}`)}`,
        ])
          assert.deepEqual(inBody(body, [], details), ["birth date"], body);
        const alone = isRound && hours === 0 ? "pass" : ["birth date"];
        for (const body of [`${time}`, `v=${time}&x=1`, `{"a":[1,${time}]}`, `{"d":"/Date(${time})/"}`])
          assert.deepEqual(inBody(body, [], details), alone, body);
        assert.deepEqual(judge(details, [], request({ path: `/v/${time}/x` })), alone, String(time));
        assert.equal(inBody(`dob=${time}`, ["birth date"], details), "pass");
        assert.equal(inBody(`v=${time + 1}&w=${time}5&at=${time + 40 * day * 1000}`, [], details), "pass");
      }
  }
});

test("an ordinary time and a usual number of seconds pass", () => {
  const early = ["1970-01-01", "1970-01-02", "1971-01-01", "1969-12-31"];
  const details = [person, ...early.map((date) => ({ "birth date": [date] }))].map((each) => prepare(each));
  for (const body of [
    `ts=${Date.now()}&s=${Math.floor(Date.now() / 1000)}`,
    '{"event":"view","timestamp":1713222145990,"session":1713222145}',
    '{"from":1743552000,"to":1743638400}',
    "_ga=GA1.1.639014400.1713222145",
    "offset=14400&zone=-18000",
    "x=0&y=0.0&n=1",
    "max-age=86400",
    "max-age=31536000&ttl=31536000000",
    "[0,14400000,86400000]",
  ])
    for (const each of details) assert.equal(inBody(body, [], each), "pass", body);
});

const countUnpacked = (t: TestContext) => {
  const count = { calls: 0, characters: 0 };
  for (const name of ["gunzipSync", "inflateSync"] as const) {
    const original = zlib[name];
    t.mock.method(zlib, name, (bytes: Buffer, options: { maxOutputLength: number }) => {
      count.calls += 1;
      try {
        const unpacked = original(bytes, options);
        count.characters += unpacked.length;
        return unpacked;
      } catch (error) {
        count.characters += options.maxOutputLength;
        throw error;
      }
    });
  }
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return count;
};

test("no body makes the guard unpack more than it may read", (t) => {
  const largest = 262_144;
  const mostRead = 2_400_000;
  const count = countUnpacked(t);
  const letters = (at: number, length = 590_000) => String.fromCharCode(97 + (at % 26)).repeat(length - at);
  const broken = (pack: typeof gzipSync) => (at: number) => {
    const bytes = pack(letters(at));
    bytes[bytes.length - 2] = (bytes[bytes.length - 2] ?? 0) ^ 255;
    return bytes.toString("base64");
  };
  const kinds: [string, (at: number) => string][] = [
    ["zlib", (at) => asZlib(letters(at))],
    ["gzip", (at) => asGzip(letters(at))],
    ["broken zlib", broken(deflateSync)],
    ["broken gzip", broken(gzipSync)],
    ["zlib in zlib", (at) => asZlib(`${asZlib(letters(at))} ${asZlib(letters(at + 1))}`)],
  ];
  for (const [name, make] of kinds) {
    const texts = Array.from({ length: 300 }, (_, at) => make(at).replace(/=+$/, "")).join(" ");
    for (const escapes of ["", "%41", "%2541", "%252541"]) {
      count.characters = 0;
      const body = `${escapes} ${texts}`.slice(0, largest);
      assert.equal(inBody(body), "cannot_inspect", `${name} ${escapes}`);
      assert.ok(count.characters <= 2 * mostRead, `${name} ${escapes}: ${count.characters}`);
    }
  }
});

test("the same packed text is unpacked once, and a packed text in a packed text is read", (t) => {
  const count = countUnpacked(t);
  for (const pack of [asGzip, asZlib]) {
    count.calls = 0;
    const one = pack(`${"a ".repeat(20_000)}`).replace(/=+$/, "");
    assert.equal(inBody(`%41 %2541 ${`${one} `.repeat(1000)}`), "pass");
    assert.equal(count.calls, 1);
    assert.deepEqual(inBody(pack(`x ${pack("to marisol.tenley@example.com")} y`)), ["email"]);
    assert.equal(inBody(pack(pack(pack("to marisol.tenley@example.com")))), "cannot_inspect");
  }
});

test("a nested field keeps the names of the groups around it", () => {
  const fields = fieldsOf('{"a":{"b":{"c":"1"},"d":"2"},"e":"3","f":[{"g":"4"}]}');
  assert.deepEqual(
    fields.map(({ name, value }) => [name, value]),
    [
      ["a b c", "1"],
      ["a d", "2"],
      ["e", "3"],
      ["f g", "4"],
    ],
  );
  assert.deepEqual(inBody('{"birth":{"a":{"month":4},"b":{"day":2},"c":{"year":1990}}}'), ["birth date"]);
});

test("thirty ordinary requests pass for two people", () => {
  const grace: Details = {
    "full name": ["Grace Young"],
    email: ["grace.young@example.com"],
    phone: ["555-019-2283"],
    "street address": ["1200 Main Street"],
    city: ["Portland"],
    state: ["OR"],
    "zip code": ["97201"],
    "birth date": ["1984-10-12"],
  };
  const id = "0f8b5c1e-7a9d-4c3b-9e21-6d5f4a3b2c1d";
  const token = createHash("sha256").update("token").digest("base64url");
  const jwt = `${base64('{"alg":"RS256","kid":"a1"}')}.${base64('{"sub":"u_71","iat":1766480000,"exp":1766483600}')}.${token}`;
  const form = (query: string) => ({
    headers: [{ name: "content-type", value: "application/x-www-form-urlencoded" }],
    body: query,
  });
  const json = (value: unknown) => ({
    headers: [{ name: "content-type", value: "application/json" }],
    body: JSON.stringify(value),
  });
  const ordinary: [string, Partial<OutgoingRequest>][] = [
    ["shop page", { method: "GET", path: "/products/garden-chair", query: "variant=40211&color=green" }],
    ["add to cart", json({ items: [{ id: 40211, quantity: 2 }], sections: "cart-drawer" })],
    ["news article", { method: "GET", path: "/2026/10/12/grace-period-for-young-drivers.html" }],
    ["bank locator", { method: "GET", path: "/locator", query: "q=Portland%2C+OR&radius=10&type=atm" }],
    ["flight search", { query: "from=PDX&to=ORD&depart=2026-10-12&return=2026-10-19&adults=1" }],
    ["hotel dates", { query: "checkin=10/12/2026&checkout=10/14/2026&rooms=1&city=Springfield" }],
    [
      "ASP.NET form",
      form(`__VIEWSTATE=${encodeURIComponent(base64("page state of a form ".repeat(20)))}&ctl00%24Go=Search`),
    ],
    ["form with a CSRF token", form(`csrf_token=${token}&topic=returns&agree=on`)],
    [
      "stored GraphQL query",
      json({
        operationName: "Cart",
        variables: { first: 12 },
        extensions: { persistedQuery: { version: 1, sha256Hash: hash("sha256", "query Cart") } },
      }),
    ],
    ["GraphQL text", json({ query: "query Shop($n: Int!) { shop { name products(first: $n) { id } } }" })],
    [
      "GA4",
      { path: "/g/collect", query: `v=2&tid=G-AB12CD34EF&cid=71.1766480000&_p=${1766480000123}&en=scroll` },
    ],
    [
      "Sentry",
      {
        body: `{"event_id":"${id.replaceAll("-", "")}","sent_at":"2026-12-23T08:00:00Z"}\n{"type":"session"}\n{"init":true}`,
      },
    ],
    [
      "Datadog",
      { query: `ddsource=browser&dd-request-id=${id}&batch_time=1766480000123`, body: '{"type":"view"}' },
    ],
    [
      "OAuth token",
      form(`grant_type=authorization_code&code=${token}&client_id=web-app&code_verifier=${token}`),
    ],
    ["JWT header", { headers: [{ name: "authorization", value: `Bearer ${jwt}` }] }],
    [
      "cancel request",
      json({ subscription: "sub_71", reason: "too_expensive", feedback: "I will not use it" }),
    ],
    ["survey", form("q1=4&q2=2&q3=5&comment=the+main+page+is+slow")],
    [
      "multipart settings",
      {
        body: '--b\r\nContent-Disposition: form-data; name="newsletter"\r\n\r\noff\r\n--b\r\nContent-Disposition: form-data; name="language"\r\n\r\nen\r\n--b--\r\n',
      },
    ],
    ["reCAPTCHA", form(`v=pCoGBhjs9s8EhFOHJFe8cqis&reason=q&c=${token}&k=6Lc${token.slice(0, 37)}`)],
    ["Next.js page data", { method: "GET", path: "/_next/data/k3J9xQ2/en/shop.json", query: "slug=shop" }],
    [
      "WordPress list",
      { method: "GET", path: "/wp-json/wp/v2/posts", query: "per_page=12&page=10&_embed=1" },
    ],
    [
      "Algolia search",
      json({ requests: [{ indexName: "prod", params: "query=chair&hitsPerPage=20&page=0" }] }),
    ],
    ["government opt-out step", form("step=2&choice=opt-out-5-years&state=OR&next=Continue")],
    ["map tile", { method: "GET", path: "/tiles/12/654/1466.png", query: "scale=2" }],
    ["recipe search", { method: "GET", path: "/search", query: "q=young+coconut+curry+main+course" }],
    ["Segment", json({ type: "page", messageId: `ajs-${id}`, timestamp: "2026-10-12T10:12:00.000Z" })],
    ["style sheet", { method: "GET", path: "/assets/main.84f1012c.css", query: "ver=6.4.2" }],
    ["store search", { query: "zip=97201&city=Portland&state=OR&limit=12" }],
    [
      "bot check data",
      json({ s: token, w: 1920, h: 1080, tz: 480, t: [12, 10, 84, 1200], ua: "Mozilla/5.0" }),
    ],
    [
      "packed analytics",
      { body: asGzip(JSON.stringify({ events: [{ type: "click", at: 1766480000123, x: 482 }] })) },
    ],
  ];
  assert.equal(ordinary.length, 30);
  for (const details of [person, grace].map((each) => prepare(each)))
    for (const [name, sent] of ordinary) assert.equal(judge(details, [], request(sent)), "pass", name);
  const young = prepare(grace);
  for (const query of ["q=does+grace+young+adults", "q=saving+grace+young+love"])
    assert.equal(judge(young, [], request({ query })), "pass", query);
  assert.deepEqual(inBody("Dear Grace Young,", [], young), ["full name"]);
});
