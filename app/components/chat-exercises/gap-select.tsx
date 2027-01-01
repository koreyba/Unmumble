import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslate } from "../interface-language";
import { CheckIcon, ChevronRightIcon, SelectInput } from "../ui";
import { GapList } from "./gap-list";
import type { Question, TemplateProps } from "./session";
import "../../styles/chat-exercise-select.css";

// The chat log clips its children. Keep the menu in the top layer, on the side
// of the blank with enough room, even near the edge of a narrow viewport.
function positionMenu(trigger: HTMLElement, menu: HTMLElement) {
  const box = trigger.getBoundingClientRect();
  const gap = 6;
  const edge = 12;
  const below = window.innerHeight - box.bottom - gap - edge;
  const above = box.top - gap - edge;
  menu.style.maxHeight = "";
  const up = menu.offsetHeight > below && above > below;
  menu.style.maxHeight = Math.min(menu.offsetHeight, up ? above : below) + "px";
  menu.style.top = (up ? box.top - gap - menu.offsetHeight : box.bottom + gap) + "px";
  menu.style.left = Math.max(edge, Math.min(box.left, window.innerWidth - menu.offsetWidth - edge)) + "px";
}

function cursorForKey(key: string, active: number | null, selected: number, last: number) {
  switch (key) {
    case "Home": return 0;
    case "End": return last;
    case "ArrowDown": return active === null ? Math.max(0, selected) : Math.min(active + 1, last);
    case "ArrowUp":
      if (active !== null) return Math.max(active - 1, 0);
      return selected < 0 ? last : selected;
    default: return null;
  }
}

function WordSelect({ row, options }: Readonly<{ row: Question; options: string[] }>) {
  const t = useTranslate();
  const { item, index, value, mark, locked, answer } = row;
  const label = `${index + 1}. ${item.prompt}`;
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const open = active !== null;
  const selected = options.indexOf(value);
  const search = useRef({ text: "", time: 0 });

  useLayoutEffect(() => {
    if (!open) return;
    const menu = list.current!;
    const button = trigger.current!;
    button.focus({preventScroll:true});
    menu.showPopover();
    positionMenu(button, menu);
    function closeOutside(event: Event) {
      const target = event.target as Node;
      if (!menu.contains(target) && !button.contains(target)) setActive(null);
    }
    // The log can finish scrolling just after a click on the last row.
    function follow(event: Event) {
      if (!(event.target as Node).contains(button)) return;
      positionMenu(button, menu);
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) setActive(null);
    });
    observer.observe(button);
    function close() { setActive(null); }
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("scroll", follow, true);
    window.addEventListener("resize", close);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  useLayoutEffect(() => {
    const menu = list.current;
    if (active === null || !menu) return;
    const option = menu.children[active] as HTMLElement;
    const bottom = option.offsetTop + option.offsetHeight;
    if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
    else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
  }, [active]);

  function choose(i: number) {
    setActive(null);
    trigger.current?.focus({ preventScroll: true });
    answer(options[i]);
  }

  function typeAhead(key: string, time: number) {
    const prefix = time - search.current.time < 650 ? search.current.text : "";
    const text = prefix + key.toLowerCase();
    search.current = {text, time};
    const match = options.findIndex(option => option.toLowerCase().startsWith(text));
    if (match >= 0) setActive(match);
  }

  // Navigating the list must not spend an attempt.
  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const next = cursorForKey(event.key, active, selected, options.length - 1);
    if (next !== null) {
      event.preventDefault();
      setActive(next);
      return;
    }
    switch (event.key) {
      case "Tab": setActive(null); return;
      case "Escape":
        if (!open) return;
        event.stopPropagation();
        trigger.current?.focus({ preventScroll: true });
        setActive(null);
        break;
      case "Enter":
      case " ":
        if (!open) return; // Native button activation opens the menu.
        choose(active);
        break;
      default:
        if (event.key.length !== 1 || event.altKey) return;
        typeAhead(event.key, event.timeStamp);
    }
    event.preventDefault();
  }

  const placeholder = t("exercise.choose");
  if (typeof HTMLElement === "undefined" || !HTMLElement.prototype.showPopover) {
    return <SelectInput disabled={locked} aria-label={label} value={value}
      data-mark={mark} aria-invalid={mark === "no"} onChange={event => answer(event.target.value)}>
      <option value="" disabled>{placeholder}</option>
      {options.map(option => <option key={option}>{option}</option>)}
    </SelectInput>;
  }
  return (
    <>
      <button ref={trigger} className="ui-input exercise-select" type="button" role="combobox" tabIndex={0}
        disabled={locked} aria-label={label} aria-invalid={mark === "no"} data-mark={mark}
        aria-expanded={open} aria-controls={open ? id : undefined}
        aria-activedescendant={open ? id + "-" + active : undefined}
        onClick={() => setActive(open ? null : Math.max(0, selected))} onKeyDown={navigate}>
        <span dir="auto">{value || placeholder}</span><ChevronRightIcon size={16} />
      </button>
      {open && <span ref={list} popover="manual" id={id} role="listbox" tabIndex={-1} aria-label={label}
        onKeyDown={navigate}
        className="exercise-select-list" onMouseDown={event => event.preventDefault()}>
        {options.map((option, i) => (
          <button key={option} type="button" role="option" tabIndex={-1}
            aria-selected={selected === i} id={id + "-" + i} onFocus={() => setActive(i)}
            data-active={active === i || undefined} onPointerMove={event => {
              if (event.pointerType === "mouse" && (event.movementX || event.movementY)) setActive(i);
            }} onClick={() => choose(i)}>
            <span dir="auto">{option}</span>
            {selected === i && <CheckIcon size={16} />}
          </button>
        ))}
      </span>}
    </>
  );
}

export function GapSelect({ rows }: TemplateProps) {
  return <GapList rows={rows} renderField={row =>
    "options" in row.item && <WordSelect row={row} options={row.item.options} />
  } />;
}
