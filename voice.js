// Speech: turns the phone's microphone into text (Hebrew), and can read a short question aloud.
// Uses the speech recognition built into Chrome on Android. It's free, with no extra service.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = !!Recognition;

let current = null;

/**
 * Listen once. Calls onText(textSoFar) while the person speaks,
 * then onDone(finalText) when they stop, or onError(code).
 *
 * Phones can wait a long time before deciding the person finished talking,
 * so we decide ourselves:
 *  - silenceMs: after the last word, this much quiet ends the listening.
 *  - isComplete(text): if it says the answer is already clear, end sooner.
 *  - minMs: keep listening at least this long after the first word. If the phone closes the
 *    microphone earlier, it is opened again and the new words are added to the old ones.
 *  - nothing heard at all for 8 seconds → "no-speech".
 */
export function listen({ onText, onDone, onError, silenceMs = 1300, minMs = 0, isComplete = null }) {
  cancelListening();
  if (!Recognition) {
    onError?.("not-supported");
    return;
  }
  let rec = null;
  let before = "";          // words from earlier openings of the microphone
  let latest = "";          // everything heard so far
  let firstWordAt = 0;
  let reopened = 0;
  let ending = false;
  let finished = false;
  let quietTimer = null;
  const timers = [];
  const me = {};

  const detach = () => {
    if (rec) rec.onresult = rec.onerror = rec.onend = null;
  };
  const close = () => {
    finished = true;
    clearTimeout(quietTimer);
    timers.forEach(clearTimeout);
    detach();
    if (current === me) current = null;
  };
  const finish = (error) => {
    if (finished) return;
    close();
    if (error) onError?.(error);
    else onDone?.(latest);
  };

  // We decided they're done: ask the phone to stop, but don't wait for it more than a moment.
  const endNow = () => {
    if (finished || ending) return;
    ending = true;
    try { rec.stop(); } catch { /* ignore */ }
    timers.push(setTimeout(() => {
      const r = rec;
      finish(latest ? null : "no-speech");
      try { r.abort(); } catch { /* ignore */ }
    }, 600));
  };

  // The phone closed the microphone by itself.
  const phoneEnded = (code) => {
    const early = firstWordAt && Date.now() - firstWordAt < minMs;
    if (!ending && early && reopened < 5) {
      reopened++;
      before = latest;
      detach();
      open();
      return;
    }
    finish(latest ? null : code);
  };

  const open = () => {
    rec = new Recognition();
    rec.lang = "he-IL";
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      let words = "";
      for (let i = 0; i < event.results.length; i++) words += event.results[i][0].transcript + " ";
      const text = `${before} ${words}`.replace(/\s+/g, " ").trim();
      if (!text) return;
      latest = text;
      if (!firstWordAt) firstWordAt = Date.now();
      onText?.(latest);
      clearTimeout(quietTimer);
      const quiet = isComplete?.(latest) ? 500 : silenceMs;
      quietTimer = setTimeout(endNow, Math.max(quiet, firstWordAt + minMs - Date.now()));
    };
    rec.onerror = (event) => {
      const code = event.error || "error";
      if (code === "no-speech" || code === "aborted" || latest) phoneEnded(code);
      else finish(code);
    };
    rec.onend = () => phoneEnded("no-speech");
    try {
      rec.start();
    } catch {
      finish(latest ? null : "start-failed");
    }
  };

  timers.push(setTimeout(() => { if (!latest) endNow(); }, 8000));   // nobody spoke
  timers.push(setTimeout(endNow, 30000));                            // never longer than this

  me.stop = endNow;
  me.cancel = () => {       // drop everything quietly (no callbacks)
    close();
    try { rec.abort(); } catch { /* ignore */ }
  };
  current = me;
  open();
}

/** The person tapped "stop": use what was heard so far. */
export function stopListening() {
  if (current) current.stop();
}

/** Drop the listening without calling anything back. */
export function cancelListening() {
  if (current) {
    const c = current;
    current = null;
    c.cancel();
  }
}

/** Read a short Hebrew sentence aloud. Resolves when done (or right away if the phone can't). */
export function speak(text) {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve();
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "he-IL";
      u.rate = 1.05;
      const hebrew = window.speechSynthesis.getVoices().find((v) => v.lang && v.lang.startsWith("he"));
      if (hebrew) u.voice = hebrew;
      let finished = false;
      const finish = () => { if (!finished) { finished = true; resolve(); } };
      u.onend = finish;
      u.onerror = finish;
      setTimeout(finish, Math.max(4000, text.length * 110));   // never wait forever
      window.speechSynthesis.speak(u);
    } catch {
      resolve();
    }
  });
}

export function explainVoiceError(code) {
  if (code === "not-allowed" || code === "service-not-allowed") return "אין הרשאה למיקרופון. אשרו גישה למיקרופון בדפדפן ונסו שוב.";
  if (code === "no-speech") return "לא שמעתי כלום. לחצו על המיקרופון ונסו שוב.";
  if (code === "audio-capture") return "לא נמצא מיקרופון פעיל.";
  if (code === "network") return "זיהוי הדיבור צריך חיבור לאינטרנט. בדקו את החיבור ונסו שוב.";
  if (code === "not-supported") return "הדפדפן הזה לא תומך בזיהוי דיבור. פתחו את האפליקציה ב-Chrome, או כתבו את הבקשה בתיבה.";
  if (code === "aborted") return "";
  return "זיהוי הדיבור נכשל (" + code + "). נסו שוב.";
}
