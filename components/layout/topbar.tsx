'use client';

import * as React from 'react';
import {
  Menu,
  Calendar,
  Coins,
  LogOut,
  ChevronDown,
  Loader2,
} from 'lucide-react';
import { signOutAction } from '@/app/(auth)/actions';
import { isNextRedirectError } from '@/lib/auth-errors';
import { DATE_RANGE_OPTIONS, SUPPORTED_CURRENCIES } from '@/lib/constants';
import { useWorkspace } from './workspace-provider';
import { useToast } from '@/components/ui/toast';
import type { DateRangeKey } from '@/types';
import { cn } from '@/lib/cn';

export interface TopbarProps {
  onOpenMobileMenu: () => void;
}

export function Topbar({ onOpenMobileMenu }: TopbarProps) {
  const { toast } = useToast();
  const {
    displayName,
    email,
    currency,
    isUpdatingCurrency,
    updateCurrency,
    dateRange,
    customFrom,
    customTo,
    setDateRange,
    setCustomDateRange,
  } = useWorkspace();

  const [menuOpen, setMenuOpen] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(false);
  const signingOutRef = React.useRef(false);
  const menuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen]);

  const handleSignOut = async () => {
    if (signingOutRef.current || signingOut) return;
    signingOutRef.current = true;
    setSigningOut(true);
    try {
      setMenuOpen(false);
      const result = await signOutAction();
      if (result?.error) {
        throw new Error(result.error);
      }
    } catch (err) {
      if (isNextRedirectError(err)) {
        throw err;
      }
      toast({
        variant: 'error',
        title: 'Sign out failed',
        description:
          err instanceof Error ? err.message : 'Please try again.',
      });
      signingOutRef.current = false;
      setSigningOut(false);
    }
  };

  const initials = React.useMemo(() => {
    const clean = displayName.trim();
    if (!clean) return 'U';
    const parts = clean.split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }, [displayName]);

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface)]/95 px-4 sm:px-6 backdrop-blur-xs">
      <div className="flex items-center gap-2 min-w-0 flex-wrap">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] lg:hidden cursor-pointer"
        >
          <Menu className="h-5 w-5" />
        </button>

        {/* Date range filter (filters spending by receipt_date) */}
        <div className="relative flex items-center">
          <Calendar
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-text-muted)]"
            aria-hidden="true"
          />
          <select
            aria-label="Filter spending by receipt date range"
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value as DateRangeKey)}
            className="min-h-[40px] rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] pl-8 pr-7 text-xs sm:text-sm font-medium text-[var(--color-text-primary)] hover:border-[var(--color-border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] appearance-none cursor-pointer"
          >
            {DATE_RANGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[var(--color-text-muted)]"
            aria-hidden="true"
          />
        </div>

        {dateRange === 'custom' ? (
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              aria-label="Custom start date"
              value={customFrom}
              onChange={(e) => setCustomDateRange(e.target.value, customTo)}
              className="min-h-[38px] rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-xs font-medium text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            />
            <span className="text-xs text-[var(--color-text-muted)]">to</span>
            <input
              type="date"
              aria-label="Custom end date"
              value={customTo}
              onChange={(e) => setCustomDateRange(customFrom, e.target.value)}
              className="min-h-[38px] rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-xs font-medium text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            />
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Default currency selector */}
        <div className="relative flex items-center">
          {isUpdatingCurrency ? (
            <Loader2
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 animate-spin text-[var(--color-accent)]"
              aria-hidden="true"
            />
          ) : (
            <Coins
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-text-muted)]"
              aria-hidden="true"
            />
          )}
          <select
            aria-label="Default workspace currency"
            value={currency}
            disabled={isUpdatingCurrency}
            onChange={(e) => void updateCurrency(e.target.value)}
            className="min-h-[40px] rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] pl-8 pr-7 text-xs sm:text-sm font-medium text-[var(--color-text-primary)] hover:border-[var(--color-border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] appearance-none cursor-pointer disabled:opacity-60"
          >
            {SUPPORTED_CURRENCIES.map((item) => (
              <option key={item.code} value={item.code}>
                {item.code}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[var(--color-text-muted)]"
            aria-hidden="true"
          />
        </div>

        {/* User avatar dropdown */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            aria-label="Account menu"
            className="inline-flex min-h-[40px] items-center gap-2 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 sm:px-2.5 py-1.5 text-sm hover:bg-[var(--color-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] transition-colors duration-150 cursor-pointer"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--color-navy)] text-[11px] font-semibold text-white">
              {initials}
            </span>
            <span className="hidden md:inline max-w-[140px] truncate text-xs font-medium text-[var(--color-text-primary)]">
              {displayName}
            </span>
            <ChevronDown
              className={cn(
                'h-3.5 w-3.5 text-[var(--color-text-muted)] transition-transform duration-150',
                menuOpen && 'rotate-180'
              )}
              aria-hidden="true"
            />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 mt-2 w-60 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)] p-1.5 shadow-lg"
            >
              <div className="border-b border-[var(--color-border)] px-3 py-2.5">
                <p className="truncate text-sm font-semibold text-[var(--color-text-primary)]">
                  {displayName}
                </p>
                <p className="truncate text-xs text-[var(--color-text-muted)]">
                  {email}
                </p>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  role="menuitem"
                  disabled={signingOut}
                  onClick={() => void handleSignOut()}
                  className="flex min-h-[40px] w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-sm font-medium text-[var(--color-danger)] hover:bg-[#FEF2F2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-danger)] transition-colors duration-150 cursor-pointer disabled:opacity-60"
                >
                  {signingOut ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <LogOut className="h-4 w-4" />
                  )}
                  <span>{signingOut ? 'Signing out...' : 'Log out'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
