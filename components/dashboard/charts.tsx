'use client';

import * as React from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { TrendingUp, PieChart as PieChartIcon } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { CHART_PALETTE } from '@/lib/constants';
import { formatCurrency } from '@/lib/format';

export interface SpendingOverTimeChartProps {
  data: Array<{ date: string; amount: number }>;
  currency: string;
}

const emptySubscribe = () => () => {};

function useIsMounted(): boolean {
  return React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

export function SpendingOverTimeChart({ data, currency }: SpendingOverTimeChartProps) {
  const mounted = useIsMounted();

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>Spending over time</CardTitle>
        <CardDescription>
          Daily expense totals based on extracted receipt dates
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        {data.length === 0 ? (
          <EmptyState
            icon={<TrendingUp className="h-5 w-5" />}
            title="No spending trend yet"
            description="This chart fills automatically after uploaded receipts are processed and totals are extracted."
            className="py-8"
          />
        ) : (
          <div className="h-64 w-full min-w-0">
            {mounted && (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={data}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="fincoveSpendGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0F9D8F" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#0F9D8F" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 12, fill: '#526277' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 12, fill: '#526277' }}
                    axisLine={false}
                    tickLine={false}
                    width={64}
                    tickFormatter={(val: number) => formatCurrency(val, currency)}
                  />
                  <Tooltip
                    formatter={(val) => [formatCurrency(Number(val), currency), 'Spend']}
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
}

export interface SpendingByCategoryChartProps {
  data: Array<{ category: string; amount: number; percentage: number }>;
  currency: string;
}

export function SpendingByCategoryChart({
  data,
  currency,
}: SpendingByCategoryChartProps) {
  const mounted = useIsMounted();

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>Spending by category</CardTitle>
        <CardDescription>
          Distribution across extracted expense categories
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        {data.length === 0 ? (
          <EmptyState
            icon={<PieChartIcon className="h-5 w-5" />}
            title="No category breakdown yet"
            description="Category distribution appears once receipts have extracted amounts and categories."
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
                    >
                      {data.map((entry, idx) => (
                        <Cell
                          key={entry.category}
                          fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val) => formatCurrency(Number(val), currency)}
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

            <ul className="flex-1 space-y-2.5 min-w-0">
              {data.map((item, idx) => (
                <li
                  key={item.category}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-xs"
                      style={{
                        backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length],
                      }}
                    />
                    <span className="truncate font-medium text-[var(--color-text-primary)]">
                      {item.category}
                    </span>
                  </span>
                  <span className="tabular-nums text-[var(--color-text-secondary)] shrink-0">
                    {formatCurrency(item.amount, currency)} ({item.percentage}%)
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
