'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface EditorialSelectOption<T extends string = string> {
  value: T;
  label: string;
  hint?: string;
}

interface EditorialSelectProps<T extends string = string> {
  value: T;
  options: EditorialSelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  buttonClassName?: string;
  mono?: boolean;
}

/**
 * Custom editorial dropdown replacing native browser `<select>` elements.
 * Features matte surface styling, `1px` hairline borders, Burnished Gold active accents,
 * and full keyboard navigation (ArrowUp / ArrowDown / Enter / Escape).
 */
export function EditorialSelect<T extends string = string>({
  value,
  options,
  onChange,
  placeholder = 'Select…',
  ariaLabel,
  disabled = false,
  className = '',
  buttonClassName = '',
  mono = false,
}: EditorialSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;

  useEffect(() => {
    if (!open) return;
    setHighlightIdx(selectedIndex >= 0 ? selectedIndex : 0);

    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, selectedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((idx) => (options.length === 0 ? 0 : (idx + 1) % options.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((idx) =>
        options.length === 0 ? 0 : (idx - 1 + options.length) % options.length
      );
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const chosen = options[highlightIdx];
      if (chosen) {
        onChange(chosen.value);
      }
      setOpen(false);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={ariaLabel}
        onClick={() => !disabled && setOpen((v) => !v)}
        onKeyDown={handleKeyDown}
        className={`flex w-full items-center justify-between gap-2 rounded-[2px] border border-line bg-panel px-3 py-2 text-left text-sm text-fg transition-colors hover:border-line-strong focus:border-gold focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
          mono ? 'mono' : ''
        } ${open ? 'border-gold' : ''} ${buttonClassName}`}
      >
        <span className={`truncate ${selected ? 'text-fg' : 'text-subtle'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform ${open ? 'rotate-180 text-gold' : ''}`}
          strokeWidth={1.5}
        />
      </button>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-[2px] border border-line-strong bg-panel py-1 shadow-lg"
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === highlightIdx;
            return (
              <li key={opt.value} role="option" aria-selected={isSelected}>
                <button
                  type="button"
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 border-l-2 px-3 py-2 text-left text-xs transition-colors ${
                    isSelected
                      ? 'border-gold bg-gold/10 font-medium text-fg'
                      : isHighlighted
                        ? 'border-transparent bg-panel-alt text-fg'
                        : 'border-transparent text-muted hover:bg-panel-alt/60 hover:text-fg'
                  } ${mono ? 'mono' : ''}`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{opt.label}</div>
                    {opt.hint && (
                      <div className="truncate text-[10px] text-subtle">{opt.hint}</div>
                    )}
                  </div>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-gold" strokeWidth={1.75} />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
