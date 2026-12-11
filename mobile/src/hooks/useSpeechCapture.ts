import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Platform } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import type { ExpoSpeechRecognitionNativeEventMap } from "expo-speech-recognition";
import type { TKey } from "@/i18n";

type SpeechModule = typeof import("expo-speech-recognition")["ExpoSpeechRecognitionModule"];

/** True inside the Expo Go app, which doesn't include the native speech-recognition module. */
export const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

// Loaded defensively: in Expo Go the native module is missing and importing it would crash the app.
let Speech: SpeechModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy on purpose (see above)
  Speech = (require("expo-speech-recognition") as typeof import("expo-speech-recognition")).ExpoSpeechRecognitionModule;
} catch {
  Speech = null;
}

/**
 * iPhone speech recognition only offers some locales (for Arabic usually just "ar-SA", not Egyptian or other
 * dialects). Loaded once; `deviceLocale` then swaps an unavailable dialect for one of the same language the
 * iPhone has, instead of failing with "language not supported". Android and browsers accept the dialects as they are.
 */
let iosLocales: string[] | null = null;
async function loadIosLocales() {
  if (Platform.OS !== "ios" || iosLocales || !Speech) return;
  try {
    iosLocales = (await Speech.getSupportedLocales({})).locales;
  } catch {
    iosLocales = [];
  }
}
function deviceLocale(locale: string): string {
  if (!iosLocales?.length || iosLocales.includes(locale)) return locale;
  const lang = locale.split(/[-_]/)[0];
  const sameLanguage = iosLocales.filter((l) => l.split(/[-_]/)[0] === lang);
  return sameLanguage.find((l) => l === "ar-SA") ?? sameLanguage[0] ?? locale;
}

export type CaptureStatus = "idle" | "starting" | "listening" | "error";

interface Options {
  locale: string;
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
}

/** Interim utterances longer than this are force-committed so captions keep flowing. */
const SOFT_COMMIT_CHARS = 280;
const IGNORABLE_ERRORS = new Set(["no-speech", "speech-timeout", "aborted"]);

const ERROR_KEYS: Record<string, TKey> = {
  "not-allowed": "speech.notAllowed",
  "service-not-allowed": "speech.serviceNotAllowed",
  "language-not-supported": "speech.languageNotSupported",
  "audio-capture": "speech.audioCapture",
  network: "speech.network",
};

/**
 * Continuous speech capture on iOS, Android and web (Web Speech API).
 * Recognizers stop on their own (silence, time limits); while `active` we
 * transparently restart them so the broadcast never stalls.
 */
