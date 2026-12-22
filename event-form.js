// The add / confirm form: event, task or birthday.
// Filled in by hand, or pre-filled from a voice command. The user checks it and taps "אישור ושמירה".
import { getAccessToken, hasSavedToken, createCalendarEvent, explainGoogleError } from "./google-api.js";
import { listen, cancelListening, speak, voiceSupported } from "./voice.js";
import { parseYesNo } from "./hebrew-parser.js";
import { toRRule, describeRepeat, fits, firstDate } from "./repeat.js";

const TIME_ZONE = "Asia/Jerusalem";
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, "0");

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function toMinutes(time) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}
function fromMinutes(total) {
  const t = ((total % 1440) + 1440) % 1440;
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
}
function nextDay(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}
/** Length of an event; an end before the start means it ends the next day. */
function lengthOf(start, end) {
  return (toMinutes(end) - toMinutes(start) + 1440) % 1440;
}
const MAX_OVERNIGHT = 12 * 60;   // longer than this is more likely a typing mistake

let customRepeat = null;   // a spoken rule that isn't one of the list's simple choices

function selectedRepeat() {
  const v = $("ev-repeat").value;
  if (selectedType() === "birthday" || !v) return null;
  if (v === "custom") return customRepeat;
  if (v === "DAYS") {
    const days = [...document.querySelectorAll("#ev-days :checked")].map((c) => Number(c.value));
    return { freq: "WEEKLY", interval: 1, days };
  }
  const [freq, interval] = v.split(":");
  return { freq, interval: Number(interval) };
}

function showRepeat(repeat, date) {
  customRepeat = null;
  $("ev-repeat-custom").hidden = true;
  $("ev-repeat").value = "";
  for (const c of document.querySelectorAll("#ev-days input")) c.checked = !!repeat?.days?.includes(Number(c.value));
  if (!repeat) return;
  if (repeat.freq === "WEEKLY" && repeat.interval === 1 && repeat.days?.length > 1) {
    $("ev-repeat").value = "DAYS";
    return;
  }
  // A weekly rule on one day, or a monthly rule on a day number, simply follows the date.
  const follows = !repeat.days?.length || (repeat.freq === "WEEKLY" && repeat.days.length === 1);
  if (follows) $("ev-repeat").value = `${repeat.freq}:${repeat.interval}`;
  if ($("ev-repeat").value) return;
  customRepeat = follows ? { freq: repeat.freq, interval: repeat.interval } : repeat;
  $("ev-repeat-custom").textContent = describeRepeat(customRepeat, date);
  $("ev-repeat-custom").hidden = false;
  $("ev-repeat").value = "custom";
}
export function firstName(member) {
  return (member?.name || "").split(" ")[0] || member?.email || "";
}

const selectedType = () => document.querySelector('input[name="ev-type"]:checked')?.value || "event";
const selectedWho = () => document.querySelector('input[name="ev-for"]:checked')?.value || "me";

let ctx = null;            // { me, spouse, onClose, onAnother }
let lastStart = "";

/**
 * Open the form.
 * context: { me, spouse (or null), onClose, onAnother }
 * prefill (optional, from the voice parser): { type, forWhom, title, date, start, end, allDay, heard }
 * options.voiceConfirm: read a summary aloud and ask "לשמור?" (answer by voice).
 */
