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
    || take(state, /(^|\s)(?:ב?יום\s+(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)|ב(שבת))(?:\s+הבא(?:ה)?)?(?=\s|$)/, (m) => {
      const target = WEEKDAYS[m[2] || m[3]];
      let diff = (target - today.getDay() + 7) % 7;
      if (diff === 0) diff = 7;
      setDate(addDays(today, diff));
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
  if (result.type === "birthday") result.allDay = true;
  return result;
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
