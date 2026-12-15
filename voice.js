// Speech: turns the phone's microphone into text (Hebrew), and can read a short question aloud.
// Uses the speech recognition built into Chrome on Android. It's free, with no extra service.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = !!Recognition;

let current = null;

/**
 * Listen once. Calls onText(textSoFar) while the person speaks,
 * then onDone(finalText) when they stop, or onError(code).
 */
export function listen({ onText, onDone, onError }) {
  stopListening();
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
  let failed = false;
  rec.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const r = event.results[i];
      if (r.isFinal) finalText += r[0].transcript + " ";
      else interim += r[0].transcript;
    }
    onText?.((finalText + interim).trim());
  };
  rec.onerror = (event) => {
    failed = true;
    onError?.(event.error || "error");
  };
  rec.onend = () => {
    if (current === rec) current = null;
    if (!failed) onDone?.(finalText.trim());
  };
  current = rec;
  try {
    rec.start();
  } catch (e) {
    current = null;
    onError?.("start-failed");
  }
}

export function stopListening() {
  if (current) {
    try { current.stop(); } catch { /* ignore */ }
  }
}

export function cancelListening() {
  if (current) {
    const rec = current;
    current = null;
    rec.onend = null;
    rec.onresult = null;
    rec.onerror = null;
    try { rec.abort(); } catch { /* ignore */ }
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
