'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  LayoutDashboard,
  Receipt,
  UploadCloud,
  ClipboardCheck,
  BarChart3,
  MessageSquareText,
  ShieldCheck,
  Users,
  FileSpreadsheet,
  Settings,
  X,
} from 'lucide-react';
import { NAV_ITEMS, type NavItemId } from '@/lib/constants';
import { Badge } from '@/components/ui/badge';
import { FincoveLogo } from './logo';
import { useWorkspace } from './workspace-provider';
import { cn } from '@/lib/cn';

const NAV_ICONS: Record<NavItemId, React.ReactNode> = {
  dashboard: <LayoutDashboard className="h-4 w-4 shrink-0" />,
  receipts: <Receipt className="h-4 w-4 shrink-0" />,
  upload: <UploadCloud className="h-4 w-4 shrink-0" />,
  'review-queue': <ClipboardCheck className="h-4 w-4 shrink-0" />,
  analytics: <BarChart3 className="h-4 w-4 shrink-0" />,
  'ai-assistant': <MessageSquareText className="h-4 w-4 shrink-0" />,
  'expense-policies': <ShieldCheck className="h-4 w-4 shrink-0" />,
  'split-expenses': <Users className="h-4 w-4 shrink-0" />,
  reports: <FileSpreadsheet className="h-4 w-4 shrink-0" />,
  settings: <Settings className="h-4 w-4 shrink-0" />,
};

interface SidebarContentProps {
  onNavigate?: () => void;
  onCloseMobile?: () => void;
}

function SidebarContent({ onNavigate, onCloseMobile }: SidebarContentProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { needsReviewCount } = useWorkspace();

  const isReviewScreen = /^\/receipts\/[^/]+\/review$/.test(pathname);
  const fromParam = searchParams.get('from');
  const reviewQueueOwnsReviewScreen =
    isReviewScreen && fromParam !== 'receipts';

  return (
    <div className="flex h-full flex-col bg-gradient-to-b from-[#0B1B33] to-[#081529] text-white border-r border-[var(--color-navy-border)]">
      <div className="flex h-16 items-center justify-between px-5 border-b border-[var(--color-navy-border)] shrink-0">
        <Link
          href="/"
          onClick={onNavigate}
          className="rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F9D8F]"
        >
          <FincoveLogo variant="light" />
        </Link>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="inline-flex h-10 w-10 items-center justify-center rounded-[8px] text-[#9FB3C8] hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F9D8F] lg:hidden cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-4">
        <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7D95B0]">
          Workspace
        </p>
        <ul className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const isActive =
              item.enabled &&
              (item.href === '/'
                ? pathname === '/'
                : item.id === 'review-queue'
                  ? pathname === '/review' || reviewQueueOwnsReviewScreen
                  : item.id === 'receipts'
                    ? pathname === '/receipts' ||
                      (pathname.startsWith('/receipts/') &&
                        !reviewQueueOwnsReviewScreen)
                    : pathname === item.href ||
                      pathname.startsWith(`${item.href}/`));

            if (!item.enabled) {
              return (
                <li key={item.id}>
                  <div
                    aria-disabled="true"
                    className="flex min-h-[40px] items-center justify-between gap-2 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#8299B0] cursor-not-allowed select-none"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="text-[#69829C]">{NAV_ICONS[item.id]}</span>
                      <span className="truncate">{item.label}</span>
                    </span>
                    <Badge variant="soon" className="text-[10px] px-1.5 py-0">
                      Soon
                    </Badge>
                  </div>
                </li>
              );
            }

            return (
              <li key={item.id}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'flex min-h-[40px] items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F9D8F]',
                    isActive
                      ? 'bg-[#0F9D8F]/20 text-white border border-[#0F9D8F]/45 shadow-xs'
                      : 'text-[#C5D4E4] border border-transparent hover:bg-white/8 hover:text-white'
                  )}
                >
                  <span
                    className={cn(
                      isActive ? 'text-[#2DD4BF]' : 'text-[#8EA5BE]'
                    )}
                  >
                    {NAV_ICONS[item.id]}
                  </span>
                  <span className="truncate flex-1">{item.label}</span>
                  {item.id === 'review-queue' && needsReviewCount > 0 && (
                    <Badge
                      variant="warning"
                      className="text-[10px] px-1.5 py-0 tabular-nums"
                    >
                      {needsReviewCount}
                    </Badge>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="border-t border-[var(--color-navy-border)] px-5 py-3.5 text-[11px] text-[#8299B0]">
        <p className="font-semibold tracking-wide text-white">FINCOVE</p>
        <p className="mt-0.5 text-[#7D95B0]">Your Expenses, Simplified.</p>
      </div>
    </div>
  );
}

export interface SidebarProps {
  mobileOpen: boolean;
  onMobileClose: () => void;
}

export function Sidebar({ mobileOpen, onMobileClose }: SidebarProps) {
  React.useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onMobileClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onMobileClose]);

  return (
    <>
      {/* Desktop fixed sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-64">
        <SidebarContent />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-[#0B1B33]/60 backdrop-blur-[1px] transition-opacity duration-150"
            onClick={onMobileClose}
            aria-hidden="true"
          />
          <div className="relative z-10 w-72 max-w-[85vw] h-full shadow-2xl">
            <SidebarContent
              onNavigate={onMobileClose}
              onCloseMobile={onMobileClose}
            />
          </div>
        </div>
      )}
    </>
  );
}
