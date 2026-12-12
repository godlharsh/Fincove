'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Users,
  Plus,
  Pencil,
  Trash2,
  ArrowRight,
  AlertTriangle,
  Split,
  CheckCircle2,
  Wallet,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { useToast } from '@/components/ui/toast';
import { formatCurrency, formatShortDate } from '@/lib/format';
import {
  computeShares,
  type SplitGroupWithShares,
  type SplitsWorkspaceData,
} from '@/lib/splits';
import { SplitReceiptDialog } from './split-receipt-dialog';
import type { Member, Receipt } from '@/types/database';
import { cn } from '@/lib/cn';

export interface SplitsClientProps {
  initialData: SplitsWorkspaceData;
  initialError?: string | null;
}

export function SplitsClient({
  initialData,
  initialError = null,
}: SplitsClientProps) {
  const { toast } = useToast();

  const [data, setData] = React.useState<SplitsWorkspaceData>(initialData);
  const [error, setError] = React.useState<string | null>(initialError);

  // Member dialog state
  const [memberModalOpen, setMemberModalOpen] = React.useState(false);
  const [editingMember, setEditingMember] = React.useState<Member | null>(null);
  const [memberName, setMemberName] = React.useState('');
  const [memberEmail, setMemberEmail] = React.useState('');
  const [memberError, setMemberError] = React.useState<string | null>(null);
  const [savingMember, setSavingMember] = React.useState(false);

  const [deleteMemberTarget, setDeleteMemberTarget] =
    React.useState<Member | null>(null);
  const [deletingMember, setDeletingMember] = React.useState(false);

  // Split picker / editor dialog
  const [activeSplitReceipt, setActiveSplitReceipt] =
    React.useState<Receipt | null>(null);
  const [activeExistingSplit, setActiveExistingSplit] =
    React.useState<SplitGroupWithShares | null>(null);
  const [selectedReceiptToSplit, setSelectedReceiptToSplit] =
    React.useState<string>('');

  const reloadWorkspace = React.useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/splits', { cache: 'no-store' });
      const payload = (await res.json().catch(() => null)) as
        | (SplitsWorkspaceData & { error?: string })
        | null;
      if (!res.ok || !payload?.computation) {
        throw new Error(payload?.error || 'Failed to load split expenses.');
      }
      setData(payload);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to refresh split expenses.'
      );
    }
  }, []);

  const memberById = React.useMemo(
    () => new Map(data.members.map((m) => [m.id, m])),
    [data.members]
  );
  const receiptById = React.useMemo(
    () => new Map(data.receipts.map((r) => [r.id, r])),
    [data.receipts]
  );
  const splitByReceiptId = React.useMemo(
    () => new Map(data.splits.map((s) => [s.receipt_id, s])),
    [data.splits]
  );

  // Confirmed, converted receipts eligible for splitting
  const eligibleReceipts = React.useMemo(
    () =>
      data.receipts.filter(
        (r) =>
          r.status === 'confirmed' &&
          r.converted_amount !== null &&
          r.converted_amount !== undefined &&
          Number(r.converted_amount) > 0 &&
          r.total_amount !== null &&
          Number(r.total_amount) > 0
      ),
    [data.receipts]
  );

  const unsplitEligibleReceipts = React.useMemo(
    () => eligibleReceipts.filter((r) => !splitByReceiptId.has(r.id)),
    [eligibleReceipts, splitByReceiptId]
  );

  const openAddMember = () => {
    setEditingMember(null);
    setMemberName('');
    setMemberEmail('');
    setMemberError(null);
    setMemberModalOpen(true);
  };

  const openEditMember = (m: Member) => {
    setEditingMember(m);
    setMemberName(m.name);
    setMemberEmail(m.email ?? '');
    setMemberError(null);
    setMemberModalOpen(true);
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setMemberError(null);
    const trimmed = memberName.trim();
    if (!trimmed) {
      setMemberError('Member name is required.');
      return;
    }

    setSavingMember(true);
    try {
      const endpoint = editingMember
        ? `/api/members/${editingMember.id}`
        : '/api/members';
      const method = editingMember ? 'PATCH' : 'POST';

      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          email: memberEmail.trim() || null,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(payload?.error || 'Could not save member.');
      }
      setMemberModalOpen(false);
      await reloadWorkspace();
      toast({
        variant: 'success',
        title: editingMember ? 'Member updated' : 'Member added',
      });
    } catch (err) {
      setMemberError(
        err instanceof Error ? err.message : 'Unable to save member.'
      );
    } finally {
      setSavingMember(false);
    }
  };

  const handleDeleteMember = async () => {
    if (!deleteMemberTarget) return;
    setDeletingMember(true);
    try {
      const res = await fetch(`/api/members/${deleteMemberTarget.id}`, {
        method: 'DELETE',
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(payload?.error || 'Could not delete member.');
      }
      setDeleteMemberTarget(null);
      await reloadWorkspace();
      toast({ variant: 'success', title: 'Member removed' });
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Cannot delete member',
        description: err instanceof Error ? err.message : 'Member is in use.',
      });
      setDeleteMemberTarget(null);
    } finally {
      setDeletingMember(false);
    }
  };

  const handleRemoveSplit = async (receiptId: string) => {
    try {
      const res = await fetch(`/api/splits/${receiptId}`, {
        method: 'DELETE',
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(payload?.error || 'Could not remove split.');
      }
      await reloadWorkspace();
      toast({ variant: 'success', title: 'Split removed' });
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Remove failed',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  };

  const splitColumns: DataTableColumn<SplitGroupWithShares>[] = [
    {
      key: 'receipt',
      header: 'Receipt',
      render: (split) => {
        const receipt = receiptById.get(split.receipt_id);
        const computed = receipt ? computeShares(receipt, split) : null;
        const needsAttention =
          split.needs_attention || (computed ? computed.needsAttention : false);

        return (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Link
                href={`/receipts/${split.receipt_id}/review`}
                className="font-medium text-[var(--color-text-primary)] hover:text-[var(--color-accent)] truncate max-w-[180px]"
              >
                {receipt?.merchant ?? receipt?.file_name ?? split.receipt_id}
              </Link>
              {needsAttention && (
                <Badge variant="warning">
                  <AlertTriangle className="h-3 w-3" />
                  Needs attention
                </Badge>
              )}
            </div>
            <p className="text-xs text-[var(--color-text-muted)] tabular-nums">
              {formatShortDate(receipt?.receipt_date ?? null)} ·{' '}
              {receipt?.converted_amount !== null &&
              receipt?.converted_amount !== undefined
                ? formatCurrency(
                    Number(receipt.converted_amount),
                    receipt.target_currency || data.targetCurrency
                  )
                : '—'}
            </p>
            {needsAttention && computed?.reason && (
              <p className="mt-0.5 text-[11px] text-[var(--color-warning)]">
                {computed.reason}
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: 'payer',
      header: 'Paid by',
      render: (split) => {
        const payer = split.paid_by_member_id
          ? memberById.get(split.paid_by_member_id)
          : null;
        return (
          <span className="text-sm font-medium text-[var(--color-text-primary)]">
            {payer?.name ?? '—'}
          </span>
        );
      },
    },
    {
      key: 'mode',
      header: 'Type',
      render: (split) => (
        <Badge variant="neutral" className="capitalize">
          {split.split_mode}
        </Badge>
      ),
    },
    {
      key: 'shares',
      header: 'Per-member shares',
      render: (split) => {
        const receipt = receiptById.get(split.receipt_id);
        const computed = receipt ? computeShares(receipt, split) : null;
        if (!computed || !computed.ok) {
          return (
            <span className="text-xs text-[var(--color-text-muted)]">
              {split.shares
                .map((s) => memberById.get(s.member_id)?.name ?? 'Member')
                .join(', ')}
            </span>
          );
        }
        return (
          <div className="flex flex-wrap gap-1.5">
            {computed.shares.map((s) => {
              const name = memberById.get(s.member_id)?.name ?? 'Member';
              return (
                <span
                  key={s.member_id}
                  className="rounded-[6px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/60 px-2 py-0.5 text-xs tabular-nums text-[var(--color-text-primary)]"
                >
                  {name}:{' '}
                  <strong>
                    {formatCurrency(s.target_amount, computed.targetCurrency)}
                  </strong>
                </span>
              );
            })}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (split) => {
        const receipt = receiptById.get(split.receipt_id) ?? null;
        return (
          <div className="inline-flex items-center justify-end gap-1">
            {receipt && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setActiveSplitReceipt(receipt);
                  setActiveExistingSplit(split);
                }}
                leftIcon={<Pencil className="h-3.5 w-3.5" />}
              >
                Edit
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handleRemoveSplit(split.receipt_id)}
              aria-label="Remove split"
              className="text-[var(--color-danger)] hover:bg-[#FEF2F2] hover:text-[var(--color-danger)]"
              leftIcon={<Trash2 className="h-3.5 w-3.5" />}
            />
          </div>
        );
      },
    },
  ];

  const handleStartNewSplit = () => {
    const target =
      receiptById.get(selectedReceiptToSplit) ||
      unsplitEligibleReceipts[0] ||
      eligibleReceipts[0];
    if (!target) return;
    setActiveSplitReceipt(target);
    setActiveExistingSplit(splitByReceiptId.get(target.id) ?? null);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Split Expenses"
        description={`Split confirmed receipts among members and settle net balances in ${data.targetCurrency}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={openAddMember}
              leftIcon={<Plus className="h-4 w-4" />}
            >
              Add member
            </Button>
            {unsplitEligibleReceipts.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  aria-label="Select confirmed receipt to split"
                  value={
                    selectedReceiptToSplit || unsplitEligibleReceipts[0]?.id || ''
                  }
                  onChange={(e) => setSelectedReceiptToSplit(e.target.value)}
                  className="h-9 max-w-[200px] rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 text-xs text-[var(--color-text-primary)]"
                >
                  {unsplitEligibleReceipts.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.merchant ?? r.file_name} (
                      {formatCurrency(
                        Number(r.converted_amount),
                        r.target_currency || data.targetCurrency
                      )}
                      )
                    </option>
                  ))}
                </select>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleStartNewSplit}
                  leftIcon={<Split className="h-4 w-4" />}
                >
                  Split receipt
                </Button>
              </div>
            )}
          </div>
        }
      />

      {error ? (
        <ErrorState
          title="Could not load split expenses"
          message={error}
          onRetry={() => void reloadWorkspace()}
        />
      ) : (
        <>
          {/* Members & Balances Grid */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Members Card */}
            <Card className="lg:col-span-5 flex flex-col">
              <CardHeader className="flex-row items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-[var(--color-accent)]" />
                    Members
                  </CardTitle>
                  <CardDescription>
                    People you share expenses with
                  </CardDescription>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={openAddMember}
                  leftIcon={<Plus className="h-3.5 w-3.5" />}
                >
                  Add
                </Button>
              </CardHeader>
              <CardContent className="flex-1 pt-0">
                {data.members.length === 0 ? (
                  <EmptyState
                    icon={<Users className="h-5 w-5" />}
                    title="No members yet"
                    description="Add members, then split a confirmed receipt."
                    action={
                      <Button variant="primary" size="sm" onClick={openAddMember}>
                        Add member
                      </Button>
                    }
                  />
                ) : (
                  <ul className="divide-y divide-[var(--color-border)]">
                    {data.members.map((m) => (
                      <li
                        key={m.id}
                        className="flex items-center justify-between gap-2 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                              {m.name}
                            </span>
                            {m.is_self && <Badge variant="neutral">Me</Badge>}
                          </div>
                          {m.email && (
                            <p className="text-xs text-[var(--color-text-muted)] truncate">
                              {m.email}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Rename ${m.name}`}
                            onClick={() => openEditMember(m)}
                            leftIcon={<Pencil className="h-3.5 w-3.5" />}
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete ${m.name}`}
                            onClick={() => setDeleteMemberTarget(m)}
                            className="text-[var(--color-danger)] hover:bg-[#FEF2F2] hover:text-[var(--color-danger)]"
                            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {/* Balances & Who Owes Whom Card */}
            <Card className="lg:col-span-7 flex flex-col">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Wallet className="h-4 w-4 text-[var(--color-accent)]" />
                  Balances &amp; settle-up ({data.targetCurrency})
                </CardTitle>
                <CardDescription>
                  Net balances across {data.computation.activeSplitCount} active split
                  {data.computation.activeSplitCount === 1 ? '' : 's'}
                  {data.computation.needsAttentionCount > 0
                    ? ` · ${data.computation.needsAttentionCount} split(s) needing attention excluded`
                    : ''}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1 pt-0 space-y-5">
                {data.computation.activeSplitCount === 0 ? (
                  <EmptyState
                    icon={<CheckCircle2 className="h-5 w-5 text-[var(--color-success)]" />}
                    title="Add members, then split a confirmed receipt"
                    description="Balances and minimal settle-up transfers appear here once confirmed receipts are split."
                    action={
                      <Link href="/receipts?status=confirmed">
                        <Button variant="outline" size="sm">
                          Browse confirmed receipts
                        </Button>
                      </Link>
                    }
                  />
                ) : (
                  <>
                    <ul className="divide-y divide-[var(--color-border)]">
                      {data.computation.balances.map((b) => {
                        const isOwed = b.net_direction === 'owed';
                        const owes = b.net_direction === 'owes';
                        return (
                          <li
                            key={b.member_id}
                            className="flex items-center justify-between gap-2 py-2.5 text-sm"
                          >
                            <div className="min-w-0">
                              <span className="font-medium text-[var(--color-text-primary)]">
                                {b.name}
                              </span>
                              <span className="ml-2 text-xs text-[var(--color-text-muted)] tabular-nums">
                                Paid {formatCurrency(b.paid_total, b.currency)} · Share{' '}
                                {formatCurrency(b.share_total, b.currency)}
                              </span>
                            </div>
                            <span
                              className={cn(
                                'tabular-nums font-semibold shrink-0',
                                isOwed
                                  ? 'text-[var(--color-success)]'
                                  : owes
                                    ? 'text-[var(--color-danger)]'
                                    : 'text-[var(--color-text-muted)]'
                              )}
                            >
                              {isOwed
                                ? `+${formatCurrency(b.net_balance, b.currency)} (owed)`
                                : owes
                                  ? `-${formatCurrency(Math.abs(b.net_balance), b.currency)} (owes)`
                                  : formatCurrency(0, b.currency)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>

                    <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/40 p-3.5">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)] mb-2">
                        Who owes whom
                      </p>
                      {data.computation.transfers.length === 0 ? (
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          All balances are settled!
                        </p>
                      ) : (
                        <ul className="space-y-1.5 text-sm">
                          {data.computation.transfers.map((t, idx) => (
                            <li
                              key={`${t.from_member_id}-${t.to_member_id}-${idx}`}
                              className="flex items-center justify-between gap-2"
                            >
                              <span className="flex items-center gap-1.5 text-[var(--color-text-primary)]">
                                <strong>{t.from_name}</strong>
                                <ArrowRight className="h-3.5 w-3.5 text-[var(--color-text-muted)]" />
                                <strong>{t.to_name}</strong>
                              </span>
                              <Badge variant="neutral" className="tabular-nums font-semibold">
                                {formatCurrency(t.amount, t.currency)}
                              </Badge>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Split Receipts List */}
          <Card className="overflow-hidden">
            <CardHeader>
              <CardTitle>Split receipts</CardTitle>
              <CardDescription>
                Confirmed receipts divided among members. Custom splits flagged &ldquo;Needs attention&rdquo; require review after a receipt total change.
              </CardDescription>
            </CardHeader>
            {data.splits.length === 0 ? (
              <EmptyState
                icon={<Split className="h-5 w-5" />}
                title="No receipts split yet"
                description="Add members, then split a confirmed receipt from the top right or from Receipts / Review."
              />
            ) : (
              <DataTable
                columns={splitColumns}
                data={data.splits}
                getRowKey={(s) => s.id}
              />
            )}
          </Card>
        </>
      )}

      {/* Add / Rename Member Dialog */}
      <Dialog
        open={memberModalOpen}
        onClose={() => !savingMember && setMemberModalOpen(false)}
        title={editingMember ? 'Edit member' : 'Add member'}
        description="Members appear as payers and participants when splitting receipts."
        maxWidthClassName="max-w-md"
      >
        <form onSubmit={(e) => void handleSaveMember(e)} className="space-y-4">
          <Input
            label="Name"
            required
            placeholder="e.g. Priya Sharma"
            value={memberName}
            onChange={(e) => setMemberName(e.target.value)}
          />
          <Input
            label="Email (optional)"
            type="email"
            placeholder="priya@example.com"
            value={memberEmail}
            onChange={(e) => setMemberEmail(e.target.value)}
          />
          {memberError && (
            <p
              role="alert"
              className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
            >
              {memberError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={savingMember}
              onClick={() => setMemberModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={savingMember}>
              {editingMember ? 'Save member' : 'Add member'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Delete Member Confirmation */}
      <Dialog
        open={Boolean(deleteMemberTarget)}
        onClose={() => !deletingMember && setDeleteMemberTarget(null)}
        title="Delete member?"
        description={
          deleteMemberTarget
            ? `Delete "${deleteMemberTarget.name}"? Members currently used in any split cannot be deleted.`
            : undefined
        }
        maxWidthClassName="max-w-md"
        footer={
          <>
            <Button
              variant="outline"
              disabled={deletingMember}
              onClick={() => setDeleteMemberTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              isLoading={deletingMember}
              onClick={() => void handleDeleteMember()}
            >
              Delete member
            </Button>
          </>
        }
      >
        <p className="text-sm text-[var(--color-text-secondary)]">
          If this member is a payer or participant on an existing split, deletion will be blocked until those splits are updated or removed.
        </p>
      </Dialog>

      {/* Split Receipt Editor Dialog */}
      <SplitReceiptDialog
        open={Boolean(activeSplitReceipt)}
        onClose={() => {
          setActiveSplitReceipt(null);
          setActiveExistingSplit(null);
        }}
        receipt={activeSplitReceipt}
        members={data.members}
        existingSplit={activeExistingSplit}
        onMembersChanged={(members) =>
          setData((prev) => ({ ...prev, members }))
        }
        onSaved={(updated) => {
          if (updated) {
            setData(updated);
          } else {
            void reloadWorkspace();
          }
        }}
      />
    </div>
  );
}
