import * as React from 'react';
import { Card } from './card';
import { cn } from '@/lib/cn';

export interface StatCardProps {
  label: string;
  value: string | number;
  icon: React.ReactNode;
  delta?: React.ReactNode;
  sublabel?: React.ReactNode;
  muted?: boolean;
  className?: string;
}

export function StatCard({
  label,
  value,
  icon,
  delta,
  sublabel,
  muted = false,
  className,
}: StatCardProps) {
  return (
    <Card className={cn('p-5 flex flex-col justify-between gap-3', className)}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-[var(--color-text-muted)] tracking-wide">
          {label}
        </span>
        <span
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--color-surface-muted)] text-[var(--color-navy)] border border-[var(--color-border)]"
          aria-hidden="true"
        >
          {icon}
        </span>
      </div>

      <div className="flex items-baseline justify-between gap-2">
        <p
          className={cn(
            'tabular-nums tracking-tight font-semibold leading-tight',
            muted
              ? 'text-lg text-[var(--color-text-secondary)]'
              : 'text-2xl text-[var(--color-text-primary)]'
          )}
        >
          {value}
        </p>
        {delta && <div className="shrink-0">{delta}</div>}
      </div>

      {sublabel && (
        <div className="text-xs text-[var(--color-text-muted)] truncate">
          {sublabel}
        </div>
      )}
    </Card>
  );
}
