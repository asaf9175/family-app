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
 *  - nothing heard at all for 8 seconds → "no-speech".
 */
export function listen({ onText, onDone, onError, silenceMs = 1300, isComplete = null }) {
  cancelListening();
  if (!Recognition) {
    onError?.("not-supported");
    return;
  }
  const rec = new Recognition();
  rec.lang = "he-IL";
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  let finalText = "";
  let latest = "";          // final + not-yet-final words
  let finished = false;
  let quietTimer = null;
  const timers = [];

  const finish = (error) => {
    if (finished) return;
    finished = true;
    clearTimeout(quietTimer);
    timers.forEach(clearTimeout);
    if (current?.rec === rec) current = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    if (error) onError?.(error);
    else onDone?.(latest.trim());
  };

  // We decided they're done: ask the phone to stop, but don't wait for it more than a moment.
  const endNow = () => {
    if (finished) return;
    try { rec.stop(); } catch { /* ignore */ }
    timers.push(setTimeout(() => {
      try { rec.abort(); } catch { /* ignore */ }
      finish(latest.trim() ? null : "no-speech");
    }, 600));
  };

  rec.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const r = event.results[i];
      if (r.isFinal) finalText += r[0].transcript + " ";
      else interim += r[0].transcript;
    }
    latest = (finalText + interim).trim();
    onText?.(latest);
    clearTimeout(quietTimer);
    const clear = isComplete && latest && isComplete(latest);
    quietTimer = setTimeout(endNow, clear ? 500 : silenceMs);
  };
  rec.onerror = (event) => {
    if (event.error === "no-speech" || event.error === "aborted") {
      finish(latest.trim() ? null : event.error);
    } else {
      finish(event.error || "error");
    }
  };
  rec.onend = () => finish(latest.trim() ? null : "no-speech");

  timers.push(setTimeout(() => { if (!latest) endNow(); }, 8000));   // nobody spoke
  timers.push(setTimeout(endNow, 30000));                            // never longer than this

  // Drop everything quietly (no callbacks).
  const cancel = () => {
    finished = true;
    clearTimeout(quietTimer);
    timers.forEach(clearTimeout);
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try { rec.abort(); } catch { /* ignore */ }
  };
  current = { rec, stop: endNow, cancel };
  try {
    rec.start();
  } catch (e) {
    finish("start-failed");
  }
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
