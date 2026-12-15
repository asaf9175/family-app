// Access to Google Calendar (and later Google Tasks) on behalf of the signed-in user.
// Uses Google Identity Services: the browser receives a short-lived access token (about 1 hour).
// Only the scopes in firebase-config.js are requested. There is no Gmail access.
import { googleClientId, googleScopes } from "./firebase-config.js";

const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const STORE_KEY = "familyApp.googleToken";

let tokenClient = null;
let pending = null;
let accountEmail = "";

/** Tell the module which Google account is signed in, so Google suggests the same account. */
export function setAccount(email) {
  if (email !== accountEmail) {
    accountEmail = email || "";
    tokenClient = null;
    forgetToken();
  }
}

export function forgetToken() {
  sessionStorage.removeItem(STORE_KEY);
}

function savedToken() {
  try {
    const t = JSON.parse(sessionStorage.getItem(STORE_KEY));
    if (t && t.account === accountEmail && t.expiresAt > Date.now() + 60_000) return t.token;
  } catch { /* ignore */ }
  return null;
}

/** True if a Google token is already here, so saving needs no permission window (and no tap). */
export function hasSavedToken() {
  return !!savedToken();
}

function getClient() {
  if (!window.google?.accounts?.oauth2) throw new Error("gis-not-loaded");
  if (!tokenClient) {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: googleClientId,
      scope: googleScopes.join(" "),
      login_hint: accountEmail,
      callback: (resp) => {
        const p = pending;
        pending = null;
        if (!p) return;
        if (resp.error) {
          p.reject(new Error(resp.error));
        } else if (!google.accounts.oauth2.hasGrantedAllScopes(resp, CALENDAR_SCOPE)) {
          p.reject(new Error("calendar-not-granted"));
        } else {
          sessionStorage.setItem(STORE_KEY, JSON.stringify({
            token: resp.access_token,
            account: accountEmail,
            scope: resp.scope || "",
            expiresAt: Date.now() + Number(resp.expires_in || 3600) * 1000
          }));
          p.resolve(resp.access_token);
        }
      },
      error_callback: (err) => {
        const p = pending;
        pending = null;
        if (p) p.reject(new Error(err?.type || "token-error"));
      }
    });
  }
  return tokenClient;
}

/**
 * Get an access token. Call it directly from a button click (before any "await"),
 * because the first time Google opens a small permission window.
 */
export function getAccessToken() {
  const t = savedToken();
  if (t) return Promise.resolve(t);
  return new Promise((resolve, reject) => {
    let client;
    try {
      client = getClient();
    } catch (e) {
      reject(e);
      return;
    }
    if (pending) pending.reject(new Error("superseded"));
    pending = { resolve, reject };
    client.requestAccessToken({ prompt: "" });
  });
}

async function postJson(tokenPromise, url, body, errorPrefix) {
  const token = await tokenPromise;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (res.status === 401) {
    forgetToken();
    throw new Error("token-expired");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const reason = data?.error?.errors?.[0]?.reason || data?.error?.status || String(res.status);
    throw new Error(errorPrefix + reason);
  }
  return res.json();
}

/**
 * Create an event in the signed-in user's own (primary) calendar.
 * sendUpdates=all makes Google Calendar itself email the invitation to any attendees.
 */
export function createCalendarEvent(tokenPromise, event) {
  return postJson(
    tokenPromise,
    "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all",
    event,
    "calendar-"
  );
}

/** Create a task in the signed-in user's default Google Tasks list. due = "YYYY-MM-DD" or empty. */
export async function createTask(tokenPromise, { title, notes, due }) {
  await tokenPromise;
  const saved = JSON.parse(sessionStorage.getItem(STORE_KEY) || "{}");
  if (saved.scope && !saved.scope.includes("auth/tasks")) {
    forgetToken();
    throw new Error("tasks-not-granted");
  }
  const body = { title };
  if (notes) body.notes = notes;
  if (due) body.due = `${due}T00:00:00.000Z`;   // Google Tasks keeps only the date
  return postJson(tokenPromise, "https://tasks.googleapis.com/tasks/v1/lists/@default/tasks", body, "tasks-");
}

/** Turn an error from this module into a short Hebrew message. */
export function explainGoogleError(err) {
  const code = err?.message || "";
  if (code === "popup_closed" || code === "access_denied") return "חלון ההרשאה נסגר לפני האישור. נסו לשמור שוב ואשרו את הגישה ליומן.";
  if (code === "popup_failed_to_open") return "הדפדפן חסם את חלון ההרשאה של Google. אפשרו חלונות קופצים לאתר ונסו שוב.";
  if (code === "calendar-not-granted") return "לא סומנה הרשאה ליומן. נסו שוב, וסמנו את האפשרות של Google Calendar בחלון ההרשאה.";
  if (code === "token-expired") return "פג תוקף החיבור ליומן. לחצו שוב על שמירה.";
  if (code === "gis-not-loaded") return "רכיב ההתחברות של Google עוד לא נטען. בדקו את החיבור לאינטרנט ונסו שוב.";
  if (code === "calendar-accessNotConfigured") return "ממשק Google Calendar לא מופעל בפרויקט ב-Google Cloud.";
  if (code === "tasks-not-granted") return "לא סומנה הרשאה ל-Google Tasks. נסו לשמור שוב, וסמנו את האפשרות של המשימות בחלון ההרשאה.";
  if (code === "tasks-accessNotConfigured") return "ממשק Google Tasks לא מופעל בפרויקט ב-Google Cloud.";
  return "השמירה נכשלה (" + code + "). נסו שוב.";
}
