// The "add by voice" screen. The first recording is only the name, kept exactly as said.
// Then one spoken question at a time: type → date → time → length → one-time or repeating → for whom → confirmation form.
// (A sentence typed in the box may hold all the details; only what's missing is asked.)
import { listen, stopListening, cancelListening, speak, voiceSupported, explainVoiceError } from "./voice.js";
import { parseHebrew, parseTypeAnswer, parseWhoAnswer, parseDateAnswer, parseTimeAnswer, parseDurationAnswer, parseOnceAnswer, parseFrequencyAnswer } from "./hebrew-parser.js";
import { firstDate, DAY_LABELS } from "./repeat.js";

const $ = (id) => document.getElementById(id);

let ctx = null;        // { spouseNames, onResult(parsed), onCancel() }
let parsed = null;
let heardText = "";
let answersHeard = [];   // the spoken answers, shown on the confirmation form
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
  $("voice-status").textContent = "מקשיב… אמרו רק את השם";
  setListening(true);
  listen({
    minMs: 4000,       // the name: at least 4 seconds, longer while they are still talking
    silenceMs: 1600,
    onText: (t) => { $("voice-text").textContent = t; },
    onDone: (text) => {
      setListening(false);
      if (!text) {
        $("voice-status").textContent = "לחצו על המיקרופון ודברו";
        showVoiceError("no-speech");
        return;
      }
      handleName(text);
    },
    onError: (code) => {
      setListening(false);
      $("voice-status").textContent = "לחצו על המיקרופון ודברו";
      showVoiceError(code);
    }
  });
}

/** Spoken: the whole recording is the name. */
function handleName(text) {
  const title = text.replace(/[\s.,]+$/, "").trim();
  parsed = { type: null, forWhom: null, title, date: null, start: null, end: null, allDay: false };
  begin(title);
}

/** Typed: a free sentence that may include the date, the time and so on. */
function handleTyped(text) {
  parsed = parseHebrew(text, { spouseNames: ctx.spouseNames || [] });
  begin(text);
}

function begin(text) {
  heardText = text;
  answersHeard = [];
  nextStep();
}

