'use client';

import * as React from 'react';
import { Sidebar } from './sidebar';
import { Topbar } from './topbar';
import { WorkspaceProvider } from './workspace-provider';

export interface AppShellProps {
  displayName: string;
  email: string;
  defaultCurrency: string;
  children: React.ReactNode;
}

export function AppShell({
  displayName,
  email,
  defaultCurrency,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = React.useState(false);

  return (
    <WorkspaceProvider
      initialDisplayName={displayName}
      initialEmail={email}
      initialCurrency={defaultCurrency}
    >
      <div className="min-h-screen bg-[var(--color-bg)]">
        <Sidebar
          mobileOpen={mobileOpen}
          onMobileClose={() => setMobileOpen(false)}
        />

        <div className="flex min-h-screen flex-col lg:pl-64">
          <Topbar onOpenMobileMenu={() => setMobileOpen(true)} />
          <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 max-w-[1400px] w-full mx-auto">
            {children}
          </main>
        </div>
      </div>
    </WorkspaceProvider>
  );
}
