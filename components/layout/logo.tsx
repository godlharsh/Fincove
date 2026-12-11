import * as React from 'react';
import { cn } from '@/lib/cn';

export interface FincoveLogoProps {
  variant?: 'light' | 'dark';
  showTagline?: boolean;
  className?: string;
}

export function FincoveLogo({
  variant = 'light',
  showTagline = false,
  className,
}: FincoveLogoProps) {
  const isLightOnDark = variant === 'light';

  return (
    <div className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      <svg
        width="32"
        height="32"
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          width="32"
          height="32"
          rx="8"
          fill={isLightOnDark ? '#122847' : '#0B1B33'}
        />
        <rect
          x="0.5"
          y="0.5"
          width="31"
          height="31"
          rx="7.5"
          stroke={isLightOnDark ? '#234572' : '#0B1B33'}
        />
        <path
          d="M9 9.5C9 8.67157 9.67157 8 10.5 8H22.5C23.0523 8 23.5 8.44772 23.5 9V11.5C23.5 12.0523 23.0523 12.5 22.5 12.5H13.5V15H20C20.5523 15 21 15.4477 21 16V18.2C21 18.7523 20.5523 19.2 20 19.2H13.5V23C13.5 23.5523 13.0523 24 12.5 24H10.5C9.67157 24 9 23.3284 9 22.5V9.5Z"
          fill="#FFFFFF"
        />
        <circle cx="21" cy="21.5" r="2.75" fill="#0F9D8F" />
      </svg>

      <div className="flex flex-col leading-none">
        <span
          className={cn(
            'text-[15px] font-bold tracking-[0.12em]',
            isLightOnDark ? 'text-white' : 'text-[var(--color-navy)]'
          )}
        >
          FINCOVE
        </span>
        {showTagline && (
          <span
            className={cn(
              'mt-1 text-[11px] font-normal tracking-normal',
              isLightOnDark ? 'text-[#9FB3C8]' : 'text-[var(--color-text-muted)]'
            )}
          >
            Your Expenses, Simplified.
          </span>
        )}
      </div>
    </div>
  );
}
