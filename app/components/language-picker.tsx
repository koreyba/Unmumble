"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CheckIcon, GlobeIcon } from "./ui/icons";

type LanguageOption = { code: string; label: string; lang?: string; alias?: string; note?: string };
type Props = Readonly<{
  options: LanguageOption[];
  value: string;
  onSelect: (code: string) => void;
  label: string;
  labelledBy?: string;
  describedBy?: string;
  disabled?: boolean;
  compact?: boolean;
  search?: { locale: string; placeholder: string; empty: string; listLabel: string };
}>;

function normalize(text: string, locale?: string) {
  return text.toLocaleLowerCase(locale).normalize("NFD").replace(/\p{M}/gu, "");
}

export function LanguagePicker({
  options, value, onSelect, label, labelledBy, describedBy, disabled, compact, search,
}: Props) {
  const listId = useId();
  const inputId = `${listId}-input`;
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const activeOption = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const selected = options.find(option => option.code === value);
  const results = useMemo(() => {
    const term = query.trim();
    if (!term) return options;
    const match = normalize(term, search?.locale);
    const alias = normalize(term);
    return options.filter(option => normalize(option.label, search?.locale).includes(match)
      || normalize(option.alias ?? "").includes(alias)
      || option.code.toLowerCase().includes(alias));
  }, [query, options, search?.locale]);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  // A phone's keyboard can resize the viewport after the list has opened.
  useEffect(() => {
    if (!open || compact) return;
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
  }, [open, compact]);

  useEffect(() => {
    if (open) activeOption.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeIndex, query]);

  function choose(option: LanguageOption) {
    setOpen(false);
    setQuery("");
    onSelect(option.code);
  }

  function show() {
    setOpen(true);
    setQuery("");
    setActiveIndex(search ? 0 : Math.max(0, options.findIndex(item => item.code === value)));
  }

  function onKeyDown(event: KeyboardEvent) {
    const { key } = event;
    if (key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setQuery("");
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (!open) return show();
      const direction = key === "ArrowDown" ? 1 : -1;
      setActiveIndex(index => Math.max(0, Math.min(index + direction, results.length - 1)));
    } else if (open && (key === "Enter" || (!search && key === " "))) {
      event.preventDefault();
      if (results[activeIndex]) choose(results[activeIndex]);
    } else if (!search && (key === "Home" || key === "End")) {
      event.preventDefault();
      setOpen(true);
      setActiveIndex(key === "Home" ? 0 : options.length - 1);
    } else if (!search && key.length === 1 && key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const index = options.findIndex(item => normalize(item.label).startsWith(normalize(key)));
      if (index >= 0) {
        setOpen(true);
        setActiveIndex(index);
      }
    }
  }

  const control = {
    id: inputId,
    role: "combobox",
    "aria-describedby": describedBy,
    "aria-expanded": open,
    "aria-controls": open ? listId : undefined,
    "aria-activedescendant": open && results[activeIndex] ? `${listId}-${activeIndex}` : undefined,
    disabled,
    onKeyDown,
  };

  return (
    <div className={compact ? "language-picker course-switch" : "language-picker"} ref={root}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
          setQuery("");
        }
      }}
    >
      {search && <label htmlFor={inputId}>{label}</label>}
      <div className="language-control">
        {!compact && <span className="language-control-icon"><GlobeIcon size={18} /></span>}
        {search ? (
          <input {...control} aria-autocomplete="list" autoComplete="off"
            placeholder={search.placeholder}
            value={open ? query : (selected?.label || value)}
            onFocus={show}
            onClick={() => { if (!open) show(); }}
            onChange={event => { setQuery(event.target.value); setOpen(true); setActiveIndex(0); }}
          />
        ) : (
          <button {...control} type="button" value={value}
            aria-label={labelledBy ? undefined : label}
            aria-labelledby={labelledBy}
            title={compact ? label + " · " + selected?.label : undefined}
            onClick={() => open ? setOpen(false) : show()}
          >
            <span lang={selected?.lang}>{compact ? value.toUpperCase() : selected?.label}</span>
          </button>
        )}
        <span className="language-chevron" aria-hidden="true">
          <svg fill="none" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" viewBox="0 0 24 24" width="16"><path d="m6 9 6 6 6-6" /></svg>
        </span>
      </div>
      {open && (
        <div className="language-options" ref={list} id={listId} role="listbox" aria-label={search?.listLabel ?? label}>
          {results.length ? results.map((option, index) => (
            <button type="button" role="option" tabIndex={-1}
              key={option.code} value={option.code} lang={option.lang} id={`${listId}-${index}`}
              aria-selected={option.code === value}
              className={index === activeIndex ? "active" : ""}
              onClick={() => choose(option)}
              onMouseDown={event => event.preventDefault()}
              onMouseMove={() => setActiveIndex(index)}
              ref={index === activeIndex ? activeOption : undefined}
            >
              <span>{option.label}{option.note && " · " + option.note}</span>
              {option.code === value && <CheckIcon size={16} />}
              {option.code !== "auto" && <small>{option.code.toUpperCase()}</small>}
            </button>
          )) : <p className="language-empty">{search?.empty}</p>}
        </div>
      )}
    </div>
  );
}
