// The add / confirm form: event, task or birthday.
// Filled in by hand, or pre-filled from a voice command. The user checks it and taps "אישור ושמירה".
import { getAccessToken, createCalendarEvent, createTask, explainGoogleError } from "./google-api.js";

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
export function firstName(member) {
  return (member?.name || "").split(" ")[0] || member?.email || "";
}

const selectedType = () => document.querySelector('input[name="ev-type"]:checked')?.value || "event";

let ctx = null;            // { me, spouse, onClose, onAnother }
let lastStart = "";

/**
 * Open the form.
 * context: { me, spouse (or null), onClose, onAnother }
 * prefill (optional, from the voice parser): { type, forWhom, title, date, start, end, allDay, heard }
 */
export function openEventForm(context, prefill = null) {
  ctx = context;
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
    lastStart = start;
  }
  updateForType();
  window.scrollTo(0, 0);
}

/** Show only the fields that make sense for the chosen type. */
function updateForType() {
  const type = selectedType();
  const isTask = type === "task";
  const isBirthday = type === "birthday";
  $("ev-title-label").textContent = isTask ? "מה המשימה?" : isBirthday ? "של מי יום ההולדת?" : "מה האירוע?";
  $("ev-title").placeholder = isTask ? "למשל: לשלם חשבון חשמל" : isBirthday ? "למשל: יום הולדת לסבתא" : "למשל: רופא שיניים לנועה";
  $("ev-date-label").textContent = isTask ? "עד מתי? (לא חובה)" : isBirthday ? "תאריך יום ההולדת" : "תאריך";
  $("ev-for-box").hidden = isTask;           // tasks go to the creator's own Google Tasks
  $("ev-task-note").hidden = !isTask;
  $("ev-allday-box").hidden = isTask || isBirthday;
  $("ev-location-box").hidden = isTask || isBirthday;
  $("ev-times").hidden = isTask || isBirthday || $("ev-allday").checked;
}

function setup() {
  for (const r of document.querySelectorAll('input[name="ev-type"]')) r.addEventListener("change", updateForType);
  $("ev-allday").addEventListener("change", updateForType);

  // Moving the start time moves the end time too (keeps the same length).
  $("ev-start").addEventListener("change", () => {
    const s = $("ev-start").value;
    const e = $("ev-end").value;
    if (lastStart && s && e) {
      const length = toMinutes(e) - toMinutes(lastStart);
      if (length > 0) $("ev-end").value = fromMinutes(toMinutes(s) + length);
    } else if (s && !e) {
      $("ev-end").value = fromMinutes(toMinutes(s) + 60);
    }
    lastStart = s;
  });

  $("ev-cancel").addEventListener("click", () => ctx?.onClose());
  $("ev-done").addEventListener("click", () => ctx?.onClose());
  $("ev-another").addEventListener("click", () => (ctx?.onAnother ? ctx.onAnother() : openEventForm(ctx)));

  $("event-form").addEventListener("submit", (e) => {
    e.preventDefault();
    save();
  });
}

function showError(text) {
  $("event-error").textContent = text;
  $("event-error").hidden = false;
}

function save() {
  $("event-error").hidden = true;
  const type = selectedType();
  const title = $("ev-title").value.trim();
  const date = $("ev-date").value;
  const allDay = type === "birthday" || $("ev-allday").checked;
  const start = $("ev-start").value;
  const end = $("ev-end").value;
  const forWhom = type === "task" ? "me" : (document.querySelector('input[name="ev-for"]:checked')?.value || "me");
  const notes = $("ev-notes").value.trim();
  const spouse = ctx.spouse;

  // Check the fields first (no waiting here, so Google's permission window is not blocked).
  if (!title) return showError(type === "task" ? "נא לכתוב מה המשימה." : "נא לכתוב מה האירוע.");
  if (type !== "task" && !date) return showError("נא לבחור תאריך.");
  if (type === "event" && !allDay) {
    if (!start || !end) return showError("נא לבחור שעת התחלה ושעת סיום, או לסמן \"יום שלם\".");
    // "00:00" as the end time means midnight at the end of that day.
    const endsAtMidnight = end === "00:00" && start !== "00:00";
    if (toMinutes(end) <= toMinutes(start) && !endsAtMidnight) {
      return showError("שעת הסיום חייבת להיות אחרי שעת ההתחלה.");
    }
  }
  if (forWhom !== "me" && !spouse) return showError("בן/בת הזוג עוד לא התחברו לאפליקציה.");

  const tokenPromise = getAccessToken();   // must run right away, inside the click
  const button = $("ev-save");
  button.disabled = true;
  button.textContent = "שומר…";

  let job;
  if (type === "task") {
    job = createTask(tokenPromise, { title, notes, due: date || "" });
  } else {
    const event = { summary: title };
    const location = $("ev-location").value.trim();
    if (location && type === "event") event.location = location;
    if (notes) event.description = notes;
    if (allDay) {
      event.start = { date };
      event.end = { date: nextDay(date) };
    } else {
      const endDate = end === "00:00" && start !== "00:00" ? nextDay(date) : date;
      event.start = { dateTime: `${date}T${start}:00`, timeZone: TIME_ZONE };
      event.end = { dateTime: `${endDate}T${end}:00`, timeZone: TIME_ZONE };
    }
    if (type === "birthday") {
      event.recurrence = ["RRULE:FREQ=YEARLY"];   // every year
      event.transparency = "transparent";
    }
    if (forWhom !== "me") event.attendees = [{ email: spouse.email }];
    // An event only for the spouse still sits in the creator's calendar (family decision, option A),
    // so it's marked "free" there and doesn't block the creator's time.
    if (forWhom === "spouse") event.transparency = "transparent";
    job = createCalendarEvent(tokenPromise, event);
  }

  job
    .then((created) => {
      $("event-form").hidden = true;
      $("ev-heard").hidden = true;
      $("ev-success-title").textContent =
        type === "task" ? "המשימה נשמרה ב-Google Tasks" :
        type === "birthday" ? "יום ההולדת נשמר ביומן (חוזר כל שנה)" :
        "האירוע נשמר ביומן שלך";
      const invited = type !== "task" && forWhom !== "me";
      $("ev-success-invite").textContent = invited
        ? `הזמנה נשלחה ל-${firstName(spouse)} ב-Gmail, עם אפשרות לאשר או לדחות.`
        : "";
      $("ev-success-invite").hidden = !invited;
      $("ev-open-link").textContent = type === "task" ? "פתיחה ב-Google Tasks" : "פתיחה ב-Google Calendar";
      $("ev-open-link").href = type === "task"
        ? "https://tasks.google.com/"
        : (created.htmlLink || "https://calendar.google.com/");
      $("event-success").hidden = false;
    })
    .catch((err) => showError(explainGoogleError(err)))
    .finally(() => {
      button.disabled = false;
      button.textContent = "אישור ושמירה";
    });
}

setup();
