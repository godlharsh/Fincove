'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  ShieldAlert,
  Plus,
  Pencil,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  X,
} from 'lucide-react';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { useToast } from '@/components/ui/toast';
import { SUPPORTED_CURRENCIES } from '@/lib/constants';
import {
  policyUpsertSchema,
  RECEIPT_CATEGORIES,
} from '@/lib/validation/schemas';
import { formatCurrency, formatShortDate } from '@/lib/format';
import type { Policy, PolicyType, Receipt } from '@/types/database';
import type {
  PolicyViolation,
  WorkspacePolicyEvaluation,
} from '@/lib/policies';
import { cn } from '@/lib/cn';

export interface PoliciesClientProps {
  initialPolicies: Policy[];
  initialReceipts: Receipt[];
  initialEvaluation: WorkspacePolicyEvaluation;
  initialError?: string | null;
}

const POLICY_TYPE_LABELS: Record<PolicyType, string> = {
  total_limit: 'Total limit',
  meal_limit: 'Meal limit',
  category_limit: 'Category limit',
  restricted_category: 'Restricted category',
};

interface PolicyFormState {
  name: string;
  type: PolicyType;
  category: string;
  limit_amount: string;
  currency: string;
  is_active: boolean;
}

export function PoliciesClient({
  initialPolicies,
  initialReceipts,
  initialEvaluation,
  initialError = null,
}: PoliciesClientProps) {
  const { toast } = useToast();
  const { currency: userCurrency } = useWorkspace();

  const [policies, setPolicies] = React.useState<Policy[]>(initialPolicies);
  const [receipts, setReceipts] = React.useState<Receipt[]>(initialReceipts);
  const [evaluation, setEvaluation] =
    React.useState<WorkspacePolicyEvaluation>(initialEvaluation);
  const [isLoading, setIsLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(initialError);

  const [togglingIds, setTogglingIds] = React.useState<Record<string, boolean>>(
    {}
  );
  const [selectedPolicyFilter, setSelectedPolicyFilter] = React.useState<
    string | null
  >(null);

  const [formOpen, setFormOpen] = React.useState(false);
  const [editingPolicy, setEditingPolicy] = React.useState<Policy | null>(null);
  const [formState, setFormState] = React.useState<PolicyFormState>({
    name: '',
    type: 'total_limit',
    category: 'Travel',
    limit_amount: '',
    currency: userCurrency || 'INR',
    is_active: true,
  });
  const [formError, setFormError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const [deleteTarget, setDeleteTarget] = React.useState<Policy | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);

  const receiptsById = React.useMemo(() => {
    const map = new Map<string, Receipt>();
    for (const r of receipts) {
      map.set(r.id, r);
    }
    return map;
  }, [receipts]);

  const reloadAll = React.useCallback(async (showSpinner = false) => {
    if (showSpinner) setIsLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/policies', { cache: 'no-store' });
      const payload = (await response.json().catch(() => null)) as {
        policies?: Policy[];
        receipts?: Receipt[];
        evaluation?: WorkspacePolicyEvaluation;
        error?: string;
      } | null;
      if (!response.ok || !payload?.evaluation) {
        throw new Error(payload?.error || 'Failed to load policies.');
      }
      setPolicies(payload.policies ?? []);
      setReceipts(payload.receipts ?? []);
      setEvaluation(payload.evaluation);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load expense policies.'
      );
    } finally {
      if (showSpinner) setIsLoading(false);
    }
  }, []);

  const openCreateModal = () => {
    setEditingPolicy(null);
    setFormError(null);
    setFormState({
      name: '',
      type: 'total_limit',
      category: 'Travel',
      limit_amount: '',
      currency: userCurrency || 'INR',
      is_active: true,
    });
    setFormOpen(true);
  };

  const openEditModal = (policy: Policy) => {
    setEditingPolicy(policy);
    setFormError(null);
    setFormState({
      name: policy.name,
      type: policy.type,
      category: policy.category || 'Travel',
      limit_amount:
        policy.limit_amount !== null && policy.limit_amount !== undefined
          ? String(policy.limit_amount)
          : '',
      currency: policy.currency || userCurrency || 'INR',
      is_active: policy.is_active,
    });
    setFormOpen(true);
  };

  const handleSavePolicy = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const needsLimit = formState.type !== 'restricted_category';
    const numericLimit = needsLimit
      ? formState.limit_amount.trim() === ''
        ? null
        : Number(formState.limit_amount)
      : null;

    const rawPayload = {
      name: formState.name,
      type: formState.type,
      category:
        formState.type === 'category_limit' ||
        formState.type === 'restricted_category'
          ? formState.category
          : formState.type === 'meal_limit'
            ? 'Meals'
            : null,
      limit_amount: numericLimit,
      currency: formState.currency,
      is_active: formState.is_active,
    };

    const parsed = policyUpsertSchema.safeParse(rawPayload);
    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message || 'Check the policy fields.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const endpoint = editingPolicy
        ? `/api/policies/${editingPolicy.id}`
        : '/api/policies';
      const method = editingPolicy ? 'PATCH' : 'POST';

      const response = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!response.ok) {
        throw new Error(payload?.error || 'Could not save policy.');
      }

      setFormOpen(false);
      await reloadAll();
      toast({
        variant: 'success',
        title: editingPolicy ? 'Policy updated' : 'Policy created',
        description: parsed.data.name,
      });
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to save policy.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleActive = async (policy: Policy) => {
    setTogglingIds((prev) => ({ ...prev, [policy.id]: true }));
    try {
      const response = await fetch(`/api/policies/${policy.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !policy.is_active }),
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to update policy state.');
      }
      await reloadAll();
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Toggle failed',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setTogglingIds((prev) => ({ ...prev, [policy.id]: false }));
    }
  };

  const handleDeletePolicy = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const response = await fetch(`/api/policies/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(payload?.error || 'Could not delete policy.');
      }
      if (selectedPolicyFilter === deleteTarget.id) {
        setSelectedPolicyFilter(null);
      }
      setDeleteTarget(null);
      await reloadAll();
      toast({
        variant: 'success',
        title: 'Policy deleted',
      });
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Delete failed',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const policyColumns: DataTableColumn<Policy>[] = [
    {
      key: 'name',
      header: 'Policy',
      render: (row) => (
        <div className="min-w-0">
          <p className="font-medium text-[var(--color-text-primary)] truncate max-w-[220px]">
            {row.name}
          </p>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Rule Type',
      render: (row) => (
        <Badge variant="neutral">{POLICY_TYPE_LABELS[row.type]}</Badge>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      render: (row) => (
        <span className="text-sm text-[var(--color-text-secondary)]">
          {row.type === 'meal_limit'
            ? 'Meals'
            : row.type === 'total_limit'
              ? 'All categories'
              : row.category ?? '—'}
        </span>
      ),
    },
    {
      key: 'limit',
      header: 'Limit',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums font-medium text-[var(--color-text-primary)]">
          {row.type === 'restricted_category'
            ? 'Blocked'
            : row.limit_amount !== null
              ? formatCurrency(Number(row.limit_amount), row.currency)
              : '—'}
        </span>
      ),
    },
    {
      key: 'active',
      header: 'Status',
      render: (row) => {
        const busy = Boolean(togglingIds[row.id]);
        return (
          <button
            type="button"
            role="switch"
            aria-checked={row.is_active}
            aria-label={`Toggle ${row.name}`}
            disabled={busy}
            onClick={() => void handleToggleActive(row)}
            className={cn(
              'inline-flex min-h-[32px] items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]',
              row.is_active
                ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                : 'border-[var(--color-border)] bg-[var(--color-surface-muted)] text-[var(--color-text-muted)]',
              busy && 'opacity-60 cursor-wait'
            )}
          >
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                row.is_active ? 'bg-[var(--color-success)]' : 'bg-[#94A3B8]'
              )}
            />
            {row.is_active ? 'Active' : 'Inactive'}
          </button>
        );
      },
    },
    {
      key: 'violations',
      header: 'Violations',
      align: 'right',
      render: (row) => {
        const count = evaluation.countByPolicyId[row.id] ?? 0;
        if (!row.is_active) {
          return (
            <span className="text-xs text-[var(--color-text-muted)]">—</span>
          );
        }
        return (
          <button
            type="button"
            onClick={() =>
              setSelectedPolicyFilter((prev) =>
                prev === row.id ? null : row.id
              )
            }
            className="inline-flex items-center gap-1 rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] cursor-pointer"
          >
            <Badge
              variant={count > 0 ? 'warning' : 'success'}
              className="tabular-nums"
            >
              {count}
            </Badge>
          </button>
        );
      },
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => openEditModal(row)}
            aria-label={`Edit ${row.name}`}
            className="min-h-[40px] min-w-[40px]"
            leftIcon={<Pencil className="h-3.5 w-3.5" />}
          >
            <span className="hidden sm:inline">Edit</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDeleteTarget(row)}
            aria-label={`Delete ${row.name}`}
            className="min-h-[40px] min-w-[40px] text-[var(--color-danger)] hover:bg-[#FEF2F2] hover:text-[var(--color-danger)]"
            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
          >
            <span className="hidden sm:inline">Delete</span>
          </Button>
        </div>
      ),
    },
  ];

  const displayedViolations = React.useMemo(() => {
    if (!selectedPolicyFilter) return evaluation.violations;
    return evaluation.violations.filter(
      (v) => v.policy_id === selectedPolicyFilter
    );
  }, [evaluation.violations, selectedPolicyFilter]);

  const selectedPolicyName = React.useMemo(
    () =>
      policies.find((p) => p.id === selectedPolicyFilter)?.name ?? null,
    [policies, selectedPolicyFilter]
  );

  const violationColumns: DataTableColumn<PolicyViolation>[] = [
    {
      key: 'merchant',
      header: 'Receipt',
      render: (row) => {
        const receipt = receiptsById.get(row.receipt_id);
        return (
          <div className="min-w-0">
            <p className="font-medium text-[var(--color-text-primary)] truncate max-w-[200px]">
              {receipt?.merchant ?? receipt?.file_name ?? row.receipt_id}
            </p>
            <p className="text-xs text-[var(--color-text-muted)] tabular-nums">
              {formatShortDate(receipt?.receipt_date ?? null)}
            </p>
          </div>
        );
      },
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (row) => {
        const receipt = receiptsById.get(row.receipt_id);
        return (
          <span className="tabular-nums font-medium text-[var(--color-text-primary)]">
            {receipt?.total_amount !== null && receipt?.total_amount !== undefined
              ? formatCurrency(
                  Number(receipt.total_amount),
                  receipt.original_currency
                )
              : '—'}
          </span>
        );
      },
    },
    {
      key: 'policy',
      header: 'Policy',
      render: (row) => (
        <Badge variant="warning" className="whitespace-nowrap">
          {row.policy_name}
        </Badge>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (row) => (
        <span className="text-xs sm:text-sm text-[var(--color-text-secondary)]">
          {row.reason}
        </span>
      ),
    },
    {
      key: 'review',
      header: '',
      align: 'right',
      render: (row) => (
        <Link href={`/receipts/${row.receipt_id}/review`}>
          <Button
            variant="outline"
            size="sm"
            rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
          >
            Review
          </Button>
        </Link>
      ),
    },
  ];

  const showCategorySelect =
    formState.type === 'category_limit' ||
    formState.type === 'restricted_category';
  const showLimitInput = formState.type !== 'restricted_category';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expense Policies"
        description="Define spending caps and restricted categories evaluated automatically across your receipts."
        actions={
          <Button
            variant="primary"
            onClick={openCreateModal}
            leftIcon={<Plus className="h-4 w-4" />}
          >
            New policy
          </Button>
        }
      />

      {error ? (
        <ErrorState
          title="Could not load policies"
          message={error}
          onRetry={() => void reloadAll(true)}
        />
      ) : isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-56 w-full" />
        </div>
      ) : (
        <>
          {/* Policies List */}
          {policies.length === 0 ? (
            <Card>
              <EmptyState
                icon={<ShieldCheck className="h-5 w-5" />}
                title="No policies yet"
                description="Create spending limits or restricted category rules to automatically flag out-of-policy receipts."
                action={
                  <Button
                    variant="primary"
                    onClick={openCreateModal}
                    leftIcon={<Plus className="h-4 w-4" />}
                  >
                    Create your first policy
                  </Button>
                }
              />
            </Card>
          ) : (
            <Card className="overflow-hidden">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Configured policies</CardTitle>
                    <CardDescription>
                      Equal-to-limit receipts are allowed; only amounts strictly above a limit are flagged.
                    </CardDescription>
                  </div>
                  <Badge variant="neutral" className="tabular-nums">
                    {evaluation.activePolicies} of {evaluation.totalPolicies} active
                  </Badge>
                </div>
              </CardHeader>
              <DataTable
                columns={policyColumns}
                data={policies}
                getRowKey={(row) => row.id}
              />
            </Card>
          )}

          {/* Unevaluated FX notice */}
          {evaluation.unevaluated.length > 0 && (
            <div
              role="status"
              className="rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] p-4 text-xs sm:text-sm text-[#92400E]"
            >
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--color-warning)]" />
                <span>
                  {evaluation.unevaluated.length} policy check
                  {evaluation.unevaluated.length === 1 ? '' : 's'} could not be evaluated
                </span>
              </div>
              <ul className="mt-2 space-y-1 text-xs">
                {evaluation.unevaluated.slice(0, 6).map((item, idx) => {
                  const receipt = receiptsById.get(item.receipt_id);
                  return (
                    <li
                      key={`${item.policy_id}-${item.receipt_id}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2"
                    >
                      <span>
                        <strong>{receipt?.merchant ?? receipt?.file_name ?? item.receipt_id}</strong>
                        : {item.reason}
                      </span>
                      <Link
                        href={`/receipts/${item.receipt_id}/review`}
                        className="font-semibold underline"
                      >
                        Review →
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Violations Panel */}
          <Card className="overflow-hidden">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-[var(--color-warning)]" />
                    Policy violations
                    {selectedPolicyName ? ` · ${selectedPolicyName}` : ''}
                  </CardTitle>
                  <CardDescription>
                    Non-failed receipts exceeding active policy limits or matching restricted categories.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  {selectedPolicyFilter && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedPolicyFilter(null)}
                      leftIcon={<X className="h-3.5 w-3.5" />}
                    >
                      Show all
                    </Button>
                  )}
                  <Badge
                    variant={
                      displayedViolations.length > 0 ? 'warning' : 'success'
                    }
                    className="tabular-nums"
                  >
                    {displayedViolations.length}
                  </Badge>
                </div>
              </div>
            </CardHeader>

            {displayedViolations.length === 0 ? (
              <EmptyState
                icon={<CheckCircle2 className="h-5 w-5 text-[var(--color-success)]" />}
                title="No violations"
                description={
                  policies.length === 0
                    ? 'Create an active policy to monitor receipts for compliance.'
                    : 'All evaluated receipts are currently within your active policy rules.'
                }
              />
            ) : (
              <DataTable
                columns={violationColumns}
                data={displayedViolations}
                getRowKey={(row) => `${row.policy_id}-${row.receipt_id}`}
              />
            )}
          </Card>
        </>
      )}

      {/* Create / Edit Policy Dialog */}
      <Dialog
        open={formOpen}
        onClose={() => !isSubmitting && setFormOpen(false)}
        title={editingPolicy ? 'Edit policy' : 'Create expense policy'}
        description="Configure a spending rule evaluated automatically in the policy's currency."
        maxWidthClassName="max-w-lg"
      >
        <form onSubmit={(e) => void handleSavePolicy(e)} className="space-y-4">
          <Input
            label="Policy name"
            required
            placeholder="e.g. Daily Meal Cap"
            value={formState.name}
            onChange={(e) =>
              setFormState((prev) => ({ ...prev, name: e.target.value }))
            }
          />

          <div>
            <label
              htmlFor="policy-type"
              className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1.5"
            >
              Policy type
            </label>
            <select
              id="policy-type"
              value={formState.type}
              onChange={(e) =>
                setFormState((prev) => ({
                  ...prev,
                  type: e.target.value as PolicyType,
                }))
              }
              className="h-10 w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <option value="total_limit">Total receipt limit</option>
              <option value="meal_limit">Meals limit</option>
              <option value="category_limit">Category limit</option>
              <option value="restricted_category">Restricted category</option>
            </select>
          </div>

          {showCategorySelect && (
            <div>
              <label
                htmlFor="policy-category"
                className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1.5"
              >
                Category
              </label>
              <select
                id="policy-category"
                value={formState.category}
                onChange={(e) =>
                  setFormState((prev) => ({ ...prev, category: e.target.value }))
                }
                className="h-10 w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              >
                {RECEIPT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          )}

          {showLimitInput && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                label="Limit amount"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="500.00"
                value={formState.limit_amount}
                onChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    limit_amount: e.target.value,
                  }))
                }
              />

              <div>
                <label
                  htmlFor="policy-currency"
                  className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1.5"
                >
                  Currency
                </label>
                <select
                  id="policy-currency"
                  value={formState.currency}
                  onChange={(e) =>
                    setFormState((prev) => ({
                      ...prev,
                      currency: e.target.value,
                    }))
                  }
                  className="h-10 w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                >
                  {SUPPORTED_CURRENCIES.map((cur) => (
                    <option key={cur.code} value={cur.code}>
                      {cur.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-sm text-[var(--color-text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={formState.is_active}
              onChange={(e) =>
                setFormState((prev) => ({
                  ...prev,
                  is_active: e.target.checked,
                }))
              }
              className="h-4 w-4 rounded border-[var(--color-border)] accent-[var(--color-accent)]"
            />
            Policy is active
          </label>

          {formError && (
            <p
              role="alert"
              className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
            >
              {formError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={() => setFormOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmitting}>
              {editingPolicy ? 'Save changes' : 'Create policy'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => !isDeleting && setDeleteTarget(null)}
        title="Delete policy?"
        description={
          deleteTarget
            ? `Are you sure you want to delete "${deleteTarget.name}"? Receipts will no longer be checked against this rule.`
            : undefined
        }
        maxWidthClassName="max-w-md"
        footer={
          <>
            <Button
              variant="outline"
              disabled={isDeleting}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              isLoading={isDeleting}
              onClick={() => void handleDeletePolicy()}
            >
              Delete policy
            </Button>
          </>
        }
      >
        <p className="text-sm text-[var(--color-text-secondary)]">
          This removes the rule permanently. Existing receipts and extracted data are not affected.
        </p>
      </Dialog>
    </div>
  );
}
