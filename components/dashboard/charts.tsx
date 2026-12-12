'use client';

import * as React from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  TrendingUp,
  PieChart as PieChartIcon,
  Store,
} from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { CHART_PALETTE } from '@/lib/constants';
import { formatCurrency } from '@/lib/format';
import type {
  CategoryBreakdown,
  MerchantBreakdown,
  TimeGranularity,
  TimeSeriesBucket,
} from '@/types';
import { cn } from '@/lib/cn';

const emptySubscribe = () => () => {};

function useIsMounted(): boolean {
  return React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

const GRANULARITY_SUBTITLE: Record<TimeGranularity, string> = {
  daily: 'Daily confirmed spend based on receipt dates',
  weekly: 'Weekly (Mon–Sun) confirmed spend based on receipt dates',
  monthly: 'Monthly confirmed spend based on receipt dates',
};

export interface SpendingOverTimeChartProps {
  data: TimeSeriesBucket[];
  currency: string;
  granularity?: TimeGranularity;
  emptyDescription?: string;
}

export const SpendingOverTimeChart = React.memo(function SpendingOverTimeChart({
  data,
  currency,
  granularity = 'daily',
  emptyDescription = 'Confirm receipts in the Review Queue to see spending trends over time.',
}: SpendingOverTimeChartProps) {
  const mounted = useIsMounted();
  const hasSpend = data.some((d) => d.amount > 0 || d.count > 0);

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>Spending over time</CardTitle>
        <CardDescription>
          {GRANULARITY_SUBTITLE[granularity]} ({currency})
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        {data.length === 0 || !hasSpend ? (
          <EmptyState
            icon={<TrendingUp className="h-5 w-5" />}
            title="No spending trend yet"
            description={emptyDescription}
            className="py-8"
          />
        ) : (
          <div className="h-64 w-full min-w-0">
            {mounted && (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={data}
                  margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
                >
                  <defs>
                    <linearGradient
                      id="fincoveSpendGradient"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="5%" stopColor="#0F9D8F" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#0F9D8F" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="#E2E8F0"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#526277' }}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={16}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#526277' }}
                    axisLine={false}
                    tickLine={false}
                    width={72}
                    tickFormatter={(val: number) => formatCurrency(val, currency)}
                  />
                  <Tooltip
                    formatter={(val) => [
                      formatCurrency(Number(val ?? 0), currency),
                      'Confirmed spend',
                    ]}
                    labelFormatter={(label, payload) => {
                      const item = payload?.[0]?.payload as
                        | TimeSeriesBucket
                        | undefined;
                      if (!item) return String(label ?? '');
                      return item.startDate === item.endDate
                        ? `${item.startDate} · ${item.count} receipt${item.count === 1 ? '' : 's'}`
                        : `${item.startDate} to ${item.endDate} · ${item.count} receipt${item.count === 1 ? '' : 's'}`;
                    }}
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #E2E8F0',
                      boxShadow: '0 4px 12px rgba(11, 27, 51, 0.08)',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="amount"
                    stroke="#0B7F73"
                    strokeWidth={2}
                    fill="url(#fincoveSpendGradient)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
});

export interface SpendingByCategoryChartProps {
  data: CategoryBreakdown[];
  currency: string;
  onSelectCategory?: (category: string) => void;
  emptyDescription?: string;
}

export const SpendingByCategoryChart = React.memo(function SpendingByCategoryChart({
  data,
  currency,
  onSelectCategory,
  emptyDescription = 'Confirm receipts in the Review Queue to see category breakdowns.',
}: SpendingByCategoryChartProps) {
  const mounted = useIsMounted();

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>Spending by category</CardTitle>
        <CardDescription>
          Confirmed spend distribution in {currency}
          {onSelectCategory ? ' · Click a category to view receipts' : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        {data.length === 0 ? (
          <EmptyState
            icon={<PieChartIcon className="h-5 w-5" />}
            title="No category breakdown yet"
            description={emptyDescription}
            className="py-8"
          />
        ) : (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="h-52 w-full sm:w-48 shrink-0 min-w-0">
              {mounted && (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data}
                      dataKey="amount"
                      nameKey="category"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={2}
                      onClick={(_entry, idx) => {
                        const item = data[idx];
                        if (onSelectCategory && item) {
                          onSelectCategory(item.category);
                        }
                      }}
                      className={onSelectCategory ? 'cursor-pointer' : undefined}
                    >
                      {data.map((entry, idx) => (
                        <Cell
                          key={entry.category}
                          fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val) => [
                        formatCurrency(Number(val ?? 0), currency),
                        'Spend',
                      ]}
                      contentStyle={{
                        borderRadius: '8px',
                        border: '1px solid #E2E8F0',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>

            <ul className="flex-1 space-y-1.5 min-w-0">
              {data.map((item, idx) => {
                const color = CHART_PALETTE[idx % CHART_PALETTE.length];
                return (
                  <li key={item.category}>
                    {onSelectCategory ? (
                      <button
                        type="button"
                        onClick={() => onSelectCategory(item.category)}
                        className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left text-xs hover:bg-[var(--color-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] transition-colors cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-xs"
                            style={{ backgroundColor: color }}
                          />
                          <span className="truncate font-medium text-[var(--color-text-primary)]">
                            {item.category}
                          </span>
                        </span>
                        <span className="tabular-nums text-[var(--color-text-secondary)] shrink-0">
                          {formatCurrency(item.amount, currency)} ({item.percent}%)
                        </span>
                      </button>
                    ) : (
                      <div className="flex items-center justify-between gap-2 px-1 py-1 text-xs">
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-xs"
                            style={{ backgroundColor: color }}
                          />
                          <span className="truncate font-medium text-[var(--color-text-primary)]">
                            {item.category}
                          </span>
                        </span>
                        <span className="tabular-nums text-[var(--color-text-secondary)] shrink-0">
                          {formatCurrency(item.amount, currency)} ({item.percent}%)
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
});

export interface TopMerchantsChartProps {
  data: MerchantBreakdown[];
  currency: string;
  onSelectMerchant?: (merchant: string) => void;
}

export const TopMerchantsChart = React.memo(function TopMerchantsChart({
  data,
  currency,
  onSelectMerchant,
}: TopMerchantsChartProps) {
  const mounted = useIsMounted();

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>Top merchants</CardTitle>
        <CardDescription>
          Highest confirmed spend by merchant in {currency}
          {onSelectMerchant ? ' · Click a bar to filter receipts' : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        {data.length === 0 ? (
          <EmptyState
            icon={<Store className="h-5 w-5" />}
            title="No merchant spend yet"
            description="Confirm receipts in the Review Queue to rank your top merchants."
            className="py-8"
          />
        ) : (
          <div className="space-y-4">
            <div
              className="w-full min-w-0"
              style={{ height: `${Math.max(180, data.length * 40 + 24)}px` }}
            >
              {mounted && (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="#E2E8F0"
                      horizontal={false}
                    />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 11, fill: '#526277' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(val: number) =>
                        formatCurrency(val, currency)
                      }
                    />
                    <YAxis
                      type="category"
                      dataKey="merchant"
                      width={120}
                      tick={{ fontSize: 11, fill: '#0F172A' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(val: string) =>
                        val.length > 16 ? `${val.slice(0, 15)}…` : val
                      }
                    />
                    <Tooltip
                      formatter={(val) => [
                        formatCurrency(Number(val ?? 0), currency),
                        'Spend',
                      ]}
                      labelFormatter={(_label, payload) => {
                        const row = payload?.[0]?.payload as
                          | MerchantBreakdown
                          | undefined;
                        if (!row) return '';
                        return `${row.merchant} · ${row.count} receipt${row.count === 1 ? '' : 's'}`;
                      }}
                      contentStyle={{
                        borderRadius: '8px',
                        border: '1px solid #E2E8F0',
                        fontSize: '12px',
                      }}
                    />
                    <Bar
                      dataKey="amount"
                      fill="#1E3A5F"
                      radius={[0, 4, 4, 0]}
                      barSize={22}
                      className={cn(onSelectMerchant && 'cursor-pointer')}
                      onClick={(_entry, idx) => {
                        const item = data[idx];
                        if (onSelectMerchant && item) {
                          onSelectMerchant(item.merchant);
                        }
                      }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
});
