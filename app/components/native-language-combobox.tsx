"use client";

import { useInterfaceLanguage, useTranslate } from "@/app/components/interface-language";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { GlobeIcon } from "@/app/components/ui";

export type NativeLanguageOption = { code: string; name: string; speechOnly?: boolean };

type Props = Readonly<{
  languages: NativeLanguageOption[];
  value: string;
  onSelect: (code: string) => void;
  disabled?: boolean;
  describedBy?: string;
}>;

export function NativeLanguageCombobox({ languages, value, onSelect, disabled = false, describedBy }: Props) {
  const t = useTranslate();
  const listId = useId();
  const inputId = `${listId}-input`;
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const activeOption = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const locale = useInterfaceLanguage()?.lang ?? "en";
  const options = useMemo(() => {
    // Keep the provider name searchable, even when the displayed name is translated.
    const names = locale !== "en" && typeof Intl.DisplayNames === "function"
      ? new Intl.DisplayNames([locale], { type: "language", fallback: "none" }) : null;
    const collator = new Intl.Collator(locale, { numeric: true });
    return languages.map(language => {
      let label = language.name;
      try {
        const name = names?.of(language.code);
        if (name) label = name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
      } catch { /* A provider code may not be a valid language tag. */ }
      return { ...language, label };
    }).sort((a, b) => collator.compare(a.label, b.label));
  }, [languages, locale]);
  const selected = options.find(language => language.code === value);
  const normalize = (text: string) => text.toLocaleLowerCase(locale).normalize("NFD").replace(/\p{M}/gu, "");
  const search = normalize(query.trim());
  const originalSearch = query.trim().toLowerCase();
  const results = search ? options.filter(language => normalize(language.label).includes(search)
    || language.name.toLowerCase().includes(originalSearch)
    || language.code.toLowerCase().includes(originalSearch)) : options;

  // A phone's keyboard can resize the viewport after the list has already opened.
  useEffect(() => {
    if (!open) return;
    list.current?.scrollIntoView?.({ block: "nearest" });
    const viewport = window.visualViewport;
    if (!viewport) return;
    let height = viewport.height;
    const onResize = () => {
      if (viewport.height < height) {
        list.current?.scrollIntoView?.({ block: "center" });
        activeOption.current?.scrollIntoView?.({ block: "nearest" });
      }
      height = viewport.height;
    };
    viewport.addEventListener("resize", onResize);
    return () => viewport.removeEventListener("resize", onResize);
  }, [open]);

  useEffect(() => {
    if (open) activeOption.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeIndex, query]);

  useEffect(() => {
    function closeOnOutsideClick(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, []);

  function choose(language: NativeLanguageOption) {
    onSelect(language.code);
    setOpen(false);
    setQuery("");
  }

  function openOptions() {
    setOpen(true);
    setQuery("");
    setActiveIndex(0);
  }

  return (
    <div
      className="native-language-combobox"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
          setQuery("");
        }
      }}
      ref={root}
    >
      <label htmlFor={inputId}>{t("settings.nativeLabel")}</label>
      <div className="native-language-control">
        <span className="native-language-control-icon" aria-hidden="true"><GlobeIcon size={18} /></span>
        <input
          id={inputId}
          role="combobox"
          aria-autocomplete="list"
          aria-describedby={describedBy}
          aria-controls={listId}
          aria-expanded={open}
          aria-activedescendant={open && results[activeIndex] ? `${listId}-${activeIndex}` : undefined}
          autoComplete="off"
          disabled={disabled}
          placeholder={disabled ? t("settings.connectToChoose") : t("settings.searchLanguages")}
          value={open ? query : (selected?.label || value)}
          onFocus={openOptions}
          onClick={() => { if (!open) openOptions(); }}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); setActiveIndex(0); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setOpen(true);
              setActiveIndex((index) => Math.max(0, Math.min(index + (open ? 1 : 0), results.length - 1)));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              setActiveIndex((index) => Math.max(index - 1, 0));
            } else if (event.key === "Enter" && open && results[activeIndex]) {
              event.preventDefault();
              choose(results[activeIndex]);
            } else if (event.key === "Escape") {
              setOpen(false);
              setQuery("");
            }
          }}
        />
        <span className="native-language-chevron" aria-hidden="true">
          <svg fill="none" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" viewBox="0 0 24 24" width="16"><path d="m6 9 6 6 6-6" /></svg>
        </span>
      </div>
      {open && (
        <div className="native-language-options" ref={list} id={listId} role="listbox" aria-label={t("settings.targetLanguages")}>
          {results.length ? results.map((language, index) => (
            <button
              aria-selected={language.code === value}
              className={index === activeIndex ? "active" : ""}
              id={`${listId}-${index}`}
              key={language.code}
              onClick={() => choose(language)}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => setActiveIndex(index)}
              role="option"
              ref={index === activeIndex ? activeOption : undefined}
              tabIndex={-1}
              type="button"
            >
              <span>{language.label}{language.speechOnly && " · " + t("settings.speechOnly")}</span>
              <small>{language.code.toUpperCase()}</small>
            </button>
          )) : <p className="native-language-empty">{t("settings.noLanguages")}</p>}
        </div>
      )}
    </div>
  );
}
