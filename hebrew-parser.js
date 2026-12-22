// Understands a free Hebrew sentence (spoken or typed) and pulls out:
// type, for whom, title, date, start and end time. Rule-based and free: no AI service.
// Anything it can't find is left empty for the user to fill in on the confirmation screen.

const pad = (n) => String(n).padStart(2, "0");
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// Hour words, longest first so "אחת עשרה" wins over "אחת".
const NUMBER_WORDS = [
  ["שתים עשרה", 12], ["שתיים עשרה", 12], ["שנים עשר", 12], ["אחת עשרה", 11], ["אחד עשר", 11],
  ["עשרה", 10], ["עשר", 10], ["תשעה", 9], ["תשע", 9], ["שמונה", 8], ["שבעה", 7], ["שבע", 7],
  ["שישה", 6], ["שש", 6], ["חמישה", 5], ["חמש", 5], ["ארבעה", 4], ["ארבע", 4],
  ["שלושה", 3], ["שלוש", 3], ["שתיים", 2], ["שתים", 2], ["שניים", 2], ["אחת", 1], ["אחד", 1]
];
const WORD_TO_NUM = new Map(NUMBER_WORDS);
const WORDS = NUMBER_WORDS.map(([w]) => w).join("|");
const HOUR = `(?:\\d{1,2}(?::\\d{2})?|${WORDS})`;
const FRAC = `(?:\\s+(?:וחצי|ורבע))?`;
const QUAL = `(?:בבוקר|בצהריים|בצהרים|אחהצ|בערב|בלילה)`;
const END = `(?=\\s|$)`;

const MONTHS = {
  "ינואר": 1, "פברואר": 2, "מרץ": 3, "מרס": 3, "אפריל": 4, "מאי": 5, "יוני": 6, "יולי": 7,
  "אוגוסט": 8, "ספטמבר": 9, "אוקטובר": 10, "נובמבר": 11, "דצמבר": 12
};
const WEEKDAYS = { "ראשון": 0, "שני": 1, "שלישי": 2, "רביעי": 3, "חמישי": 4, "שישי": 5, "שבת": 6 };

// The default AM/PM rule (agreed with the family): 1–7 → afternoon/evening, 8–11 → morning, 12 → noon.
export const DEFAULT_PM_HOURS = [1, 2, 3, 4, 5, 6, 7];

