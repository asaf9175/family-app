// The "add by voice" screen: listen → understand → ask by voice what's missing (type, for whom) → confirmation form.
import { listen, stopListening, cancelListening, speak, voiceSupported, explainVoiceError } from "./voice.js";
import { parseHebrew, parseTypeAnswer, parseWhoAnswer } from "./hebrew-parser.js";

const $ = (id) => document.getElementById(id);

let ctx = null;        // { spouseNames, onResult(parsed), onCancel() }
let parsed = null;
let heardText = "";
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
  $("voice-ask").hidden = true;
  question = null;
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
    silenceMs: 1600,   // a full sentence: allow a short pause between words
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
  heardText = text;
  nextStep();
}

/** Ask whatever is still missing, one question at a time, then open the confirmation form. */
function nextStep() {
  if (!parsed.type) {
    return ask({
      question: "מה סוג האירוע המבוקש?",
      hint: "אירוע, משימה, או יום הולדת",
      options: [
        { value: "event", label: "📅 אירוע" },
        { value: "task", label: "✔️ משימה" },
        { value: "birthday", label: "🎂 יום הולדת" }
      ],
      parse: parseTypeAnswer,
      onAnswer: (type) => {
        parsed.type = type;
        if (type === "birthday") parsed.allDay = true;
        nextStep();
      }
    });
  }
  // Tasks are saved only in the creator's own Google Tasks, so there is no "for whom".
  if (parsed.type !== "task" && !parsed.forWhom) {
    const spouseName = (ctx.spouseNames || [])[0];
    if (!spouseName) {
      parsed.forWhom = "me";          // the spouse hasn't signed in yet
    } else {
      return ask({
        question: "למי מיועד האירוע?",
        hint: `לי, ל${spouseName}, או לשנינו`,
        options: [
          { value: "me", label: "🙋 לי" },
          { value: "spouse", label: `💑 ל-${spouseName}` },
          { value: "both", label: "👫 לשנינו" }
        ],
        parse: (t) => parseWhoAnswer(t, ctx.spouseNames || []),
        onAnswer: (who) => {
          parsed.forWhom = who;
          nextStep();
        }
      });
    }
  }
  quiet();
  ctx.onResult(parsed);
}

// ---- One spoken question with a spoken (or tapped) answer ----

let question = null;   // the question on screen now
let askId = 0;

function quiet() {
  cancelListening();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

function ask(q) {
  quiet();
  question = { ...q, id: ++askId, tries: 0 };
  $("voice-main").hidden = true;
  $("voice-typed").hidden = true;
  $("voice-ask").hidden = false;
  $("voice-ask-question").textContent = q.question;
  $("voice-heard").textContent = `"${heardText}"`;
  $("voice-ask-status").textContent = "";
  const box = $("voice-ask-options");
  box.textContent = "";
  for (const o of q.options) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn big";
    b.textContent = o.label;
    b.addEventListener("click", () => answer(o.value));
    box.appendChild(b);
  }
  window.scrollTo(0, 0);
  sayAndListen(`${q.question} ${q.hint}?`);
}

function sayAndListen(text) {
  const id = question.id;
  $("voice-ask-status").textContent = "🔊 " + text;
  speak(text).then(() => {
    if (question && question.id === id && !$("voice-ask").hidden) listenForAnswer();
  });
}

function listenForAnswer() {
  if (!voiceSupported || !question) return;
  const q = question;
  $("voice-ask-status").textContent = `🎤 מקשיב… אמרו: ${q.hint}`;
  $("voice-ask-mic").classList.add("listening");
  const notUnderstood = () => {
    if (question !== q) return;
    q.tries++;
    if (q.tries < 2) sayAndListen(`לא הבנתי. ${q.question} ${q.hint}?`);
    else $("voice-ask-status").textContent = "לא הבנתי. בחרו באחד הכפתורים, או לחצו \"לענות בקול\" ונסו שוב.";
  };
  listen({
    silenceMs: 1000,
    isComplete: (t) => !!q.parse(t),
    onText: (t) => { $("voice-ask-status").textContent = `שמעתי: ${t}`; },
    onDone: (t) => {
      $("voice-ask-mic").classList.remove("listening");
      if (question !== q) return;
      const value = t ? q.parse(t) : null;
      if (value) answer(value);
      else notUnderstood();
    },
    onError: (code) => {
      $("voice-ask-mic").classList.remove("listening");
      if (question !== q) return;
      if (code === "no-speech") return notUnderstood();
      const msg = explainVoiceError(code);
      $("voice-ask-status").textContent = (msg ? msg + " " : "") + "אפשר לבחור באחד הכפתורים.";
    }
  });
}

function answer(value) {
  if (!question || !parsed) return;
  const q = question;
  question = null;
  quiet();
  $("voice-ask").hidden = true;
  q.onAnswer(value);
}

function setup() {
  $("voice-mic").addEventListener("click", () => {
    if (listening) stopListening();
    else startListening();
  });

  $("voice-ask-mic").addEventListener("click", () => {
    if (!question) return;
    quiet();
    question.tries = 0;
    listenForAnswer();
  });
  $("voice-ask").addEventListener("submit", (e) => e.preventDefault());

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
    question = null;
    quiet();
    setListening(false);
    ctx?.onCancel();
  });
}

setup();