const pad = (n) => String(n).padStart(2, "0");
function dayFromNow(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function addMinutes(time, minutes) {
  const [h, m] = time.split(":").map(Number);
  const t = (h * 60 + m + minutes) % 1440;
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
}

/** Ask whatever is still missing, one question at a time, then open the confirmation form. */
function nextStep() {
  if (!parsed.type) {
    return ask({
      question: "מה סוג האירוע המבוקש?",
      hint: "אירוע, משימה, או יום הולדת",
      sayHint: true,
      options: [
        { value: "event", label: "📅 אירוע" },
        { value: "task", label: "✔️ משימה" },
        { value: "birthday", label: "🎂 יום הולדת" }
      ],
      parse: parseTypeAnswer,
      onAnswer: (type) => {
        parsed.type = type;
        if (type === "birthday") { parsed.allDay = true; parsed.start = parsed.end = null; }
        nextStep();
      }
    });
  }
  const isTask = parsed.type === "task";
  if (!parsed.date) {
    return ask({
      question: "באיזה תאריך?",
      hint: "למשל: מחר, יום שלישי הבא, 15 בינואר",
      minMs: 3000,
      input: "date",
      options: [
        { value: dayFromNow(0), label: "היום" },
        { value: dayFromNow(1), label: "מחר" }
      ],
      parse: (t) => parseDateAnswer(t),
      onAnswer: (date) => {
        parsed.date = date;
        nextStep();
      }
    });
  }
  if (!parsed.start && !parsed.allDay) {
    return ask({
      question: "באיזו שעה?",
      hint: "למשל: ארבע וחצי, עשר בבוקר, או יום שלם",
      minMs: 2000,
      input: "time",
      options: [{ value: { allDay: true }, label: "יום שלם" }],
      parse: parseTimeAnswer,
      onAnswer: (time) => {
        if (time.allDay) parsed.allDay = true;
        else {
          parsed.start = time.start;
          parsed.end = time.end || null;
        }
        nextStep();
      }
    });
  }
  // Only a timed event has a length (not a task, a birthday or a whole day).
  if (parsed.type === "event" && !parsed.allDay && !parsed.end) {
    return ask({
      question: "כמה זמן נמשך האירוע?",
      hint: "למשל: שעה, שעה וחצי, שעתיים ו-45 דקות",
      minMs: 3000,
      options: [
        { value: { minutes: 30 }, label: "חצי שעה" },
        { value: { minutes: 60 }, label: "שעה" },
        { value: { minutes: 90 }, label: "שעה וחצי" },
        { value: { minutes: 120 }, label: "שעתיים" }
      ],
      parse: parseDurationAnswer,
      onAnswer: (length) => {
        if (length.allDay) {
          parsed.allDay = true;
          parsed.start = null;
        } else {
          parsed.end = addMinutes(parsed.start, length.minutes);
        }
        nextStep();
      }
    });
  }
  // One-time, or how often? (A birthday always repeats every year.)
  if (parsed.type !== "birthday" && parsed.repeat === undefined) {
    const setRepeat = (repeat) => {
      parsed.repeat = repeat;
      parsed.date = firstDate(repeat, parsed.date);   // "every Monday" starts on the first Monday
      nextStep();
    };
    if (!parsed.repeats) {
      return ask({
        question: isTask ? "האם המשימה חד פעמית?" : "האם האירוע חד פעמי?",
        hint: "כן או לא",
        options: [{ value: "once", label: "כן, חד פעמי" }, { value: "repeat", label: "🔁 לא, חוזר" }],
        parse: parseOnceAnswer,
        silenceMs: 2000,       // "לא, בימים ראשון, שלישי..."; a plain yes or no still ends quickly
        onAnswer: (a) => {
          if (a === "once") parsed.repeat = null;
          else if (a === "repeat") parsed.repeats = true;
          else return setRepeat(a);
          nextStep();
        }
      });
    }
    return ask({
      question: "מה התדירות?",
      hint: "למשל: כל שבוע ביום שני, בימים ראשון, שלישי ושבת, או פעם ברבעון",
      minMs: 4000,
      silenceMs: 2000,       // a list of days has pauses in it
      dayPicker: true,
      options: [
        { value: { freq: "DAILY", interval: 1 }, label: "כל יום" },
        { value: { freq: "WEEKLY", interval: 1 }, label: "כל שבוע" },
        { value: { freq: "WEEKLY", interval: 2 }, label: "כל שבועיים" },
        { value: { freq: "MONTHLY", interval: 1 }, label: "כל חודש" },
        { value: { freq: "MONTHLY", interval: 3 }, label: "פעם ברבעון" }
      ],
      parse: parseFrequencyAnswer,
      onAnswer: setRepeat
    });
  }
  if (!parsed.forWhom) {
    const spouseName = (ctx.spouseNames || [])[0];
    if (!spouseName) {
      parsed.forWhom = "me";          // the spouse hasn't signed in yet
    } else {
      return ask({
        question: isTask ? "למי מיועדת המשימה?" : "למי מיועד האירוע?",
        sayHint: true,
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
  parsed.heard = [heardText, ...answersHeard].join(" · ");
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
  if (q.input) addPicker(box, q);
  if (q.dayPicker) addDayPicker(box);
  window.scrollTo(0, 0);
  sayAndListen(q.sayHint ? `${q.question} ${q.hint}?` : q.question);
}

/** They started choosing by hand: stop talking and listening. */
function choseToTap() {
  if (!question) return;
  question.id = ++askId;
  quiet();
  $("voice-ask-mic").classList.remove("listening");
  $("voice-ask-status").textContent = "בחרו ולחצו \"אישור\".";
}

/** Tap one or more weekdays, for "every week on these days". */
function addDayPicker(box) {
  const title = document.createElement("p");
  title.className = "days-title";
  title.textContent = "או בימים קבועים, כל שבוע:";
  const row = document.createElement("div");
  row.className = "segmented days";
  ["א", "ב", "ג", "ד", "ה", "ו", "ש"].forEach((letter, day) => {
    const label = document.createElement("label");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.value = day;
    check.setAttribute("aria-label", DAY_LABELS[day]);
    const span = document.createElement("span");
    span.textContent = letter;
    label.append(check, span);
    row.appendChild(label);
  });
  row.addEventListener("change", choseToTap);
  const ok = document.createElement("button");
  ok.type = "button";
  ok.className = "btn";
  ok.textContent = "אישור הימים";
  ok.addEventListener("click", () => {
    const days = [...row.querySelectorAll(":checked")].map((c) => Number(c.value));
    if (days.length) answer({ freq: "WEEKLY", interval: 1, days });
    else $("voice-ask-status").textContent = "סמנו לפחות יום אחד.";
  });
  box.append(title, row, ok);
}

/** A date or time picker, for whoever prefers to tap. */
function addPicker(box, q) {
  const row = document.createElement("div");
  row.className = "picker";
  const input = document.createElement("input");
  input.type = q.input;
  input.setAttribute("aria-label", q.question);
  const ok = document.createElement("button");
  ok.type = "button";
  ok.className = "btn";
  ok.textContent = "אישור";
  input.addEventListener("focus", choseToTap);
  ok.addEventListener("click", () => {
    if (input.value) answer(q.input === "time" ? { start: input.value } : input.value);
  });
  row.append(input, ok);
  box.appendChild(row);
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
    // With a minimum time, never cut early: "שלוש" may continue to "שלוש וחצי".
    minMs: q.minMs || 0,
    silenceMs: q.silenceMs || (q.minMs ? 1300 : 1000),
    isComplete: q.minMs ? null : (t) => typeof q.parse(t) === "string",
    onText: (t) => { $("voice-ask-status").textContent = `שמעתי: ${t}`; },
    onDone: (t) => {
      $("voice-ask-mic").classList.remove("listening");
      if (question !== q) return;
      const value = t ? q.parse(t) : null;
      if (value) {
        answersHeard.push(t);
        answer(value);
      } else notUnderstood();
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
    question.id = ++askId;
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
    handleTyped(text);
  });

  $("voice-cancel").addEventListener("click", () => {
    question = null;
    quiet();
    setListening(false);
    ctx?.onCancel();
  });
}

setup();
