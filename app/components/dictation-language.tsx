"use client";

import { useEffect, useRef, useState } from "react";
import { nativeName as languageName } from "@/lib/dictation/catalog";
import type { LocalSpeech, SpeechMode } from "@/lib/dictation/local";
import { useTranslate } from "./interface-language";

const preference = "unmumble:dictation-mode:v1";

export function useSpeechMode() {
  const [mode, setMode] = useState<SpeechMode>(() => {
    try {
      const stored = localStorage.getItem(preference);
      if (stored === "native" || stored === "en") return stored;
    } catch { /* Storage is optional. */ }
    return "auto";
  });
  return {
    mode,
    choose(next: SpeechMode) {
      setMode(next);
      try { localStorage.setItem(preference, next); } catch { /* Keep in memory. */ }
    },
  };
}

export function DictationLanguage({ native, mode, choose, disabled }: LocalSpeech & {
  choose: (value: SpeechMode) => void;
  disabled: boolean;
}) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const nativeName = languageName(native);
  const names = { auto: t("chat.voiceAuto"), native: nativeName, en: "English" };
  const brief = mode === "auto" ? names.auto : (mode === "native" ? native : "en").toUpperCase();
  const title = t("chat.voiceLanguage");

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  return (
    <div className="dictation-language" ref={root}>
      <button
        type="button" className="dictation-language-trigger" ref={trigger} disabled={disabled}
        aria-expanded={open} aria-label={title + ", " + names[mode]}
        onClick={() => setOpen(value => !value)} title={title}
      >
        {brief}
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" stroke="currentColor" fill="none" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="dictation-language-panel" role="group" aria-label={title}>
          <strong>{title}</strong>
          {(["auto", "native", "en"] as const).map(value => (
            <button type="button" key={value} aria-pressed={mode === value} onClick={() => {
              choose(value);
              setOpen(false);
              trigger.current?.focus({ preventScroll: true });
            }}>
              <span>{names[value]}{value === "auto" && <small>{nativeName} + {names.en}</small>}</span>
              {value === mode && <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20">
                <path d="m4 10 4 4 8-8" stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>}
            </button>
          ))}
          <p>{t("chat.voiceLocal")}</p>
        </div>
      )}
    </div>
  );
}
