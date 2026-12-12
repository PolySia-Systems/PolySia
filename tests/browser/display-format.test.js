import {test} from "node:test";
import {amount, localTime} from "../../frontend/src/display-format.ts";

test("exact display retains the smallest unit, scale and locale-specific sign", {plan:5}, t => {
  t.assert.equal(amount("-90071992547409931234.00000001", "de-DE"), "-90.071.992.547.409.931.234,00000001");
  t.assert.equal(amount("-0.00000001", "fa-IR"), "\u200e\u2212\u06f0\u066b\u06f0\u06f0\u06f0\u06f0\u06f0\u06f0\u06f0\u06f1");
  t.assert.equal(amount("-0.000", "en-GB"), "0.000");
  t.assert.equal(amount("1." + "0".repeat(102) + "1", "de-DE"), "1," + "0".repeat(102) + "1");
  t.assert.equal(amount(null, "de-DE"), "Unavailable");
});

test("observation time uses the requested display locale and explicit zone", {plan:2}, t => {
  const iso = "2026-12-10T16:30:00Z";
  t.assert.match(localTime(iso, "Asia/Tehran", "de-DE"), /10\.12\.2026.*20:00 Asia\/Tehran$/);
  t.assert.match(localTime(iso, "UTC", "en-GB"), /10 Dec 2026.*16:30 UTC$/);
});
