// Repeating events and tasks: the rule Google Calendar needs, and its description in Hebrew.
// repeat = { freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY", interval, days?, nth?, monthDay? }
//   days: weekdays, 0 = Sunday. nth: 1-4 or -1 (last), "the first Monday of the month".

const CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
export const DAY_LABELS = NAMES.map((n) => (n === "שבת" ? n : `יום ${n}`));
const NTH = { 1: "הראשון", 2: "השני", 3: "השלישי", 4: "הרביעי", [-1]: "האחרון" };
const pad = (n) => String(n).padStart(2, "0");
const toDate = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const lastDay = (d) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
const nthOf = (d) => { const n = Math.ceil(d.getDate() / 7); return n === 5 ? -1 : n; };

/** Does the first date fit the rule? ("every Monday" must start on a Monday) */
export function fits(repeat, iso) {
  const d = toDate(iso);
  if (repeat.days?.length && !repeat.days.includes(d.getDay())) return false;
  if (repeat.nth && !(repeat.nth === -1 ? d.getDate() + 7 > lastDay(d) : Math.ceil(d.getDate() / 7) === repeat.nth)) return false;
  if (repeat.monthDay && d.getDate() !== repeat.monthDay) return false;
  return true;
}

/** The first fitting date, from the given date on. */
export function firstDate(repeat, iso) {
  const d = toDate(iso);
  for (let i = 0; i < 400; i++) {
    if (fits(repeat, toISO(d))) return toISO(d);
    d.setDate(d.getDate() + 1);
  }
  return iso;
}

export function toRRule(repeat, iso) {
  const d = toDate(iso);
  const parts = [`FREQ=${repeat.freq}`];
  if (repeat.interval > 1) parts.push(`INTERVAL=${repeat.interval}`);
  if (repeat.freq === "WEEKLY") {
    if (repeat.days?.length > 1) parts.push(`BYDAY=${repeat.days.map((x) => CODES[x]).join(",")}`);
    if (repeat.interval > 1) parts.push("WKST=SU");
  }
  if (repeat.freq === "MONTHLY") {
    if (repeat.days?.length) parts.push(`BYDAY=${repeat.nth || nthOf(d)}${CODES[d.getDay()]}`);
    else if (d.getDate() === 31) parts.push("BYMONTHDAY=-1");   // not every month has a 31st
  }
  return "RRULE:" + parts.join(";");
}

export function describeRepeat(repeat, iso) {
  const n = repeat.interval;
  const d = iso ? toDate(iso) : null;
  const every = {
    DAILY: n === 1 ? "כל יום" : n === 2 ? "כל יומיים" : `כל ${n} ימים`,
    WEEKLY: n === 1 ? "כל שבוע" : n === 2 ? "כל שבועיים" : `כל ${n} שבועות`,
    MONTHLY: n === 1 ? "כל חודש" : n === 2 ? "כל חודשיים" : n === 3 ? "פעם ברבעון" : n === 6 ? "כל חצי שנה" : `כל ${n} חודשים`,
    YEARLY: n === 1 ? "כל שנה" : n === 2 ? "כל שנתיים" : `כל ${n} שנים`
  }[repeat.freq];
  if (repeat.freq === "WEEKLY") {
    const days = repeat.days?.length ? repeat.days : d ? [d.getDay()] : [];
    if (days.length === 1) return `${every} ביום ${NAMES[days[0]]}`;
    if (days.length) return `${every} בימים ${days.slice(0, -1).map((x) => NAMES[x]).join(", ")} ו${NAMES[days.at(-1)]}`;
  }
  if (repeat.freq === "MONTHLY" && repeat.days?.length) {
    const nth = repeat.nth || (d ? nthOf(d) : 0);
    return `${every}, ביום ${NAMES[repeat.days[0]]}${nth ? " " + NTH[nth] : ""}`;
  }
  if (repeat.freq === "MONTHLY" && d) {
    return `${every}, ב-${d.getDate()} לחודש`;
  }
  return every;
}