export function openEventForm(context, prefill = null, options = {}) {
  ctx = context;
  stopVoiceConfirm();
  const form = $("event-form");
  form.reset();
  $("event-error").hidden = true;
  $("event-success").hidden = true;
  form.hidden = false;

  // "For whom" options
  const spouse = ctx.spouse;
  $("ev-for-spouse-label").textContent = spouse ? `ל-${firstName(spouse)}` : "לבן/בת הזוג";
  for (const id of ["ev-for-spouse", "ev-for-both"]) $(id).disabled = !spouse;
  $("ev-no-spouse").hidden = !!spouse;

  if (prefill) {
    // From voice: show exactly what was understood; whatever wasn't understood stays empty.
    $("event-heading").textContent = "אישור: בדקו שהכול נכון";
    $("ev-heard").textContent = `שמעתי: "${prefill.heard}"`;
    $("ev-heard").hidden = !prefill.heard;
    $(`ev-type-${prefill.type || "event"}`).checked = true;
    $("ev-title").value = prefill.title || "";
    $("ev-date").value = prefill.date || "";
    $("ev-start").value = prefill.start || "";
    $("ev-end").value = prefill.end || (prefill.start ? fromMinutes(toMinutes(prefill.start) + 60) : "");
    $("ev-allday").checked = !!prefill.allDay;
    const who = prefill.forWhom && (prefill.forWhom === "me" || spouse) ? prefill.forWhom : "me";
    $(`ev-for-${who}`).checked = true;
    showRepeat(prefill.repeat, prefill.date);
    lastStart = prefill.start || "";
  } else {
    // By hand: today, the next full hour, for one hour.
    $("event-heading").textContent = "הוספה חדשה";
    $("ev-heard").hidden = true;
    $("ev-type-event").checked = true;
    const start = fromMinutes((new Date().getHours() + 1) * 60);
    $("ev-date").value = todayISO();
    $("ev-start").value = start;
    $("ev-end").value = fromMinutes(toMinutes(start) + 60);
    $("ev-for-me").checked = true;
    showRepeat(null);
    lastStart = start;
  }
  updateForType();
  window.scrollTo(0, 0);
  if (prefill && options.voiceConfirm && voiceSupported) startVoiceConfirm();
}

// ---- Step 4: "לשמור?" by voice ----

let confirmId = 0;

function stopVoiceConfirm(message) {
  confirmId++;
  cancelListening();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  $("ev-voice-mic").classList.remove("listening");
  if (message) $("ev-voice-status").textContent = message;
  else $("ev-voice-box").hidden = true;
}

function voiceStatus(text) {
  $("ev-voice-box").hidden = false;
  $("ev-voice-status").textContent = text;
}

/** What is missing before saving, as a short spoken sentence (or "" if nothing). */
function missingText() {
  const type = selectedType();
  if (!$("ev-title").value.trim()) return type === "task" ? "לא הבנתי מה המשימה." : "לא הבנתי את שם האירוע.";
  if (!$("ev-date").value) return "לא הבנתי את התאריך.";
  if (type !== "birthday" && !$("ev-allday").checked && !$("ev-start").value) return "לא הבנתי את השעה.";
  if (type === "event" && !$("ev-allday").checked && !$("ev-end").value) return "לא הבנתי כמה זמן נמשך האירוע.";
  return "";
}

function spokenDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const day = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((day - today) / 86400000);
  if (diff === 0) return "היום";
  if (diff === 1) return "מחר";
  return day.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" });
}

function spokenLength(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return m === 30 ? "חצי שעה" : `${m} דקות`;
  const hours = h === 1 ? "שעה" : h === 2 ? "שעתיים" : `${h} שעות`;
  return !m ? hours : m === 30 ? `${hours} וחצי` : m === 15 ? `${hours} ורבע` : `${hours} ו-${m} דקות`;
}

/** A short summary of the form, to read aloud. */
export function spokenSummary() {
  const type = selectedType();
  const parts = [];
  const title = $("ev-title").value.trim();
  const label = type === "task" ? "משימה: " : type === "birthday" ? "יום הולדת: " : "אירוע: ";
  parts.push(type === "birthday" && title.startsWith("יום הולדת") ? title : label + title);
  const date = $("ev-date").value;
  const repeat = selectedRepeat();
  if (date && repeat) parts.push(describeRepeat(repeat, date), `החל מ${spokenDate(date)}`);
  else if (date) parts.push(spokenDate(date));
  if (type !== "birthday") {
    const start = $("ev-start").value;
    const end = $("ev-end").value;
    if ($("ev-allday").checked) parts.push("יום שלם");
    else if (start) {
      parts.push(`בשעה ${start}`);
      if (type === "event" && end) parts.push(`למשך ${spokenLength(lengthOf(start, end))}`);
    }
  }
  const who = selectedWho();
  parts.push(who === "both" ? "לשנינו" : who === "spouse" ? `ל${firstName(ctx.spouse)}` : "רק לך");
  return parts.join(", ");
}

