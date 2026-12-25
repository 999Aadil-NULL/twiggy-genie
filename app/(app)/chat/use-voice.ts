"use client";
// Browser speech APIs for the voice bonus (no dependencies): SpeechRecognition for the mic,
// speechSynthesis for reading replies. The rules (hold a spoken yes, what is read) live in
// lib/ui/voice.ts. Note: in Chrome, recognition audio is sent to Google's speech service.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { pickVoice, type VoiceLang } from "@/lib/ui/voice";

// Minimal shapes: the DOM lib in TypeScript doesn't declare SpeechRecognition.
type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> };
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecognitionClass = new () => Recognition;

function recognitionClass(): RecognitionClass | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noSubscribe = () => () => {};

// true only in a browser that has the API (false while server rendering): the mic is hidden otherwise.
export function useVoiceSupported(): boolean {
  return useSyncExternalStore(noSubscribe, () => recognitionClass() !== null, () => false);
}

type Handlers = { onInterim: (text: string) => void; onFinal: (text: string) => void; onError: (code: string) => void };

// One utterance per tap: stops by itself on silence (continuous = false) or on a second tap.
export function useSpeechInput(handlers: Handlers) {
  const [listening, setListening] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  const stop = useCallback(() => recognition.current?.stop(), []);

  const start = useCallback((lang: VoiceLang) => {
    const Class = recognitionClass();
    if (!Class) return latest.current.onError("unsupported");
    const r = new Class();
    r.lang = lang;
    r.interimResults = true;
    r.continuous = false;
    let finalText = "";
    r.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) finalText += result[0].transcript;
        else interim += result[0].transcript;
      }
      latest.current.onInterim((finalText + interim).trim());
    };
    r.onerror = (event) => {
      if (event.error !== "aborted") latest.current.onError(event.error);
    };
    r.onend = () => {
      setListening(false);
      recognition.current = null;
      if (finalText.trim()) latest.current.onFinal(finalText.trim());
    };
    recognition.current = r;
    setListening(true);
    r.start();
  }, []);

  useEffect(() => () => recognition.current?.abort(), []);
  return { listening, start, stop };
}

// ---- Speech out: a persisted on/off switch, and speak() ----

const SPEAKER_KEY = "genie.speakReplies";
const SPEAKER_EVENT = "genie-speaker";

function subscribeSpeaker(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(SPEAKER_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(SPEAKER_EVENT, onChange);
  };
}

export function useSpeechOutput() {
  const supported = useSyncExternalStore(noSubscribe, () => typeof window !== "undefined" && "speechSynthesis" in window, () => false);
  const enabled = useSyncExternalStore(subscribeSpeaker, () => window.localStorage.getItem(SPEAKER_KEY) === "1", () => false);
  const setEnabled = useCallback((on: boolean) => {
    if (on) window.localStorage.setItem(SPEAKER_KEY, "1");
    else {
      window.localStorage.removeItem(SPEAKER_KEY);
      window.speechSynthesis?.cancel();
    }
    window.dispatchEvent(new Event(SPEAKER_EVENT));
  }, []);
  const speak = useCallback((text: string) => {
    if (!text || !("speechSynthesis" in window)) return;
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = pickVoice(window.speechSynthesis.getVoices());
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang ?? "en-IN";
    window.speechSynthesis.cancel(); // never talk over an older reply
    window.speechSynthesis.speak(utterance);
  }, []);
  return { supported, enabled, setEnabled, speak };
}
