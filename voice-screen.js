// The "add by voice" screen: listen → understand → (ask the type if needed) → confirmation form.
import { listen, stopListening, cancelListening, speak, voiceSupported, explainVoiceError } from "./voice.js";
import { parseHebrew, parseTypeAnswer } from "./hebrew-parser.js";

const $ = (id) => document.getElementById(id);

let ctx = null;        // { spouseNames, onResult(parsed), onCancel() }
let parsed = null;
let listening = false;

function setListening(on) {
  listening = on;
  $("voice-mic").classList.toggle("listening", on);
  $("voice-mic").setAttribute("aria-label", on ? "עצירת ההקלטה" : "התחלת הקלטה");
}

function showVoiceError(code) {
  const text = explainVoiceError(code);
  $("voice-error").textContent = text;
  $("voice-error").hidden = !text;
}

/** Open the screen. Call it from a button click, so the microphone may start right away. */
export function openVoice(context) {
  ctx = context;
  parsed = null;
  cancelListening();
  $("voice-main").hidden = false;
  $("voice-typed").hidden = false;
  $("voice-type-form").hidden = true;
  $("voice-text").textContent = "";
  $("voice-input").value = "";
  $("voice-error").hidden = true;
  setListening(false);
  window.scrollTo(0, 0);

  if (!voiceSupported) {
    $("voice-mic").hidden = true;
    $("voice-status").textContent = "כתבו מה להוסיף:";
    showVoiceError("not-supported");
    return;
  }
  $("voice-mic").hidden = false;
  startListening();
}

function startListening() {
  $("voice-error").hidden = true;
  $("voice-text").textContent = "";
  $("voice-status").textContent = "מקשיב… דברו עכשיו";
  setListening(true);
  listen({
    onText: (t) => { $("voice-text").textContent = t; },
    onDone: (text) => {
      setListening(false);
      if (!text) {
        $("voice-status").textContent = "לחצו על המיקרופון ודברו";
        showVoiceError("no-speech");
        return;
      }
      handleText(text);
    },
    onError: (code) => {
      setListening(false);
      $("voice-status").textContent = "לחצו על המיקרופון ודברו";
      showVoiceError(code);
    }
  });
}

function handleText(text) {
  parsed = parseHebrew(text, { spouseNames: ctx.spouseNames || [] });
  if (parsed.type) {
    ctx.onResult(parsed);
  } else {
    askType(text);
  }
}

// ---- "What type is it?" ----

function askType(text) {
  $("voice-main").hidden = true;
  $("voice-typed").hidden = true;
  $("voice-type-form").hidden = false;
  $("voice-heard").textContent = `"${text}"`;
  $("voice-type-status").textContent = "";
  window.scrollTo(0, 0);
  speak("מה סוג הפריט? אירוע, משימה, או יום הולדת?").then(() => {
    if (!$("voice-type-form").hidden) listenForType();
  });
}

function listenForType() {
  if (!voiceSupported) return;
  $("voice-type-status").textContent = "מקשיב… אמרו: אירוע, משימה או יום הולדת";
  listen({
    onText: (t) => { $("voice-type-status").textContent = `שמעתי: ${t}`; },
    onDone: (t) => {
      const type = parseTypeAnswer(t);
      if (type) chooseType(type);
      else $("voice-type-status").textContent = "לא הבנתי. בחרו באחד הכפתורים, או לחצו \"לענות בקול\" ונסו שוב.";
    },
    onError: () => {
      $("voice-type-status").textContent = "אפשר לבחור באחד הכפתורים, או ללחוץ \"לענות בקול\".";
    }
  });
}

function chooseType(type) {
  cancelListening();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (!parsed) return;
  parsed.type = type;
  if (type === "birthday") parsed.allDay = true;
  ctx.onResult(parsed);
}

function setup() {
  $("voice-mic").addEventListener("click", () => {
    if (listening) stopListening();
    else startListening();
  });

  for (const b of document.querySelectorAll("#voice-type-form [data-type]")) {
    b.addEventListener("click", () => chooseType(b.dataset.type));
  }
  $("voice-type-mic").addEventListener("click", () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    listenForType();
  });
  $("voice-type-form").addEventListener("submit", (e) => e.preventDefault());

  // Typing (or keyboard dictation) instead of the mic button
  $("voice-typed").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("voice-input").value.trim();
    if (!text) return;
    cancelListening();
    setListening(false);
    $("voice-input").blur();
    handleText(text);
  });

  $("voice-cancel").addEventListener("click", () => {
    cancelListening();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setListening(false);
    ctx?.onCancel();
  });
}

setup();