function startVoiceConfirm() {
  const id = ++confirmId;
  const missing = missingText();
  if (missing) {
    voiceStatus(`${missing} השלימו בטופס ולחצו "אישור ושמירה".`);
    $("ev-voice-mic").hidden = true;
    speak(`${missing} השלימו בטופס.`);
    return;
  }
  $("ev-voice-mic").hidden = false;
  const text = `${spokenSummary()}. לשמור?`;
  voiceStatus("🔊 " + text);
  speak(text).then(() => {
    if (id === confirmId) listenForConfirm(id, 0);
  });
}

function listenForConfirm(id, tries) {
  voiceStatus("🎤 מקשיב… אמרו \"כן\" כדי לשמור, או \"לא\" כדי לתקן");
  $("ev-voice-mic").classList.add("listening");
  const again = () => {
    if (id !== confirmId) return;
    if (tries < 1) {
      voiceStatus("🔊 לא הבנתי. לשמור? כן או לא?");
      speak("לא הבנתי. לשמור? כן או לא?").then(() => { if (id === confirmId) listenForConfirm(id, tries + 1); });
    } else {
      voiceStatus("לא הבנתי. לחצו \"אישור ושמירה\", או \"לענות בקול\" ונסו שוב.");
    }
  };
  listen({
    silenceMs: 1000,
    isComplete: (t) => !!parseYesNo(t),
    onText: (t) => { if (id === confirmId) voiceStatus(`שמעתי: ${t}`); },
    onDone: (t) => {
      $("ev-voice-mic").classList.remove("listening");
      if (id !== confirmId) return;
      const answer = t ? parseYesNo(t) : null;
      if (answer === "yes") voiceSave();
      else if (answer === "no") {
        stopVoiceConfirm("בסדר. תקנו את מה שצריך בטופס ולחצו \"אישור ושמירה\".");
        speak("בסדר. תקנו בטופס.");
      } else again();
    },
    onError: (code) => {
      $("ev-voice-mic").classList.remove("listening");
      if (id !== confirmId) return;
      if (code === "no-speech") again();
      else voiceStatus("לחצו \"אישור ושמירה\" כדי לשמור.");
    }
  });
}

function voiceSave() {
  // The first time, Google shows a permission window, and the phone opens it only after a tap.
  if (!hasSavedToken()) {
    stopVoiceConfirm("👆 לחצו \"אישור ושמירה\". בפעם הראשונה Google מבקש אישור בלחיצה.");
    speak("לחצו על אישור ושמירה.");
    return;
  }
  stopVoiceConfirm("שומר…");
  save({ byVoice: true });
}

/** Show only the fields that make sense for the chosen type. */
function updateForType() {
  const type = selectedType();
  const isTask = type === "task";
  const isBirthday = type === "birthday";
  $("ev-title-label").textContent = isTask ? "מה המשימה?" : isBirthday ? "של מי יום ההולדת?" : "מה האירוע?";
  $("ev-title").placeholder = isTask ? "למשל: לשלם חשבון חשמל" : isBirthday ? "למשל: יום הולדת לסבתא" : "למשל: רופא שיניים לנועה";
  $("ev-date-label").textContent = isBirthday ? "תאריך יום ההולדת" : "תאריך";
  $("ev-task-note").hidden = !isTask;
  $("ev-task-note").textContent = $("ev-allday").checked
    ? "המשימה תופיע ביומן בראש היום. ההתראה היא לפי הגדרת \"יום שלם\" ב-Google Calendar."
    : "המשימה תישמר ביומן, עם התראה בטלפון בשעה שנבחרה.";
  $("ev-start-label").textContent = isTask ? "שעת ההתראה" : "משעה";
  $("ev-end-box").hidden = isTask;
  $("ev-allday-box").hidden = isBirthday;
  $("ev-repeat-box").hidden = isBirthday;
  $("ev-days-box").hidden = isBirthday || $("ev-repeat").value !== "DAYS";
  $("ev-location-box").hidden = isTask || isBirthday;
  $("ev-times").hidden = isBirthday || $("ev-allday").checked;
  const start = $("ev-start").value;
  const end = $("ev-end").value;
  $("ev-overnight").hidden = !(type === "event" && !$("ev-allday").checked && start && end && end !== "00:00"
    && end < start && lengthOf(start, end) <= MAX_OVERNIGHT);
}