export function useSpeechCapture({ locale, onPartial, onFinal }: Options) {
  const [status, setStatus] = useState<CaptureStatus>("idle");
  /** Translation key describing the latest error (render with t()). */
  const [error, setError] = useState<TKey | null>(null);
  const [volume, setVolume] = useState(0);
  const wantRunning = useRef(false);
  const retryDelay = useRef(150);
  const restartTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const supported = !!Speech && (Platform.OS !== "web" || Speech.isRecognitionAvailable());
  // Kept in a ref so start(locale) takes effect immediately (before the prop catches up).
  const localeRef = useRef(locale);
  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);
  const listening = useRef(false);
  /** The microphone has worked during this broadcast, so later permission/microphone errors are interruptions. */
  const everListened = useRef(false);

  const startRecognizer = useCallback(() => {
    Speech?.start({
      lang: deviceLocale(localeRef.current),
      interimResults: true,
      continuous: true,
      addsPunctuation: true,
      maxAlternatives: 1,
      iosTaskHint: "dictation",
      volumeChangeEventOptions: { enabled: true, intervalMillis: 120 },
      androidIntentOptions: { EXTRA_LANGUAGE_MODEL: "free_form" },
    });
  }, []);

  /** Restart the recognizer after it stopped on its own, backing off if it fails to start. */
  const scheduleRestart = useCallback(() => {
    const attempt = () => {
      if (!wantRunning.current) return;
      try {
        startRecognizer();
      } catch {
        retryDelay.current = Math.min(retryDelay.current * 2, 4_000);
        restartTimer.current = setTimeout(attempt, retryDelay.current);
      }
    };
    if (restartTimer.current) clearTimeout(restartTimer.current);
    restartTimer.current = setTimeout(attempt, retryDelay.current);
  }, [startRecognizer]);

  // Native events are dispatched through an Effect Event so they always see the latest props.
  const onSpeechEvent = useEffectEvent(<K extends keyof ExpoSpeechRecognitionNativeEventMap>(
    name: K,
    event: ExpoSpeechRecognitionNativeEventMap[K],
  ) => {
    switch (name) {
      case "start":
        listening.current = true;
        everListened.current = true;
        setStatus("listening");
        setError(null);
        retryDelay.current = 150;
        break;
      case "result": {
        const e = event as ExpoSpeechRecognitionNativeEventMap["result"];
        const text = e.results[0]?.transcript ?? "";
        if (e.isFinal) {
          onFinal(text);
        } else {
          onPartial(text);
          if (text.length > SOFT_COMMIT_CHARS) Speech?.stop(); // yields a final, then restarts
        }
        break;
      }
      case "error": {
        const e = event as ExpoSpeechRecognitionNativeEventMap["error"];
        if (IGNORABLE_ERRORS.has(e.error)) return;
        // A phone call or another app taking the microphone shows up as "not-allowed" / "audio-capture" in browsers.
        // Once the microphone has worked, treat those as interruptions: keep trying until it's free again.
        const interrupted =
          everListened.current && (e.error === "not-allowed" || e.error === "service-not-allowed" || e.error === "audio-capture");
        const fatal =
          !interrupted && (e.error === "not-allowed" || e.error === "service-not-allowed" || e.error === "language-not-supported");
        setError(interrupted ? "speech.interrupted" : (ERROR_KEYS[e.error] ?? "speech.generic"));
        if (fatal) {
          wantRunning.current = false;
          setStatus("error");
        } else {
          retryDelay.current = Math.min(retryDelay.current * 2, 4_000);
        }
        break;
      }
      case "end":
        listening.current = false;
        setVolume(0);
        if (wantRunning.current) scheduleRestart();
        else setStatus((s) => (s === "error" ? s : "idle"));
        break;
      case "volumechange": {
        // value ranges roughly -2..10
        const v = (event as ExpoSpeechRecognitionNativeEventMap["volumechange"]).value;
        setVolume(Math.max(0, Math.min(1, (v + 2) / 12)));
        break;
      }
    }
  });

  // Browsers may pause speech recognition while the tab is in the background and refuse to restart it
  // there; as soon as the tab is visible again, pick up where we left off.
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !wantRunning.current || listening.current) return;
      retryDelay.current = 150;
      scheduleRestart();
    };
    // Coming back from a phone call or another app can fire any of these, depending on the browser.
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("pageshow", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("pageshow", onVisible);
    };
  }, [scheduleRestart]);

  useEffect(() => {
    if (!Speech) return;
    const events = ["start", "result", "error", "end", "volumechange"] as const;
    const subs = events.map((name) => Speech!.addListener(name, (e: any) => onSpeechEvent(name, e)));
    return () => subs.forEach((sub) => sub.remove());
  }, []);

  /** Start listening. Pass a locale to switch language for this run. */
  const start = useCallback(async (startLocale?: string) => {
    if (startLocale) localeRef.current = startLocale;
    setError(null);
    if (!supported || !Speech) {
      setStatus("error");
      setError(isExpoGo ? "speech.expoGo" : "speech.browser");
      return false;
    }
    setStatus("starting");
    const perm = await Speech.requestPermissionsAsync();
    if (!perm.granted) {
      setStatus("error");
      setError("speech.notAllowed");
      return false;
    }
    await loadIosLocales();
    wantRunning.current = true;
    everListened.current = false;
    retryDelay.current = 150;
    startRecognizer();
    return true;
  }, [supported, startRecognizer]);

  const stop = useCallback(() => {
    wantRunning.current = false;
    if (restartTimer.current) clearTimeout(restartTimer.current);
    Speech?.stop();
    setStatus("idle");
  }, []);

  useEffect(
    () => () => {
      wantRunning.current = false;
      if (restartTimer.current) clearTimeout(restartTimer.current);
      Speech?.abort();
    },
    [],
  );

  return { status, error, volume, supported, start, stop };
}
