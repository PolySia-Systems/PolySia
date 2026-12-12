/** Present exact wire decimals without rounding, including values below one minor unit. */
function numberTools(locale: string) {
  const format = new Intl.NumberFormat(locale, {minimumFractionDigits: 1, maximumFractionDigits: 1});
  const digits = Array.from({length: 10}, (_, digit) =>
    format.formatToParts(digit).find(part => part.type === "integer")!.value
  );
  return {locale, format, digits};
}

function documentLocale() {
  const lang = document.documentElement.lang;
  return !lang || lang === "en" ? "en-GB" : lang;
}

let active: ReturnType<typeof numberTools> | undefined;

export function amount(value: string | null | undefined, locale = documentLocale()) {
  if (value == null) return "Unavailable";
  if (active?.locale !== locale) active = numberTools(locale);
  const {format, digits} = active;
  const [whole, fraction = ""] = value.split(".");
  const integer = BigInt(whole);
  // BigInt has no negative zero. Preserve the sign of a negative subunit amount.
  const signed = integer === 0n && whole.startsWith("-") && /[1-9]/.test(fraction) ? -0 : integer;
  return format.formatToParts(signed).map(part => {
    if (part.type === "decimal") return fraction ? part.value : "";
    if (part.type === "fraction") return fraction.replace(/[0-9]/g, digit => digits[Number(digit)]);
    return part.value;
  }).join("");
}

export function amountSign(value: string | null | undefined) {
  if (!value || !/[1-9]/.test(value)) return undefined;
  return value.startsWith("-") ? "loss" : "gain";
}

export function signedAmount(value: string | null | undefined) {
  const prefix=amountSign(value)==="gain" ? "+" : "";
  return prefix+amount(value);
}

// Account statements show the exact saved decimal scale with an explicit USD unit.
export function usd(value: string | null | undefined) {
  return value == null ? "Unavailable" : value + " USD";
}

export function utcSeconds(value: number | string) {
  return new Date(value).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

const utc = new Intl.DateTimeFormat("en-GB", {timeZone:"UTC", year:"numeric", month:"short", day:"2-digit",
  hour:"2-digit", minute:"2-digit", second:"2-digit", hourCycle:"h23"});

export function observationTime(iso: string, precision: "source" | "seconds") {
  const fraction = precision === "source" ? iso.match(/\.\d+/)?.[0] ?? "" : "";
  return utc.format(new Date(iso)) + fraction + " UTC";
}

export function localTime(iso: string, zone = "UTC", locale = documentLocale()) {
  const formatter = new Intl.DateTimeFormat(locale, {dateStyle:"medium", timeStyle:"short", timeZone:zone});
  return formatter.format(new Date(iso)) + " " + zone;
}
