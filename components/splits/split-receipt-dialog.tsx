'use client';

import * as React from 'react';
import {
  Users,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/toast';
import { formatCurrency } from '@/lib/format';
import { getCurrencyDecimalPlaces } from '@/lib/fx/convert';
import {
  computeShares,
  validateCustomSharesAgainstReceiptTotal,
  type SplitGroupWithShares,
  type SplitsWorkspaceData,
} from '@/lib/splits';
import type { Member, Receipt, SplitMode } from '@/types/database';
import { cn } from '@/lib/cn';

export interface SplitReceiptDialogProps {
  open: boolean;
  onClose: () => void;
  receipt: Receipt | null;
  members: Member[];
  existingSplit?: SplitGroupWithShares | null;
  onMembersChanged?: (members: Member[]) => void;
  onSaved: (workspace?: SplitsWorkspaceData) => void;
}

export function SplitReceiptDialog(props: SplitReceiptDialogProps) {
  if (!props.open || !props.receipt) return null;
  const resetKey = `${props.receipt.id}:${props.existingSplit?.id ?? 'new'}:${props.existingSplit?.updated_at ?? ''}:${props.members.length}`;
  return (
    <SplitReceiptDialogInner
      key={resetKey}
      {...props}
      receipt={props.receipt}
    />
  );
}

function SplitReceiptDialogInner({
  open,
  onClose,
  receipt,
  members: propMembers,
  existingSplit = null,
  onMembersChanged,
  onSaved,
}: SplitReceiptDialogProps & { receipt: Receipt }) {
  const { toast } = useToast();

  const [localMembers, setLocalMembers] = React.useState<Member[]>(propMembers);
  const [paidById, setPaidById] = React.useState<string>(
    () =>
      existingSplit?.paid_by_member_id ||
      propMembers.find((m) => m.is_self)?.id ||
      propMembers[0]?.id ||
      ''
  );
  const [splitMode, setSplitMode] = React.useState<SplitMode>(
    () => existingSplit?.split_mode ?? 'equal'
  );
  const [selectedIds, setSelectedIds] = React.useState<string[]>(() =>
    existingSplit && existingSplit.shares.length > 0
      ? existingSplit.shares.map((s) => s.member_id)
      : propMembers.map((m) => m.id)
  );
  const [customAmounts, setCustomAmounts] = React.useState<Record<string, string>>(
    () => {
      const amtMap: Record<string, string> = {};
      if (existingSplit) {
        for (const s of existingSplit.shares) {
          if (s.share_amount !== null && s.share_amount !== undefined) {
            amtMap[s.member_id] = String(s.share_amount);
          }
        }
      }
      return amtMap;
    }
  );
  const notes = existingSplit?.notes ?? '';

  const [newMemberName, setNewMemberName] = React.useState('');
  const [addingMember, setAddingMember] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Ensure self member exists when opened with empty members list
  React.useEffect(() => {
    if (!open || propMembers.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/members', { cache: 'no-store' });
        const payload = (await res.json().catch(() => null)) as {
          members?: Member[];
        } | null;
        if (!cancelled && res.ok && payload?.members) {
          setLocalMembers(payload.members);
          onMembersChanged?.(payload.members);
          const selfId =
            payload.members.find((m) => m.is_self)?.id ||
            payload.members[0]?.id ||
            '';
          setPaidById((prev) => prev || selfId);
          setSelectedIds((prev) =>
            prev.length > 0 ? prev : payload.members!.map((m) => m.id)
          );
        }
      } catch {
        // Non-fatal; inline add still works
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, propMembers.length, onMembersChanged]);

  const origCurrency = (
    receipt.original_currency ||
    receipt.target_currency ||
    'INR'
  )
    .trim()
    .toUpperCase();
  const targetCurrency = (
    receipt.target_currency ||
    origCurrency ||
    'INR'
  )
    .trim()
    .toUpperCase();
  const origTotal = Number(receipt.total_amount ?? 0);
  const origDecimals = getCurrencyDecimalPlaces(origCurrency);

  const isEligible =
    receipt.status === 'confirmed' &&
    receipt.converted_amount !== null &&
    receipt.converted_amount !== undefined &&
    Number(receipt.converted_amount) > 0 &&
    origTotal > 0;

  const parsedCustomAmounts = selectedIds.map((id) => {
    const raw = (customAmounts[id] ?? '').trim();
    if (!raw) return 0;
    const n = Number(raw);
    return Number.isFinite(n) ? n : Number.NaN;
  });

  const customValidation =
    splitMode === 'custom' && selectedIds.length > 0
      ? validateCustomSharesAgainstReceiptTotal(
          origTotal,
          origCurrency,
          parsedCustomAmounts
        )
      : null;

  // Live preview of target-currency shares
  const previewResult = (() => {
    if (!isEligible || !paidById || selectedIds.length === 0) return null;
    if (splitMode === 'custom' && customValidation && !customValidation.ok) {
      return null;
    }
    const draftSplit: SplitGroupWithShares = {
      id: existingSplit?.id ?? 'draft',
      user_id: receipt.user_id,
      receipt_id: receipt.id,
      paid_by_member_id: paidById,
      split_mode: splitMode,
      needs_attention: false,
      original_total_snapshot: origTotal,
      notes: notes || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      shares: selectedIds.map((memberId, idx) => ({
        id: `draft-${memberId}`,
        user_id: receipt.user_id,
        split_group_id: 'draft',
        member_id: memberId,
        share_amount:
          splitMode === 'custom' ? parsedCustomAmounts[idx] : null,
        share_percentage: null,
        is_settled: false,
        created_at: new Date().toISOString(),
      })),
    };
    return computeShares(receipt, draftSplit);
  })();

  const handleToggleParticipant = (memberId: string) => {
    setSelectedIds((prev) =>
      prev.includes(memberId)
        ? prev.filter((id) => id !== memberId)
        : [...prev, memberId]
    );
  };

  const handleQuickAddMember = async () => {
    const name = newMemberName.trim();
    if (!name) return;
    setAddingMember(true);
    setError(null);
    try {
      const res = await fetch('/api/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const payload = (await res.json().catch(() => null)) as {
        member?: Member;
        error?: string;
      } | null;
      if (!res.ok || !payload?.member) {
        throw new Error(payload?.error || 'Could not add member.');
      }
      const nextList = [...localMembers, payload.member];
      setLocalMembers(nextList);
      onMembersChanged?.(nextList);
      setSelectedIds((prev) => [...prev, payload.member!.id]);
      if (!paidById) setPaidById(payload.member.id);
      setNewMemberName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add member.');
    } finally {
      setAddingMember(false);
    }
  };

  const handleSave = async () => {
    setError(null);
    if (!isEligible) {
      setError(
        'Only confirmed receipts with a valid converted amount can be split.'
      );
      return;
    }
    if (!paidById) {
      setError('Select who paid for this receipt.');
      return;
    }
    if (selectedIds.length === 0) {
      setError('Select at least one participant.');
      return;
    }
    if (splitMode === 'custom' && customValidation && !customValidation.ok) {
      setError(customValidation.message);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/splits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          receipt_id: receipt.id,
          paid_by_member_id: paidById,
          split_mode: splitMode,
          notes: notes.trim() || null,
          participants: selectedIds.map((id, idx) => ({
            member_id: id,
            share_amount:
              splitMode === 'custom' ? parsedCustomAmounts[idx] : null,
          })),
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        workspace?: SplitsWorkspaceData;
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(payload?.error || 'Failed to save split.');
      }
      toast({
        variant: 'success',
        title: existingSplit ? 'Split updated' : 'Receipt split saved',
        description: `${receipt.merchant ?? receipt.file_name} split among ${selectedIds.length} member${selectedIds.length === 1 ? '' : 's'}.`,
      });
      onSaved(payload?.workspace);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save split.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!existingSplit) return;
    setRemoving(true);
    setError(null);
    try {
      const res = await fetch(`/api/splits/${receipt.id}`, {
        method: 'DELETE',
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(payload?.error || 'Could not remove split.');
      }
      toast({
        variant: 'success',
        title: 'Split removed',
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove split.');
    } finally {
      setRemoving(false);
    }
  };

  const canSave =
    isEligible &&
    Boolean(paidById) &&
    selectedIds.length > 0 &&
    (splitMode === 'equal' || Boolean(customValidation?.ok)) &&
    !saving &&
    !removing;

  return (
    <Dialog
      open={open}
      onClose={() => !saving && !removing && onClose()}
      title={existingSplit ? 'Edit expense split' : 'Split this expense'}
      description={`${receipt.merchant ?? receipt.file_name} · Original: ${formatCurrency(origTotal, origCurrency)} · Converted: ${formatCurrency(Number(receipt.converted_amount ?? 0), targetCurrency)}`}
      maxWidthClassName="max-w-xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          {existingSplit ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              isLoading={removing}
              disabled={saving}
              onClick={() => void handleRemove()}
              leftIcon={<Trash2 className="h-3.5 w-3.5" />}
            >
              Remove split
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={saving || removing}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              isLoading={saving}
              disabled={!canSave}
              onClick={() => void handleSave()}
            >
              {existingSplit ? 'Save split' : 'Save split'}
            </Button>
          </div>
        </div>
      }
    >
      {!isEligible ? (
        <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]">
          Only confirmed receipts with a valid converted amount and positive total can be split.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Paid by */}
          <div>
            <label
              htmlFor="split-payer"
              className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1.5"
            >
              Paid by
            </label>
            <select
              id="split-payer"
              value={paidById}
              onChange={(e) => setPaidById(e.target.value)}
              className="h-10 w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <option value="">Select member…</option>
              {localMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.is_self ? ' (You)' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Split Mode */}
          <div>
            <span className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1.5">
              Split method
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSplitMode('equal')}
                className={cn(
                  'h-10 rounded-[8px] border text-sm font-medium transition-colors cursor-pointer',
                  splitMode === 'equal'
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-hover)]'
                    : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)]'
                )}
              >
                Equal split
              </button>
              <button
                type="button"
                onClick={() => setSplitMode('custom')}
                className={cn(
                  'h-10 rounded-[8px] border text-sm font-medium transition-colors cursor-pointer',
                  splitMode === 'custom'
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-hover)]'
                    : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)]'
                )}
              >
                Custom ({origCurrency})
              </button>
            </div>
          </div>

          {/* Participants */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-medium text-[var(--color-text-secondary)]">
                Participants ({selectedIds.length} selected)
              </span>
              {localMembers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(localMembers.map((m) => m.id))}
                  className="text-xs font-medium text-[var(--color-accent)] hover:underline cursor-pointer"
                >
                  Select all
                </button>
              )}
            </div>

            {localMembers.length === 0 ? (
              <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/40 p-3 text-xs text-[var(--color-text-muted)] flex items-center gap-2">
                <Users className="h-4 w-4" />
                Add a member below to start splitting.
              </div>
            ) : (
              <ul className="divide-y divide-[var(--color-border)] rounded-[8px] border border-[var(--color-border)] max-h-56 overflow-y-auto">
                {localMembers.map((m) => {
                  const checked = selectedIds.includes(m.id);
                  const previewShare = previewResult?.shares.find(
                    (s) => s.member_id === m.id
                  );

                  return (
                    <li
                      key={m.id}
                      className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm"
                    >
                      <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleParticipant(m.id)}
                          className="h-4 w-4 rounded border-[var(--color-border)] accent-[var(--color-accent)]"
                        />
                        <span className="truncate font-medium text-[var(--color-text-primary)]">
                          {m.name}
                          {m.is_self ? ' (You)' : ''}
                        </span>
                      </label>

                      {splitMode === 'custom' && checked ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            step={origDecimals === 0 ? '1' : '0.01'}
                            min="0"
                            aria-label={`Custom share for ${m.name}`}
                            placeholder="0.00"
                            value={customAmounts[m.id] ?? ''}
                            onChange={(e) =>
                              setCustomAmounts((prev) => ({
                                ...prev,
                                [m.id]: e.target.value,
                              }))
                            }
                            className="h-9 w-28 rounded-[6px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-right text-sm tabular-nums text-[var(--color-text-primary)]"
                          />
                          <span className="text-xs text-[var(--color-text-muted)] w-8">
                            {origCurrency}
                          </span>
                        </div>
                      ) : previewShare ? (
                        <Badge variant="neutral" className="tabular-nums">
                          {formatCurrency(
                            previewShare.target_amount,
                            targetCurrency
                          )}
                        </Badge>
                      ) : (
                        <span className="text-xs text-[var(--color-text-muted)]">
                          —
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Quick inline add member */}
            <div className="mt-2.5 flex items-center gap-2">
              <input
                type="text"
                placeholder="Add new member name…"
                value={newMemberName}
                onChange={(e) => setNewMemberName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleQuickAddMember();
                  }
                }}
                className="h-9 flex-1 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-xs text-[var(--color-text-primary)]"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={addingMember}
                disabled={!newMemberName.trim()}
                onClick={() => void handleQuickAddMember()}
                leftIcon={<Plus className="h-3.5 w-3.5" />}
              >
                Add
              </Button>
            </div>
          </div>

          {/* Live custom remainder indicator */}
          {splitMode === 'custom' && selectedIds.length > 0 && customValidation && (
            <div
              className={cn(
                'flex items-center gap-2 rounded-[8px] border px-3 py-2 text-xs',
                customValidation.ok
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                  : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
              )}
            >
              {customValidation.ok ? (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--color-success)]" />
                  <span>
                    Exact match: {origTotal.toFixed(origDecimals)} {origCurrency} assigned.
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--color-warning)]" />
                  <span>{customValidation.message}</span>
                </>
              )}
            </div>
          )}

          {/* Target currency breakdown preview */}
          {previewResult && previewResult.ok && origCurrency !== targetCurrency && (
            <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/40 p-3 text-xs space-y-1">
              <p className="font-semibold text-[var(--color-text-primary)]">
                Converted split preview ({targetCurrency}):
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[var(--color-text-secondary)]">
                {previewResult.shares.map((s) => {
                  const memberName =
                    localMembers.find((m) => m.id === s.member_id)?.name ?? 'Member';
                  return (
                    <span key={s.member_id} className="tabular-nums">
                      {memberName}:{' '}
                      <strong>
                        {formatCurrency(s.target_amount, targetCurrency)}
                      </strong>
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
            >
              {error}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
