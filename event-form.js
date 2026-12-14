// The "new event" form: fills defaults, checks the fields, and saves to Google Calendar.
import { getAccessToken, createCalendarEvent, explainGoogleError } from "./google-api.js";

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

let ctx = null;            // { me, spouse, onClose }
let lastStart = "";

/** Open the form. me / spouse = { name, email } (spouse may be null). */
export function openEventForm(context) {
  ctx = context;
  const form = $("event-form");
  form.reset();
  $("event-error").hidden = true;
  $("event-success").hidden = true;
  form.hidden = false;

  // Default: today, the next full hour, for one hour.
  const now = new Date();
  const start = fromMinutes((now.getHours() + 1) * 60);
  $("ev-date").value = todayISO();
  $("ev-start").value = start;
  $("ev-end").value = fromMinutes(toMinutes(start) + 60);
  lastStart = start;
  updateAllDay();

  // "For whom" options
  const spouse = ctx.spouse;
  $("ev-for-spouse-label").textContent = spouse ? `ל-${firstName(spouse)}` : "לבן/בת הזוג";
  for (const id of ["ev-for-spouse", "ev-for-both"]) $(id).disabled = !spouse;
  $("ev-no-spouse").hidden = !!spouse;
  $("ev-for-me").checked = true;

  $("ev-title").focus();
}

function updateAllDay() {
  const allDay = $("ev-allday").checked;
  $("ev-times").hidden = allDay;
}

function setup() {
  $("ev-allday").addEventListener("change", updateAllDay);

  // Moving the start time moves the end time too (keeps the same length).
  $("ev-start").addEventListener("change", () => {
    const s = $("ev-start").value;
    const e = $("ev-end").value;
    if (lastStart && s && e) {
      const length = toMinutes(e) - toMinutes(lastStart);
      if (length > 0) $("ev-end").value = fromMinutes(toMinutes(s) + length);
    }
    lastStart = s;
  });

  $("ev-cancel").addEventListener("click", () => ctx?.onClose());
  $("ev-done").addEventListener("click", () => ctx?.onClose());
  $("ev-another").addEventListener("click", () => openEventForm(ctx));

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
  const title = $("ev-title").value.trim();
  const date = $("ev-date").value;
  const allDay = $("ev-allday").checked;
  const start = $("ev-start").value;
  const end = $("ev-end").value;
  const forWhom = document.querySelector('input[name="ev-for"]:checked')?.value || "me";

  // Check the fields first (no waiting here, so Google's permission window is not blocked).
  if (!title) return showError("נא לכתוב מה האירוע.");
  if (!date) return showError("נא לבחור תאריך.");
  if (!allDay) {
    if (!start || !end) return showError("נא לבחור שעת התחלה ושעת סיום.");
    // "00:00" as the end time means midnight at the end of that day.
    const endsAtMidnight = end === "00:00" && start !== "00:00";
    if (toMinutes(end) <= toMinutes(start) && !endsAtMidnight) {
      return showError("שעת הסיום חייבת להיות אחרי שעת ההתחלה.");
    }
  }
  const spouse = ctx.spouse;
  if (forWhom !== "me" && !spouse) return showError("בן/בת הזוג עוד לא התחברו לאפליקציה.");

  const event = { summary: title };
  const location = $("ev-location").value.trim();
  const notes = $("ev-notes").value.trim();
  if (location) event.location = location;
  if (notes) event.description = notes;
  if (allDay) {
    event.start = { date };
    event.end = { date: nextDay(date) };
  } else {
    event.start = { dateTime: `${date}T${start}:00`, timeZone: TIME_ZONE };
    const endDate = end === "00:00" && start !== "00:00" ? nextDay(date) : date;
    event.end = { dateTime: `${endDate}T${end}:00`, timeZone: TIME_ZONE };
  }
  if (forWhom !== "me") event.attendees = [{ email: spouse.email }];
  // An event only for the spouse still sits in the creator's calendar (user decision, option A),
  // so mark it as "free" there so it doesn't block the creator's time.
  if (forWhom === "spouse") event.transparency = "transparent";

  const tokenPromise = getAccessToken();   // must run right away, inside the click
  const button = $("ev-save");
  button.disabled = true;
  button.textContent = "שומר…";

  createCalendarEvent(tokenPromise, event)
    .then((created) => {
      $("event-form").hidden = true;
      $("ev-success-invite").textContent = forWhom !== "me"
        ? `הזמנה נשלחה ל-${firstName(spouse)} ב-Gmail, עם אפשרות לאשר או לדחות.`
        : "";
      $("ev-success-invite").hidden = forWhom === "me";
      $("ev-open-link").href = created.htmlLink || "https://calendar.google.com/";
      $("event-success").hidden = false;
    })
    .catch((err) => showError(explainGoogleError(err)))
    .finally(() => {
      button.disabled = false;
      button.textContent = "שמירה ביומן";
    });
}

setup();
