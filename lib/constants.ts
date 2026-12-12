import type { DateRangeKey } from '@/types';

export const APP_NAME = 'FINCOVE';
export const APP_TAGLINE = 'Your Expenses, Simplified.';

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_BATCH_FILES = 20;

export const ACCEPTED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'application/pdf',
] as const;

export const ACCEPTED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.pdf'] as const;

export const SUPPORTED_CURRENCIES = [
  { code: 'INR', label: 'INR (₹) — Indian Rupee', symbol: '₹' },
  { code: 'USD', label: 'USD ($) — US Dollar', symbol: '$' },
  { code: 'EUR', label: 'EUR (€) — Euro', symbol: '€' },
  { code: 'GBP', label: 'GBP (£) — British Pound', symbol: '£' },
  { code: 'AED', label: 'AED — UAE Dirham', symbol: 'AED' },
  { code: 'SGD', label: 'SGD ($) — Singapore Dollar', symbol: 'S$' },
  { code: 'CAD', label: 'CAD ($) — Canadian Dollar', symbol: 'CA$' },
  { code: 'AUD', label: 'AUD ($) — Australian Dollar', symbol: 'A$' },
  { code: 'JPY', label: 'JPY (¥) — Japanese Yen', symbol: '¥' },
] as const;

export const SUPPORTED_CURRENCY_CODES = SUPPORTED_CURRENCIES.map((c) => c.code);

export const DATE_RANGE_OPTIONS: Array<{ value: DateRangeKey; label: string }> = [
  { value: 'all', label: 'All time' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'this_year', label: 'This year' },
  { value: 'custom', label: 'Custom range' },
];

export type NavItemId =
  | 'dashboard'
  | 'receipts'
  | 'upload'
  | 'review-queue'
  | 'analytics'
  | 'ai-assistant'
  | 'expense-policies'
  | 'split-expenses'
  | 'reports'
  | 'settings';

export interface NavItemConfig {
  id: NavItemId;
  label: string;
  href: string;
  enabled: boolean;
}

export const NAV_ITEMS: NavItemConfig[] = [
  { id: 'dashboard', label: 'Dashboard', href: '/', enabled: true },
  { id: 'receipts', label: 'Receipts', href: '/receipts', enabled: true },
  { id: 'upload', label: 'Upload', href: '/upload', enabled: true },
  { id: 'review-queue', label: 'Review Queue', href: '/review', enabled: true },
  { id: 'analytics', label: 'Analytics', href: '/analytics', enabled: true },
  { id: 'ai-assistant', label: 'AI Assistant', href: '/ai-assistant', enabled: false },
  { id: 'expense-policies', label: 'Expense Policies', href: '/policies', enabled: false },
  { id: 'split-expenses', label: 'Split Expenses', href: '/splits', enabled: false },
  { id: 'reports', label: 'Reports', href: '/reports', enabled: true },
  { id: 'settings', label: 'Settings', href: '/settings', enabled: true },
];

/** Curated, restrained fintech palette for charts (teal, navy, slate, warm sand, muted indigo). */
export const CHART_PALETTE = [
  '#0F9D8F',
  '#1E3A5F',
  '#3B82A6',
  '#64748B',
  '#D97706',
  '#0D7A6F',
] as const;
