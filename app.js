// Family App: stage 2 skeleton (Google sign-in, family-only access check, install button).
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  getDocs,
  collection,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { setAccount, forgetToken } from "./google-api.js";
import { openEventForm, firstName } from "./event-form.js";
import { openVoice } from "./voice-screen.js";

// Shown at the bottom of the screens, so it's easy to see whether the phone has the newest version.
const APP_VERSION = "10";
for (const el of document.querySelectorAll(".app-version")) el.textContent = "גרסה " + APP_VERSION;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = "he";
const db = getFirestore(app);

const $ = (id) => document.getElementById(id);
const screens = ["screen-loading", "screen-login", "screen-denied", "screen-home", "screen-voice", "screen-event"];

function show(screenId) {
  for (const id of screens) $(id).hidden = id !== screenId;
}

// ---------- Sign in / sign out ----------

$("btn-login").addEventListener("click", async () => {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  $("login-error").hidden = true;
  $("btn-login").disabled = true;
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    if (err.code === "auth/popup-blocked") {
      // Some phones block pop-ups, so fall back to a full-page redirect.
      await signInWithRedirect(auth, provider);
      return;
    }
    if (err.code !== "auth/popup-closed-by-user" && err.code !== "auth/cancelled-popup-request") {
      showLoginError("ההתחברות נכשלה. נסו שוב. (" + err.code + ")");
    }
  } finally {
    $("btn-login").disabled = false;
  }
});

function showLoginError(text) {
  $("login-error").textContent = text;
  $("login-error").hidden = false;
}

const doSignOut = () => {
  forgetToken();
  return signOut(auth);
};
$("btn-logout").addEventListener("click", doSignOut);
$("btn-denied-logout").addEventListener("click", doSignOut);

// ---------- Who is signed in? ----------

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    show("screen-login");
    return;
  }
  show("screen-loading");

  // Family-only check: the Firestore security rules allow only the family's
  // Google accounts, so a "permission-denied" answer means "not a family member".
  // The email addresses are kept in the Firebase console, never in this public code.
  try {
    await getDoc(doc(db, "family", "access-check"));
  } catch (err) {
    if (err.code === "permission-denied") {
      $("denied-email").textContent = user.email || "";
      show("screen-denied");
      return;
    }
    $("home-warning").textContent = "לא הצלחנו להתחבר למסד הנתונים כרגע (" + err.code + "). בדקו את החיבור לאינטרנט.";
    $("home-warning").hidden = false;
  }

  me = { uid: user.uid, name: user.displayName || "", email: (user.email || "").toLowerCase() };
  setAccount(me.email);
  await saveMeAndLoadSpouse(user);

  $("user-name").textContent = user.displayName || user.email;
  $("hello-name").textContent = firstName(me);
  if (user.photoURL) {
    $("user-photo").src = user.photoURL;
    $("user-photo").hidden = false;
  }
  show("screen-home");
});

// ---------- Family members ----------
// Each member's name and email are saved in the protected database when they sign in.
// That way the app knows whom to invite, without email addresses in this public code.

let me = null;
let spouse = null;

async function saveMeAndLoadSpouse(user) {
  try {
    await setDoc(doc(db, "members", user.uid), {
      name: user.displayName || "",
      email: (user.email || "").toLowerCase(),
      lastSeen: serverTimestamp()
    }, { merge: true });
    await loadSpouse();
  } catch (err) {
    console.warn("members", err);
  }
}

async function loadSpouse() {
  const snap = await getDocs(collection(db, "members"));
  const other = snap.docs.find((d) => d.id !== me.uid);
  spouse = other ? { name: other.data().name, email: other.data().email } : null;
  $("spouse-hint").hidden = !!spouse;
}

// ---------- Add by voice / by form ----------

const goHome = () => show("screen-home");
const formContext = () => ({ me, spouse, onClose: goHome, onAnother: startVoice });

function startVoice() {
  show("screen-voice");
  openVoice({
    spouseNames: spouse ? [firstName(spouse)] : [],
    onResult: (parsed) => {
      openEventForm(formContext(), parsed, { voiceConfirm: true });
      show("screen-event");
    },
    onCancel: goHome
  });
  refreshSpouseIfMissing();
}

$("btn-voice").addEventListener("click", startVoice);

$("btn-new-event").addEventListener("click", () => {
  openEventForm(formContext());
  show("screen-event");
  if (refreshSpouseIfMissing()) {
    // If the spouse just signed in for the first time, update the "for whom" buttons.
    refreshSpouseIfMissing.pending.then(() => { if (spouse) openEventForm(formContext()); });
  }
});

/** If the spouse hasn't been seen yet, check again (they may have just signed in). */
function refreshSpouseIfMissing() {
  if (spouse) return false;
  refreshSpouseIfMissing.pending = loadSpouse().catch(() => {});
  return true;
}

// ---------- "Add to home screen" ----------

let installPrompt = null;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  $("install-card").hidden = false;
});
$("btn-install").addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $("install-card").hidden = true;
});
window.addEventListener("appinstalled", () => {
  $("install-card").hidden = true;
});

if ("serviceWorker" in navigator) {
  // When a new version of the app takes over, reload once so the screen shows it right away.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController && !reloaded) {
      reloaded = true;
      location.reload();
    }
  });
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
}
