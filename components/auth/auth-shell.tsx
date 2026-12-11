import * as React from 'react';
import { ShieldCheck, UploadCloud, FileCheck2 } from 'lucide-react';
import { FincoveLogo } from '@/components/layout/logo';

export interface AuthShellProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}

const HIGHLIGHTS = [
  {
    icon: <UploadCloud className="h-4 w-4 text-[#2DD4BF]" />,
    title: 'Multi-receipt vault',
    description: 'Batch upload JPG, PNG, and PDF receipts with SHA-256 duplicate checks.',
  },
  {
    icon: <FileCheck2 className="h-4 w-4 text-[#2DD4BF]" />,
    title: 'Structured tracking',
    description: 'Every metric and receipt status comes directly from your private ledger.',
  },
  {
    icon: <ShieldCheck className="h-4 w-4 text-[#2DD4BF]" />,
    title: 'Row-level isolation',
    description: 'Private storage folders and database policies scoped strictly to your account.',
  },
];

export function AuthShell({ title, subtitle, children }: AuthShellProps) {
  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[var(--color-bg)]">
      {/* Left Brand Hero */}
      <div className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-gradient-to-br from-[#0B1B33] via-[#0F2341] to-[#0A172B] p-10 text-white border-r border-[var(--color-navy-border)]">
        <div>
          <FincoveLogo variant="light" showTagline />
        </div>

        <div className="max-w-md space-y-6">
          <div className="space-y-3">
            <p className="inline-flex items-center rounded-[6px] border border-[#0F9D8F]/35 bg-[#0F9D8F]/15 px-2.5 py-1 text-xs font-medium text-[#5EEAD4]">
              Expense Workspace
            </p>
            <h1 className="text-3xl font-semibold tracking-tight leading-tight text-white">
              Calm, reliable control over every receipt you submit.
            </h1>
            <p className="text-sm leading-relaxed text-[#B7C7D8]">
              Upload receipts securely, catch duplicate files early, and inspect your expense history from one clean workspace.
            </p>
          </div>

          <div className="space-y-4 pt-2">
            {HIGHLIGHTS.map((item) => (
              <div
                key={item.title}
                className="flex items-start gap-3 rounded-[10px] border border-white/10 bg-white/[0.04] p-3.5"
              >
                <div className="mt-0.5 shrink-0">{item.icon}</div>
                <div>
                  <p className="text-sm font-medium text-white">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#9FB3C8]">
                    {item.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className="text-xs text-[#7D95B0]">
          FINCOVE · Your Expenses, Simplified.
        </p>
      </div>

      {/* Right Auth Form Card */}
      <div className="lg:col-span-7 flex flex-col items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md space-y-6">
          <div className="flex justify-center lg:hidden">
            <FincoveLogo variant="dark" showTagline />
          </div>

          <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)] p-6 sm:p-8 shadow-[var(--shadow-card)]">
            <div className="mb-6">
              <h2 className="text-xl font-semibold tracking-tight text-[var(--color-text-primary)]">
                {title}
              </h2>
              <p className="mt-1 text-sm text-[var(--color-text-muted)]">
                {subtitle}
              </p>
            </div>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