function normalize(text) {
  return " " + text
    .replace(/[״”“]/g, '"')
    .replace(/אחה"צ|אחהצ|אחר הצהריים|אחר הצהרים|אחרי הצהריים|אחרי הצהרים/g, "אחהצ")
    .replace(/[,!?;]/g, " ")
    .replace(/(\D)\.|\.(\D)|\.$/g, "$1 $2")      // keep dots inside numbers like 15.1
    .replace(/(^|\s)([בלמה])\s*-\s*(?=\d)/g, "$1$2") // "ב-4" → "ב4"
    .replace(/\s+/g, " ")
    .trim() + " ";
}

/** Find a pattern, hand the match to `use`, and cut the matched words out of the text. */
function take(state, regex, use) {
  const m = state.text.match(regex);
  if (!m) return false;
  if (use(m) === false) return false;
  state.text = (state.text.slice(0, m.index) + " " + state.text.slice(m.index + m[0].length)).replace(/\s+/g, " ");
  if (!state.text.startsWith(" ")) state.text = " " + state.text;
  if (!state.text.endsWith(" ")) state.text += " ";
  return true;
}

function hourValue(token) {
  // token like "4", "16:30", "ארבע", "ארבע וחצי"
  let minutes = 0;
  let t = token.trim();
  if (t.endsWith(" וחצי")) { minutes = 30; t = t.slice(0, -5).trim(); }
  else if (t.endsWith(" ורבע")) { minutes = 15; t = t.slice(0, -5).trim(); }
  let hour;
  if (/^\d/.test(t)) {
    const [h, m] = t.split(":");
    hour = Number(h);
    if (m) minutes = Number(m);
  } else {
    hour = WORD_TO_NUM.get(t);
  }
  if (hour === undefined || hour > 23 || minutes > 59) return null;
  return { hour, minutes };
}

function to24(hour, qualifier) {
  if (hour > 12) return hour;                // already 24-hour, like 16
  switch (qualifier) {
    case "בבוקר": return hour === 12 ? 0 : hour;
    case "בצהריים":
    case "בצהרים": return hour <= 5 ? hour + 12 : hour;
    case "אחהצ":
    case "בערב": return hour < 12 ? hour + 12 : hour;
    case "בלילה": return hour === 12 ? 0 : (hour >= 6 ? hour + 12 : hour);
    default:
      if (hour === 0 || hour === 12) return hour;
      return DEFAULT_PM_HOURS.includes(hour) ? hour + 12 : hour;
  }
}

/** The next such weekday (never today). nextWeek = "בשבוע הבא": the week that starts on the coming Sunday. */
function weekdayDate(today, weekday, nextWeek) {
  if (nextWeek) return addDays(today, 7 - today.getDay() + weekday);
  return addDays(today, (weekday - today.getDay() + 7) % 7 || 7);
}

const hhmm = (totalMinutes) => {
  const t = ((totalMinutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
};

/**
 * @param {string} sentence  what was said or typed
 * @param {object} [options] { now: Date, spouseNames: ["מור"] }
 * @returns {{type, forWhom, title, date, start, end, allDay, heard}}
 */
export function parseHebrew(sentence, options = {}) {
  const now = options.now || new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const state = { text: normalize(sentence || "") };
  const result = { type: null, forWhom: null, title: "", date: null, start: null, end: null, allDay: false, heard: sentence };

  // ---- Type ----
  if (/(^|\s)(יום הולדת|יומולדת|יום הולדת)(\s|$)/.test(state.text)) result.type = "birthday";
  take(state, /(^|\s)(?:משימה|מטלה)(?:\s+חדשה)?(?=\s|$)/, () => { result.type = result.type || "task"; });
  take(state, /(^|\s)אירוע(?:\s+חדש)?(?=\s|$)/, () => { result.type = result.type || "event"; });

  // ---- Command words at the start ("תוסיף", "תקבע לי"...) ----
  take(state, /^\s(?:תוסיף|תוסיפי|הוסף|תקבע|תקבעי|קבע|צור|תיצור|תיצרי|תרשום|תרשמי|רשום|תזכיר|תזכירי)(?:\s+לי)?(?=\s|$)/, () => {});

  // ---- For whom ----
  const spouseWords = ["אשתי", "בעלי", "בת הזוג", "בן הזוג", "בת זוגי", "בן זוגי", ...(options.spouseNames || [])]
    .filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  take(state, new RegExp(`(^|\\s)(?:לשנינו|לשנינו|לכולנו|לשנינו ביחד|לי ול(?:${spouseWords})|בשביל שנינו)(?=\\s|$)`), () => { result.forWhom = "both"; })
    || take(state, new RegExp(`(^|\\s)(?:ל|בשביל\\s+)(?:${spouseWords})(?=\\s|$)`), () => { result.forWhom = "spouse"; })
    || take(state, /(^|\s)(?:רק לי|בשבילי|לי)\s*$/, () => { result.forWhom = "me"; });

  // ---- Date ----
  const setDate = (d) => { result.date = isoDate(d); };
  take(state, /(^|\s)מחרתיים(?=\s|$)/, () => setDate(addDays(today, 2)))
    || take(state, /(^|\s)מחר(?:\s+בבוקר)?(?=\s|$)/, (m) => {
      setDate(addDays(today, 1));
      if (/בבוקר/.test(m[0])) state.morning = true;
    })
    || take(state, /(^|\s)(?:היום|הערב)(?=\s|$)/, (m) => {
      setDate(today);
      if (/הערב/.test(m[0])) state.evening = true;
    })
    || take(state, new RegExp(`(^|\\s)בעוד\\s+(יום|יומיים|שבוע|שבועיים|חודש|(\\d{1,2}|${WORDS})\\s+(?:ימים|שבועות))(?=\\s|$)`), (m) => {
      const what = m[2];
      if (what === "יום") return setDate(addDays(today, 1));
      if (what === "יומיים") return setDate(addDays(today, 2));
      if (what === "שבוע") return setDate(addDays(today, 7));
      if (what === "שבועיים") return setDate(addDays(today, 14));
      if (what === "חודש") return setDate(new Date(today.getFullYear(), today.getMonth() + 1, today.getDate()));
      const n = /^\d/.test(m[3]) ? Number(m[3]) : WORD_TO_NUM.get(m[3]);
      setDate(addDays(today, /שבועות/.test(what) ? n * 7 : n));
    })
    || take(state, /(^|\s)(?:[בל]?יום\s+(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)|ב(שבת)|ב(ראשון|שני|שלישי|רביעי|חמישי|שישי)(?=\s+(?:הבא|ב\S|$)|\s*$))(\s+בשבוע הבא)?(?:\s+הבא(?:ה)?)?(?=\s|$)/, (m) => {
      setDate(weekdayDate(today, WEEKDAYS[m[2] || m[3] || m[4]], !!m[5]));
    })
    || take(state, new RegExp(`(^|\\s)(?:ב|ה|ל)?(\\d{1,2})\\s+(?:ב|ל)?(${Object.keys(MONTHS).join("|")})(?:\\s+(\\d{4}))?(?=\\s|$)`), (m) => {
      const day = Number(m[2]);
      const month = MONTHS[m[3]];
      let year = m[4] ? Number(m[4]) : today.getFullYear();
      let d = new Date(year, month - 1, day);
      if (d.getMonth() !== month - 1) return false;
      if (!m[4] && d < today) d = new Date(year + 1, month - 1, day);
      setDate(d);
    })
    || take(state, /(^|\s)(?:ב|ה|ל)?(\d{1,2})[./](\d{1,2})(?:[./](\d{2}|\d{4}))?(?=\s|$)/, (m) => {
      const day = Number(m[2]);
      const month = Number(m[3]);
      if (month < 1 || month > 12) return false;
      let year = m[4] ? Number(m[4].length === 2 ? "20" + m[4] : m[4]) : today.getFullYear();
      let d = new Date(year, month - 1, day);
      if (d.getMonth() !== month - 1) return false;
      if (!m[4] && d < today) d = new Date(year + 1, month - 1, day);
      setDate(d);
    });

  // ---- Time ----
  let startTok = null, endTok = null, qualifier = null, minus15 = false;
  const grab = (m) => {
    startTok = m.groups.s;
    endTok = m.groups.e || null;
    qualifier = m.groups.q || null;
  };
  take(state, new RegExp(`(^|\\s)(?:בשעה\\s+|בשעות\\s+)?(?:ב|בין\\s+)?רבע\\s+ל-?(?<s>${HOUR})(?:\\s+(?<q>${QUAL}))?${END}`), (m) => { grab(m); minus15 = true; })
    || take(state, new RegExp(`(^|\\s)(?:בשעה\\s+|בשעות\\s+|ב|מ|בין\\s+|משעה\\s+)(?<s>${HOUR}${FRAC})(?:\\s+(?:עד|ל|-)\\s*(?:ה|ל)?(?<e>${HOUR}${FRAC}))?(?:\\s+(?<q>${QUAL}))?${END}`), grab)
    || take(state, new RegExp(`(^|\\s)(?<s>\\d{1,2}:\\d{2})(?:\\s+(?:עד|-)\\s*(?<e>\\d{1,2}(?::\\d{2})?))?(?:\\s+(?<q>${QUAL}))?${END}`), grab)
    || take(state, new RegExp(`(^|\\s)(?<s>${HOUR}${FRAC})\\s+(?<q>${QUAL})${END}`), grab);
  // A time-of-day word on its own ("בערב") without an hour: remember it, remove it from the title.
  take(state, new RegExp(`(^|\\s)(?<q>${QUAL})${END}`), (m) => { if (!qualifier) qualifier = m.groups.q; });
  if (!qualifier && state.evening) qualifier = "בערב";
  if (!qualifier && state.morning) qualifier = "בבוקר";

  if (startTok) {
    const s = hourValue(startTok);
    if (s) {
      let startMin = to24(s.hour, qualifier) * 60 + s.minutes - (minus15 ? 15 : 0);
      result.start = hhmm(startMin);
      if (endTok) {
        const e = hourValue(endTok);
        if (e) {
          let endMin = to24(e.hour, qualifier) * 60 + e.minutes;
          if (endMin <= startMin && e.hour < 12) endMin += 12 * 60;   // "מ10 עד 2" → 10:00–14:00
          if (endMin > startMin) result.end = hhmm(endMin);
        }
      }
    }
  }

  // ---- Title: whatever is left ----
  let title = state.text
    .replace(/(^|\s)(?:בשעה|בשעות|ביום|בתאריך|עד|ב|ל|של|עם|ו)(?=\s*$)/g, " ")  // dangling words at the end
    .replace(/^\s*(?:ב|ל|ו)(?=\s)/, " ")
    .replace(/\s+/g, " ")
    .trim();
  result.title = title;
  // A birthday with an hour may be a party (a one-time event), so let the app ask the type.
  if (result.type === "birthday" && result.start) result.type = null;
  if (result.type === "birthday") result.allDay = true;
  return result;
}

// ---------- Answers to one question at a time ----------

const TENS = { "עשרים": 20, "שלושים": 30, "ארבעים": 40, "חמישים": 50 };
const UNITS = NUMBER_WORDS.filter(([, n]) => n <= 9);
const UNIT_WORDS = UNITS.map(([w]) => w).join("|");

/** "ארבע ועשרים" → "4 ו20", "שלוש עשרה" → "13", "עשרים וחמש" → "25" */
function wordsToDigits(text) {
  const n = (w) => WORD_TO_NUM.get(w);
  return text
    .replace(/(^|\s)ו-\s*(?=\d)/g, "$1ו")
    .replace(new RegExp(`(^|\\s)([בלמוה]?)(${UNIT_WORDS}|שנים) (?:עשרה|עשר)(?=\\s|$)`, "g"),
      (_, a, pre, w) => `${a}${pre}${10 + (w === "שנים" ? 2 : n(w))}`)
    .replace(new RegExp(`(^|\\s)([בלמוה]?)(${Object.keys(TENS).join("|")})(?: ו(${UNIT_WORDS}))?(?=\\s|$)`, "g"),
      (_, a, pre, t, u) => `${a}${pre}${TENS[t] + (u ? n(u) : 0)}`)
    .replace(new RegExp(`(^|\\s)([בלמוה]?)(${WORDS})(?=\\s|$)`, "g"), (_, a, pre, w) => `${a}${pre}${n(w)}`);
}

const ORDINALS = {
  "ראשון": 1, "שני": 2, "שלישי": 3, "רביעי": 4, "חמישי": 5, "שישי": 6,
  "שביעי": 7, "שמיני": 8, "תשיעי": 9, "עשירי": 10
};
const ORDINAL_WORDS = Object.keys(ORDINALS).join("|");

/** Answer to "באיזה תאריך?": "YYYY-MM-DD" or null. */
export function parseDateAnswer(text, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const t = wordsToDigits(normalize(text || "")).replace(/(^|\s)עוד /, "$1בעוד ");
  const dayNumber = (w) => (/^\d/.test(w) ? Number(w) : ORDINALS[w]);
  const build = (day, month, year) => {
    let d = new Date(year || today.getFullYear(), month - 1, day);
    if (month < 1 || month > 12 || d.getMonth() !== month - 1) return null;
    if (!year && d < today) d = new Date(today.getFullYear() + 1, month - 1, day);
    return isoDate(d);
  };
  let m;
  // A full date comes first: "יום שלישי 29 בדצמבר", "הראשון בינואר", "15 לשני"
  m = t.match(new RegExp(`(?:^|\\s)[בהל]?(\\d{1,2}|${ORDINAL_WORDS}) [בל]?(${Object.keys(MONTHS).join("|")})(?: (\\d{4}))?(?=\\s|$)`));
  if (m) return build(dayNumber(m[1]), MONTHS[m[2]], Number(m[3]) || 0);
  m = t.match(/(?:^|\s)[בהל]?(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2}))?(?=\s|$)/);
  if (m) return build(Number(m[1]), Number(m[2]), m[3] ? Number(m[3].length === 2 ? "20" + m[3] : m[3]) : 0);
  m = t.match(new RegExp(`(?:^|\\s)[בהל]?(\\d{1,2}) ל(\\d{1,2}|${ORDINAL_WORDS})(?=\\s|$)`));
  if (m) return build(Number(m[1]), dayNumber(m[2]), 0);
  m = t.match(/(?:^|\s)[בהל]?(\d{1,2}) (?:לחודש|בחודש|החודש)(?=\s|$)/);
  if (m) {
    const day = Number(m[1]);
    const d = new Date(today.getFullYear(), today.getMonth() + (day < today.getDate() ? 1 : 0), day);
    return d.getDate() === day ? isoDate(d) : null;
  }
  m = t.match(/(?:^|\s)[בלה]?(?:יום )?[בה]?(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)(?=\s|$)/);
  if (m) return isoDate(weekdayDate(today, WEEKDAYS[m[1]], /שבוע הבא/.test(t)));
  return parseHebrew(t, { now }).date;    // היום, מחר, מחרתיים, בעוד שבוע...
}

/** Answer to "באיזו שעה?": { start, end? } or { allDay: true } or null. */
export function parseTimeAnswer(text) {
  const t = wordsToDigits(normalize(text || "")).replace(/לפנות בוקר/g, "בבוקר").replace(/ הערב /g, " בערב ");
  if (/יום שלם|היום השלם|כל היום|(?:בלי|ללא|אין) שעה/.test(t)) return { allDay: true };
  const q = (t.match(new RegExp(`\\s(${QUAL})(?=\\s)`)) || [])[1] || null;
  const PRE = "(?:^|\\s)(?:ב|מ|ל|ה)?";
  const TIME = "(\\d{1,2})(?:[:.](\\d{2})| ו?(\\d{1,2})(?: דקות)?| (וחצי|ורבע))?";
  const make = (h, a, b, frac) => {
    const min = frac === "וחצי" ? 30 : frac === "ורבע" ? 15 : Number(a || b || 0);
    return Number(h) > 23 || min > 59 ? null : to24(Number(h), q) * 60 + min;
  };
  let m = t.match(new RegExp(`${PRE}(רבע|\\d{1,2})(?: דקות)? ל ?(\\d{1,2})(?=\\s)`));   // "רבע ל4", "10 ל4"
  if (m) {
    const at = make(m[2]);
    return at === null ? null : { start: hhmm(at - (m[1] === "רבע" ? 15 : Number(m[1]))) };
  }
  m = t.match(/\s[ב]?([01]?\d|2[0-3])([0-5]\d)(?=\s)/);                                     // "1630"
  if (m && m[0].trim().replace(/\D/g, "").length >= 3) return { start: hhmm(to24(Number(m[1]), q) * 60 + Number(m[2])) };
  m = t.match(new RegExp(`${PRE}${TIME}(?: (?:${QUAL}))?(?: ?(?:עד|-) ?[הל]?${TIME})?(?=\\s)`));
  if (m) {
    const start = make(m[1], m[2], m[3], m[4]);
    if (start === null) return null;
    const out = { start: hhmm(start) };
    if (m[5]) {
      let end = make(m[5], m[6], m[7], m[8]);
      if (end !== null && end <= start && Number(m[5]) < 12) end += 720;
      if (end !== null && end > start && end < 1440) out.end = hhmm(end);
    }
    return out;
  }
  if (/ (בצהריים|בצהרים) /.test(t)) return { start: "12:00" };
  if (/חצות/.test(t)) return { start: "00:00" };
  return null;
}

const DAY_NAMES = Object.keys(WEEKDAYS);

/** "ימים א, ג, ה" → "ימים ראשון שלישי חמישי". A lone "ו" before another day is "and", not Friday. */
function dayLettersToNames(t) {
  if (!/ [בו]?(?:יום|ימים|ימי) /.test(t)) return t;
  const letters = { "א": 0, "ב": 1, "ג": 2, "ד": 3, "ה": 4, "ו": 5, "ש": 6 };
  return t.replace(/(\s)(ו?)([אבגדהוש])(['׳]?)(?=\s)/g, (all, space, and, letter, mark, at) => {
    const next = t.slice(at + all.length);
    if (letter === "ו" && !mark && new RegExp(`^ (?:[אבגדהש]['׳]? |${DAY_NAMES.join("|")})`).test(next)) return " ";
    return space + DAY_NAMES[letters[letter]];
  });
}

/** All the weekdays mentioned, in order: a list, a range ("ראשון עד חמישי") or "כל יום חוץ משבת". */
function mentionedDays(t) {
  const D = `(${DAY_NAMES.join("|")})`;
  const range = t.match(new RegExp(` מ?(?:יום )?${D} (?:ו?עד) (?:יום )?${D}(?= )`));
  const [listed, excluded = ""] = t.split(/ (?:חוץ|למעט|מלבד|פרט ל)/);
  const find = (part) => [...` ${part} `.matchAll(new RegExp(`\\s(?:ומ|ול|וב|[בלומ])?${D}(?=\\s)`, "g"))].map((m) => WEEKDAYS[m[1]]);
  const all = [0, 1, 2, 3, 4, 5, 6];
  let days = find(listed);
  if (range) {
    const [from, to] = [WEEKDAYS[range[1]], WEEKDAYS[range[2]]];
    days = days.concat(all.filter((d) => (from <= to ? d >= from && d <= to : d >= from || d <= to)));
  }
  const not = find(excluded);
  if (not.length) days = (days.length ? days : all).filter((d) => !not.includes(d));
  return [...new Set(days)].sort();
}

/** Answer to "מה התדירות?": a repeat object (see repeat.js) or null. */
export function parseFrequencyAnswer(text) {
  const t = dayLettersToNames(wordsToDigits(normalize(text || "")));
  const repeat = (freq, interval) => ({ freq, interval });
  const DAY = "(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)";
  const unique = mentionedDays(t);
  const nth = t.match(new RegExp(`${DAY} ה(ראשון|שני|שלישי|רביעי|אחרון) `));
  const count = (unit) => Number((t.match(new RegExp(`(\\d{1,2}) ${unit}`)) || [])[1]);
  const has = (re) => re.test(t);
  let r = null;
  if (has(/ימי חול|יום חול|ימי עבודה|יום עבודה|אמצע ה?שבוע/)) return { ...repeat("WEEKLY", 1), days: [0, 1, 2, 3, 4] };
  if (has(/יומיים/)) r = repeat("DAILY", 2);
  else if (count("ימים")) r = repeat("DAILY", count("ימים"));
  else if (has(/שבועיים|דו שבועי/)) r = repeat("WEEKLY", 2);
  else if (count("שבועות")) r = repeat("WEEKLY", count("שבועות"));
  else if (has(/חודשיים|דו חודשי/)) r = repeat("MONTHLY", 2);
  else if (count("חודשים")) r = repeat("MONTHLY", count("חודשים"));
  else if (has(/רבעון|רבעוני/)) r = repeat("MONTHLY", 3);
  else if (has(/חצי שנה|חצי שנתי/)) r = repeat("MONTHLY", 6);
  else if (has(/שנתיים/)) r = repeat("YEARLY", 2);
  else if (has(/חודש/)) r = repeat("MONTHLY", 1);
  else if (has(/שנה|שנתי/)) r = repeat("YEARLY", 1);
  else if (has(/שבוע/) || unique.length) r = repeat("WEEKLY", 1);
  else if (has(/כל יום|יומי|יום יום|פעם ביום/)) r = repeat("DAILY", 1);
  if (!r || r.interval < 1) return null;
  // "twice a week" without saying which days: ask again.
  if (r.freq === "WEEKLY" && has(/פעמיים|\d פעמים/) && unique.length < 2) return null;
  if (r.freq === "WEEKLY" && unique.length) r.days = unique;
  if (r.freq === "MONTHLY") {
    if (unique.length) {
      r.days = nth ? [WEEKDAYS[nth[1]]] : unique.slice(0, 1);
      if (nth) r.nth = nth[2] === "אחרון" ? -1 : ORDINALS[nth[2]];
    } else {
      const day = Number((t.match(/ [בה]?(\d{1,2}) (?:[בל]כל חודש|[בל]חודש|של החודש)/) || [])[1]);
      if (day >= 1 && day <= 31) r.monthDay = day;
    }
  }
  return r;
}

/** Answer to "האם האירוע חד פעמי?": "once", "repeat", a repeat object ("לא, כל שבוע"), or null. */
export function parseOnceAnswer(text) {
  const t = normalize(text || "");
  const frequency = parseFrequencyAnswer(text);
  if (frequency) return frequency;
  if (/\s(לא|חוזר|חוזרת|קבוע|קבועה)\s/.test(t)) return "repeat";
  if (/חד פעמי|חד-פעמי|פעם אחת/.test(t)) return "once";
  return { yes: "once", no: "repeat" }[parseYesNo(text)] || null;
}

/** Answer to "כמה זמן נמשך האירוע?": { minutes } or { allDay: true } or null. */
export function parseDurationAnswer(text) {
  const t = wordsToDigits(normalize(text || ""));
  if (/יום שלם|היום השלם|כל היום/.test(t)) return { allDay: true };
  const ok = (minutes) => (minutes >= 5 && minutes < 1440 ? { minutes: Math.round(minutes) } : null);
  const extra = (e) => (!e ? 0 : e === "חצי" ? 30 : e === "רבע" ? 15 : Number(e));
  const EXTRA = "(?: ו(חצי|רבע|\\d{1,2})(?: דקות| דקה)?)?(?=\\s)";
  if (/שלושת רבעי|שלושה רבעי|3 רבעי/.test(t)) return ok(45);
  let m;
  if ((m = t.match(new RegExp(`\\sשעתיים${EXTRA}`)))) return ok(120 + extra(m[1]));
  if ((m = t.match(/\s(\d{1,2}):(\d{2})(?=\s)/))) return ok(Number(m[1]) * 60 + Number(m[2]));
  if ((m = t.match(/\s(\d{1,2}(?:\.\d{1,2})?)(?: ו(חצי|רבע))? שעות(?: ו(חצי|רבע|\d{1,2})(?: דקות)?)?(?=\s)/))) {
    return ok(Number(m[1]) * 60 + extra(m[2]) + extra(m[3]));
  }
  if (/ חצי שעה /.test(t)) return ok(30);
  if (/ רבע שעה /.test(t)) return ok(15);
  if ((m = t.match(new RegExp(`\\sשעה(?: (?:1|אחת))?${EXTRA}`)))) return ok(60 + extra(m[1]));
  if ((m = t.match(/\s(\d{1,3}) (?:דקות|דק)/))) return ok(Number(m[1]));
  if ((m = t.match(/^\s(\d{1,2})(?: ו(חצי|רבע))?\s$/))) return Number(m[1]) <= 12 ? ok(Number(m[1]) * 60 + extra(m[2])) : ok(Number(m[1]));
  return null;
}

/** Understand a one-word answer to "what type is it?" */
export function parseTypeAnswer(text) {
  const t = normalize(text || "");
  if (/יום הולדת|יומולדת/.test(t)) return "birthday";
  if (/משימה|מטלה|תזכורת/.test(t)) return "task";
  if (/אירוע|פגישה|ארוע/.test(t)) return "event";
  return null;
}

/**
 * Answer to "למי מיועד האירוע?": "me", "spouse", "both" or null.
 * @param {string[]} spouseNames e.g. ["מור"]
 */
export function parseWhoAnswer(text, spouseNames = []) {
  const t = normalize(text || "");
  const names = spouseNames.filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const spouse = ["אשתי", "בעלי", "בת הזוג", "בן הזוג", "בת זוגי", "בן זוגי", "זוגתי", "בת/בן הזוג", ...names].join("|");
  if (/שנינו|כולנו|ביחד|יחד/.test(t) || new RegExp(`לי ו(?:ל|ב)?(?:${spouse})`).test(t)) return "both";
  if (new RegExp(`(?:${spouse})`).test(t)) return "spouse";
  if (/(^|\s)(לי|בשבילי|עבורי|אני|רק לי|אליי|אלי)(\s|$)/.test(t)) return "me";
  return null;
}

/** Answer to "לשמור?": "yes", "no" or null. */
export function parseYesNo(text) {
  const t = normalize(text || "");
  if (/(^|\s)(לא|ביטול|בטל|תבטל|עצור|רגע|תקן|לתקן|אל תשמור)(\s|$)/.test(t)) return "no";
  if (/(^|\s)(כן|שמור|תשמור|לשמור|אישור|מאשר|מאשרת|אשר|בסדר|נכון|סבבה|יאללה|אוקיי|אוקי|בטח|מעולה)(\s|$)/.test(t)) return "yes";
  return null;
}
