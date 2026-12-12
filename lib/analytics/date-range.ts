import type { DateRangeFilter, DateRangeKey, TimeGranularity } from '@/types';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string | null | undefined): value is string {
  if (!value || !ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function getLocalTodayIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isoDateToUtcMs(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function utcMsToIsoDate(utcMs: number): string {
  const dt = new Date(utcMs);
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysIso(isoDate: string, days: number): string {
  return utcMsToIsoDate(isoDateToUtcMs(isoDate) + days * 86_400_000);
}

export function diffDaysInclusive(startIso: string, endIso: string): number {
  const diff = Math.floor(
    (isoDateToUtcMs(endIso) - isoDateToUtcMs(startIso)) / 86_400_000
  );
  return diff + 1;
}

/**
 * Returns the Monday (YYYY-MM-DD) of the ISO week containing `isoDate`.
 */
export function getIsoWeekStartMonday(isoDate: string): string {
  const utcMs = isoDateToUtcMs(isoDate);
  const dayOfWeek = new Date(utcMs).getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const offsetFromMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  return addDaysIso(isoDate, offsetFromMonday);
}

export function getMonthStartIso(isoDate: string): string {
  return `${isoDate.slice(0, 7)}-01`;
}

export function addMonthsIsoStart(monthStartIso: string, months: number): string {
  const [y, m] = monthStartIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, 1));
  return utcMsToIsoDate(dt.getTime());
}

export function getMonthEndIso(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  // Day 0 of next month is last day of current month
  const dt = new Date(Date.UTC(y, m, 0));
  return utcMsToIsoDate(dt.getTime());
}

export interface ResolvedDateBounds {
  from: string | null;
  to: string | null;
}

export function resolveDateRangeBounds(
  filter: DateRangeFilter,
  referenceDate?: string
): ResolvedDateBounds {
  const today =
    referenceDate && isValidIsoDate(referenceDate)
      ? referenceDate
      : getLocalTodayIsoDate();

  switch (filter.key) {
    case 'all':
      return { from: null, to: null };
    case '7d':
      return { from: addDaysIso(today, -6), to: today };
    case '30d':
      return { from: addDaysIso(today, -29), to: today };
    case 'this_month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'last_month': {
      const prevMonthStart = addMonthsIsoStart(`${today.slice(0, 7)}-01`, -1);
      const ym = prevMonthStart.slice(0, 7);
      return { from: prevMonthStart, to: getMonthEndIso(ym) };
    }
    case 'this_year':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case 'custom': {
      const from = isValidIsoDate(filter.from) ? filter.from : null;
      const to = isValidIsoDate(filter.to) ? filter.to : null;
      if (from && to && from > to) {
        return { from: to, to: from };
      }
      return { from, to };
    }
  }
}

export function isIsoDateInBounds(
  isoDate: string | null | undefined,
  bounds: ResolvedDateBounds
): boolean {
  if (!isValidIsoDate(isoDate)) return false;
  if (bounds.from && isoDate < bounds.from) return false;
  if (bounds.to && isoDate > bounds.to) return false;
  return true;
}

export function chooseTimeGranularity(
  startDate: string,
  endDate: string
): TimeGranularity {
  const days = diffDaysInclusive(startDate, endDate);
  if (days <= 31) return 'daily';
  if (days <= 180) return 'weekly';
  return 'monthly';
}

const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatPlainIsoShort(isoDate: string): string {
  const [, m, d] = isoDate.split('-').map(Number);
  return `${MONTH_ABBR[m - 1] ?? ''} ${d}`;
}

export function formatPlainMonthShort(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  return `${MONTH_ABBR[m - 1] ?? ''} ${y}`;
}

export function getDateRangeLabel(
  filter: DateRangeFilter,
  bounds?: ResolvedDateBounds
): string {
  const labels: Record<DateRangeKey, string> = {
    all: 'All time',
    '7d': 'Last 7 days',
    '30d': 'Last 30 days',
    this_month: 'This month',
    last_month: 'Last month',
    this_year: 'This year',
    custom: 'Custom range',
  };

  if (filter.key === 'custom') {
    const resolved = bounds ?? resolveDateRangeBounds(filter);
    if (resolved.from && resolved.to) {
      return `${resolved.from} to ${resolved.to}`;
    }
    if (resolved.from) return `From ${resolved.from}`;
    if (resolved.to) return `Through ${resolved.to}`;
  }

  return labels[filter.key];
}