function setup() {
  for (const r of document.querySelectorAll('input[name="ev-type"]')) r.addEventListener("change", updateForType);
  for (const r of document.querySelectorAll('input[name="ev-for"]')) r.addEventListener("change", updateForType);
  $("ev-allday").addEventListener("change", updateForType);
  $("ev-end").addEventListener("change", updateForType);
  $("ev-repeat").addEventListener("change", updateForType);
  // The spoken rule's text may depend on the date ("the 4th Thursday of the month").
  $("ev-date").addEventListener("change", () => {
    if (customRepeat && $("ev-date").value) $("ev-repeat-custom").textContent = describeRepeat(customRepeat, $("ev-date").value);
  });

  // Moving the start time moves the end time too (keeps the same length).
  $("ev-start").addEventListener("change", () => {
    const s = $("ev-start").value;
    const e = $("ev-end").value;
    if (lastStart && s && e) {
      const length = lengthOf(lastStart, e);
      if (length > 0 && length <= MAX_OVERNIGHT) $("ev-end").value = fromMinutes(toMinutes(s) + length);
    } else if (s && !e) {
      $("ev-end").value = fromMinutes(toMinutes(s) + 60);
    }
    lastStart = s;
    updateForType();
  });

  // Touching the form means "I'm fixing something": stop the voice question.
  const form = $("event-form");
  const userEdits = () => {
    if (!$("ev-voice-box").hidden && confirmId) stopVoiceConfirm("תקנו את מה שצריך ולחצו \"אישור ושמירה\".");
  };
  form.addEventListener("input", userEdits);
  form.addEventListener("change", userEdits);
  $("ev-voice-mic").addEventListener("click", () => {
    const id = ++confirmId;
    cancelListening();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    listenForConfirm(id, 0);
  });

  $("ev-cancel").addEventListener("click", () => { stopVoiceConfirm(); ctx?.onClose(); });
  $("ev-done").addEventListener("click", () => ctx?.onClose());
  $("ev-another").addEventListener("click", () => (ctx?.onAnother ? ctx.onAnother() : openEventForm(ctx)));

  $("event-form").addEventListener("submit", (e) => {
    e.preventDefault();
    stopVoiceConfirm();
    save();
  });
}

function showError(text) {
  $("ev-voice-box").hidden = true;
  $("event-error").textContent = text;
  $("event-error").hidden = false;
}

