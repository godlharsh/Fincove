'use client';

import * as React from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { getValidIso4217Currencies } from '@/lib/validation';
import { cn } from '@/lib/cn';

interface CurrencyOption {
  code: string;
  name: string;
}

function buildCurrencyList(): CurrencyOption[] {
  const codes = Array.from(getValidIso4217Currencies()).sort();
  let displayNames: Intl.DisplayNames | null = null;
  try {
    displayNames = new Intl.DisplayNames(['en'], { type: 'currency' });
  } catch {
    displayNames = null;
  }

  return codes.map((code) => ({
    code,
    name: displayNames?.of(code) || code,
  }));
}

export interface CurrencyComboboxProps {
  id?: string;
  value: string;
  onChange: (code: string) => void;
  highlighted?: boolean;
  disabled?: boolean;
}

export function CurrencyCombobox({
  id,
  value,
  onChange,
  highlighted = false,
  disabled = false,
}: CurrencyComboboxProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const containerRef = React.useRef<HTMLDivElement>(null);

  const options = React.useMemo(() => buildCurrencyList(), []);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.code.toLowerCase().includes(q) ||
        opt.name.toLowerCase().includes(q)
    );
  }, [options, query]);

  const selectedLabel = React.useMemo(() => {
    if (!value) return '';
    const found = options.find((o) => o.code === value.toUpperCase());
    return found ? `${found.code} — ${found.name}` : value.toUpperCase();
  }, [options, value]);

  React.useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center gap-1">
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-expanded={open}
          aria-haspopup="listbox"
          onClick={() => setOpen((prev) => !prev)}
          className={cn(
            'min-h-[40px] w-full flex items-center justify-between gap-2 rounded-[8px] border bg-[var(--color-surface)] px-3 py-2 text-left text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] cursor-pointer disabled:opacity-60',
            highlighted
              ? 'border-[#F59E0B] bg-[#FFFBEB]/40'
              : 'border-[var(--color-border)] hover:border-[var(--color-border-strong)]'
          )}
        >
          <span
            className={cn(
              'truncate',
              selectedLabel
                ? 'text-[var(--color-text-primary)]'
                : 'text-[var(--color-text-muted)]'
            )}
          >
            {selectedLabel || 'Select ISO 4217 currency…'}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
        </button>
        {value && !disabled && (
          <button
            type="button"
            aria-label="Clear currency"
            onClick={() => onChange('')}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border border-[var(--color-border)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-xl">
          <div className="flex items-center gap-2 border-b border-[var(--color-border)] px-3 py-2">
            <Search className="h-3.5 w-3.5 text-[var(--color-text-muted)] shrink-0" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search code or currency (e.g. EUR, INR)…"
              className="w-full bg-transparent text-xs text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:outline-none"
            />
          </div>
          <ul
            role="listbox"
            className="max-h-56 overflow-y-auto p-1 text-xs"
          >
            {filtered.length === 0 ? (
              <li className="px-3 py-2 text-[var(--color-text-muted)]">
                No matching ISO 4217 currency
              </li>
            ) : (
              filtered.map((opt) => (
                <li key={opt.code}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={value.toUpperCase() === opt.code}
                    onClick={() => {
                      onChange(opt.code);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-2 text-left hover:bg-[var(--color-surface-muted)] cursor-pointer',
                      value.toUpperCase() === opt.code &&
                        'bg-[#E6F6F4] text-[#0B746A] font-semibold'
                    )}
                  >
                    <span className="truncate">{opt.name}</span>
                    <span className="font-mono font-semibold shrink-0">
                      {opt.code}
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
