import {test} from "node:test";
import {amount, localTime, observationTime, usd, utcSeconds} from "../../frontend/src/display-format.ts";

test("exact display retains the smallest unit, scale and locale-specific sign", {plan:5}, t => {
  t.assert.equal(amount("-90071992547409931234.00000001", "de-DE"), "-90.071.992.547.409.931.234,00000001");
  t.assert.equal(amount("-0.00000001", "fa-IR"), "\u200e\u2212\u06f0\u066b\u06f0\u06f0\u06f0\u06f0\u06f0\u06f0\u06f0\u06f1");
  t.assert.equal(amount("-0.000", "en-GB"), "0.000");
  t.assert.equal(amount("1." + "0".repeat(102) + "1", "de-DE"), "1," + "0".repeat(102) + "1");
  t.assert.equal(amount(null, "de-DE"), "Unavailable");
});

test("account USD labels preserve scale, signs, zero and absence", {plan:5}, t => {
  t.assert.equal(usd("0.00"), "0.00 USD");
  t.assert.equal(usd("-0.00000001"), "-0.00000001 USD");
  t.assert.equal(usd("90071992547409931234.0100"), "90071992547409931234.0100 USD");
  t.assert.equal(usd(undefined), "Unavailable");
  t.assert.equal(usd(null), "Unavailable");
});

test("UTC observations preserve source precision separately from statement seconds", {plan:4}, t => {
  const iso = "2026-12-10T20:00:00.001002+03:30";
  t.assert.match(observationTime(iso, "source"), /10 Dec 2026.*16:30:00\.001002 UTC$/);
  t.assert.match(observationTime(iso, "seconds"), /10 Dec 2026.*16:30:00 UTC$/);
  t.assert.equal(utcSeconds(iso), "2026-12-10 16:30:00 UTC");
  t.assert.equal(utcSeconds(0), "1970-01-01 00:00:00 UTC");
});

test("observation time uses the requested display locale and explicit zone", {plan:2}, t => {
  const iso = "2026-12-10T16:30:00Z";
  t.assert.match(localTime(iso, "Asia/Tehran", "de-DE"), /10\.12\.2026.*20:00 Asia\/Tehran$/);
  t.assert.match(localTime(iso, "UTC", "en-GB"), /10 Dec 2026.*16:30 UTC$/);
});
