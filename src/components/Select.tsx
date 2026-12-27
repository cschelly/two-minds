"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

export interface Option<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

/**
 * A styled dropdown (ARIA listbox). Native <select> menus are drawn by the OS and can't
 * use the site's font, so this renders its own menu. Keyboard: arrows, Home/End,
 * Enter/Space to pick, Escape to close, type-ahead by first letter.
 */
export function Select<T extends string>(props: {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const { value, options, onChange, disabled } = props;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();
  const selected = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function openMenu() {
    if (disabled) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  }
  function pick(i: number) {
    onChange(options[i].value);
    setOpen(false);
    btnRef.current?.focus();
  }
  function onKey(e: KeyboardEvent) {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === "ArrowDown") setActive((a) => Math.min(options.length - 1, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(options.length - 1);
    else if (e.key === "Enter" || e.key === " ") pick(active);
    else if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
      if (e.key === "Tab") return;
    } else if (e.key.length === 1) {
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (i >= 0) setActive(i);
      return;
    } else return;
    e.preventDefault();
  }

  return (
    <div className="select" ref={rootRef}>
      <button
        ref={btnRef}
        type="button"
        className="selectBtn"
        role="combobox"
        aria-label={props.label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-opt-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKey}
      >
        <span>{selected?.label}</span>
        <svg className="chev" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M6 8l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <ul className="menu" role="listbox" id={`${id}-list`} ref={listRef} aria-label={props.label}>
          {options.map((o, i) => (
            <li
              key={o.value}
              id={`${id}-opt-${i}`}
              data-index={i}
              role="option"
              aria-selected={o.value === value}
              className={`${i === active ? "active" : ""} ${o.value === value ? "selected" : ""}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(i)}
            >
              <span>{o.label}</span>
              {o.hint && <span className="optHint">{o.hint}</span>}
              {o.value === value && (
                <svg className="tick" viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M5 10.5l3.2 3.2L15 7" />
                </svg>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A text box with a styled suggestion menu (replaces <datalist>, whose popup is drawn by the
 * browser in its own font). Users can still type any value.
 */
export function SuggestInput(props: {
  label: string;
  value: string;
  suggestions: string[];
  placeholder?: string;
  onChange: (v: string) => void;
}) {
  const { value, suggestions, onChange } = props;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const id = useId();
  const has = suggestions.length > 0;

  function pick(v: string) {
    onChange(v);
    setOpen(false);
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (!has) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(suggestions.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && open && active >= 0) {
      e.preventDefault();
      pick(suggestions[active]);
    } else if (e.key === "Escape") setOpen(false);
  }

  return (
    <div className="select">
      <input
        aria-label={props.label}
        role={has ? "combobox" : undefined}
        aria-expanded={has ? open : undefined}
        aria-controls={has ? `${id}-list` : undefined}
        aria-autocomplete={has ? "list" : undefined}
        aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
        className={has ? "hasChev" : ""}
        spellCheck={false}
        autoComplete="off"
        placeholder={props.placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => has && setOpen(true)}
        onClick={() => has && setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKey}
      />
      {has && (
        <svg className="chev inputChev" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M6 8l4 4 4-4" />
        </svg>
      )}
      {open && has && (
        <ul className="menu" role="listbox" id={`${id}-list`} aria-label={`${props.label} suggestions`}>
          {suggestions.map((s, i) => (
            <li
              key={s}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={s === value}
              className={`${i === active ? "active" : ""} ${s === value ? "selected" : ""}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(s)}
            >
              <span>{s}</span>
              {s === value && (
                <svg className="tick" viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M5 10.5l3.2 3.2L15 7" />
                </svg>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