function save({ byVoice = false } = {}) {
  $("event-error").hidden = true;
  const type = selectedType();
  const title = $("ev-title").value.trim();
  let date = $("ev-date").value;
  const allDay = type === "birthday" || $("ev-allday").checked;
  const start = $("ev-start").value;
  const end = $("ev-end").value;
  const forWhom = selectedWho();
  const timedTask = type === "task" && !allDay;
  const notes = $("ev-notes").value.trim();
  const spouse = ctx.spouse;

  // Check the fields first (no waiting here, so Google's permission window is not blocked).
  if (!title) return showError(type === "task" ? "נא לכתוב מה המשימה." : "נא לכתוב מה האירוע.");
  if (!date) return showError("נא לבחור תאריך.");
  const repeat = selectedRepeat();
  if (repeat?.days && !repeat.days.length) return showError("נא לסמן באילו ימים בשבוע.");
  // Chosen weekdays: start on the first of them, from the chosen date on.
  if (repeat && $("ev-repeat").value === "DAYS") $("ev-date").value = date = firstDate(repeat, date);
  if (repeat && !fits(repeat, date)) return showError("התאריך לא מתאים לחזרה שנבחרה (" + describeRepeat(repeat) + "). שנו את התאריך או את החזרה.");
  if (timedTask && !start) return showError("נא לבחור שעה, או לסמן \"יום שלם\".");
  if (type === "event" && !allDay) {
    if (!start || !end) return showError("נא לבחור שעת התחלה ושעת סיום, או לסמן \"יום שלם\".");
    // An end before the start means it ends the next day (22:00–01:00). "00:00" is midnight.
    const overnight = toMinutes(end) < toMinutes(start);
    if (end === start || (overnight && end !== "00:00" && lengthOf(start, end) > MAX_OVERNIGHT)) {
      return showError("שעת הסיום חייבת להיות אחרי שעת ההתחלה.");
    }
  }
  if (forWhom !== "me" && !spouse) return showError("בן/בת הזוג עוד לא התחברו לאפליקציה.");

  const tokenPromise = getAccessToken();   // must run right away, inside the click
  const button = $("ev-save");
  button.disabled = true;
  button.textContent = "שומר…";

  const event = { summary: type === "task" ? `✔️ ${title}` : title };
  const location = $("ev-location").value.trim();
  if (location && type === "event") event.location = location;
  if (notes) event.description = notes;
  if (allDay) {
    event.start = { date };
    event.end = { date: nextDay(date) };
  } else {
    const endTime = timedTask ? fromMinutes(toMinutes(start) + 15) : end;   // a task is a short mark
    const endDate = toMinutes(endTime) < toMinutes(start) ? nextDay(date) : date;
    event.start = { dateTime: `${date}T${start}:00`, timeZone: TIME_ZONE };
    event.end = { dateTime: `${endDate}T${endTime}:00`, timeZone: TIME_ZONE };
  }
  if (type === "task") event.transparency = "transparent";   // a task doesn't make the time busy
  // Alert exactly at the chosen hour. An invited spouse gets alerts by their own calendar settings.
  if (timedTask) event.reminders = { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] };
  // All-day items: Google's API can't alert after midnight (e.g. 7:00 that day), so each person sets
  // that once in their own Google Calendar settings, and we use their default.
  if (allDay) event.reminders = { useDefault: true };
  if (type === "birthday") {
    event.recurrence = ["RRULE:FREQ=YEARLY"];   // every year
    event.transparency = "transparent";
  }
  if (repeat) event.recurrence = [toRRule(repeat, date)];
  if (forWhom !== "me") event.attendees = [{ email: spouse.email }];
  // An event only for the spouse still sits in the creator's calendar (family decision, option A),
  // so it's marked "free" there and doesn't block the creator's time.
  if (forWhom === "spouse") event.transparency = "transparent";

  createCalendarEvent(tokenPromise, event)
    .then((created) => {
      $("event-form").hidden = true;
      $("ev-heard").hidden = true;
      $("ev-success-title").textContent =
        timedTask ? `המשימה נשמרה ביומן, עם התראה ב-${start}` :
        type === "task" ? "המשימה נשמרה ביומן" :
        type === "birthday" ? "יום ההולדת נשמר ביומן (חוזר כל שנה)" :
        "האירוע נשמר ביומן שלך";
      if (repeat) $("ev-success-title").textContent += ` (${describeRepeat(repeat, date)})`;
      const invited = forWhom !== "me";
      $("ev-success-invite").textContent = invited
        ? `הזמנה נשלחה ל-${firstName(spouse)} ב-Gmail, עם אפשרות לאשר או לדחות.`
        : "";
      $("ev-success-invite").hidden = !invited;
      $("ev-open-link").href = created.htmlLink || "https://calendar.google.com/";
      $("event-success").hidden = false;
      $("ev-voice-box").hidden = true;
      if (byVoice) speak(invited ? `נשמר, והזמנה נשלחה ל${firstName(spouse)}.` : "נשמר.");
    })
    .catch((err) => {
      $("ev-voice-box").hidden = true;
      showError(explainGoogleError(err));
    })
    .finally(() => {
      button.disabled = false;
      button.textContent = "אישור ושמירה";
    });
}

setup();
