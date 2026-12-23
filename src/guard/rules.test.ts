import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { type DetailName, type Details, detailNames } from "../core/types.ts";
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
const base64 = (text: string) => Buffer.from(text).toString("base64");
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
  ];
  for (const place of places)
    assert.deepEqual(judge(known, [], request(place)), ["full name"], JSON.stringify(place));
  assert.equal(judge(known, [], request({ body: "" })), "pass");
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
});

test("a phone number is found with any separators, with and without the country code", () => {
  for (const phone of [
    "5550134467",
    "15550134467",
    "+15550134467",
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
  ])
    assert.deepEqual(inBody(name, [], named), ["full name"], name);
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
  ] as const) {
    const lives = prepare({ "full name": ["Marisol Tenley"], state: [stored] });
    assert.deepEqual(inBody(`name=Marisol+Tenley&a=1&state=${sent}`, ["full name"], lives), ["state"], sent);
    assert.equal(inBody(`state=${sent}`, [], lives), "pass", sent);
  }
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

test("a name field of more than 20 characters is found", () => {
  const long = prepare({ "full name": ["Maximiliana-Bernadetta Featherstonehaugh-Larkspur"] });
  const body = "first=Maximiliana-Bernadetta&x=1&last=Featherstonehaugh-Larkspur";
  assert.deepEqual(inBody(body, [], long), ["full name"]);
});

test("a detail is found under five levels of escapes", () => {
  let text = everyByte("marisol.tenley@example.com");
  for (let level = 1; level < 5; level += 1) text = encodeURIComponent(text);
  assert.deepEqual(inBody(text), ["email"]);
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

test("a match needs a word border", () => {
  const short = prepare({ "full name": ["Ann Lee"], email: ["ann@example.com"] });
  assert.equal(inBody("the channel leeway", [], short), "pass");
  assert.equal(inBody("joann leeds", [], short), "pass");
  assert.equal(inBody("joann@example.com", [], short), "pass");
  assert.deepEqual(inBody("to:ann lee.", [], short), ["full name"]);
});

test("a city, a state and a zip code count only next to a street address or a full name", () => {
  const place = "Springfield, IL 62799";
  assert.equal(inBody(place), "pass");
  assert.equal(inBody(`${place} marisol.tenley@example.com`, ["email"]), "pass");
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

test("a large body is judged in time", () => {
  const largest = 262_144;
  const bodies = [
    "marisol.tenley@example.com ".repeat(9700),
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
    const started = performance.now();
    inBody(body, ["email"]);
    const spent = performance.now() - started;
    assert.ok(spent < 1000, `${body.slice(0, 12)} took ${Math.round(spent)} ms`);
  }
});

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
};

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
