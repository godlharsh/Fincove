'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Send,
  Loader2,
  MessageSquareText,
  Receipt as ReceiptIcon,
  ArrowRight,
  RefreshCw,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatCurrency, formatShortDate } from '@/lib/format';
import type {
  AssistantChatTurn,
  AssistantResponsePayload,
} from '@/lib/assistant/types';
import { cn } from '@/lib/cn';

const EXAMPLE_QUESTIONS = [
  'How much did we spend in total this year?',
  'Which merchant did I spend the most with?',
  'How much did we spend on Travel this month?',
  'Which receipts violate policy?',
] as const;

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  response?: AssistantResponsePayload;
}

export function AssistantClient() {
  const { currency } = useWorkspace();

  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [input, setInput] = React.useState('');
  const [isSending, setIsSending] = React.useState(false);
  const [failedPrompt, setFailedPrompt] = React.useState<{
    message: string;
    history: AssistantChatTurn[];
    error: string;
  } | null>(null);

  const endRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isSending, failedPrompt]);

  const sendPrompt = React.useCallback(
    async (
      questionText: string,
      overrideHistory?: AssistantChatTurn[],
      skipAppendUser = false
    ) => {
      const trimmed = questionText.trim();
      if (!trimmed || isSending) return;

      const history: AssistantChatTurn[] =
        overrideHistory ??
        messages.slice(-6).map((m) => ({
          role: m.role,
          content: m.content,
        }));

      setFailedPrompt(null);
      if (!skipAppendUser) {
        setMessages((prev) => [
          ...prev,
          { id: crypto.randomUUID(), role: 'user', content: trimmed },
        ]);
        setInput('');
      }
      setIsSending(true);

      try {
        const res = await fetch('/api/assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: trimmed,
            history,
          }),
        });

        const payload = (await res.json().catch(() => null)) as
          | (AssistantResponsePayload & { error?: string })
          | null;

        if (!res.ok || !payload?.answer_text) {
          throw new Error(
            payload?.error || 'Could not get an answer right now.'
          );
        }

        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            content: payload.answer_text,
            response: payload,
          },
        ]);
      } catch (err) {
        setFailedPrompt({
          message: trimmed,
          history,
          error:
            err instanceof Error
              ? err.message
              : 'Network failure while querying the assistant.',
        });
      } finally {
        setIsSending(false);
      }
    },
    [isSending, messages]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  const handleFillExample = (example: string) => {
    setInput(example);
    inputRef.current?.focus();
  };

  return (
    <div className="flex flex-col gap-5 max-w-4xl mx-auto">
      <PageHeader
        title="AI Assistant"
        description={`Ask questions about your spending in ${currency}. All totals are computed server-side from confirmed receipts.`}
        actions={
          messages.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setMessages([]);
                setFailedPrompt(null);
              }}
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            >
              Clear chat
            </Button>
          ) : undefined
        }
      />

      <Card className="flex flex-col min-h-[520px]">
        <CardContent className="flex-1 flex flex-col justify-between p-4 sm:p-6 gap-5">
          {messages.length === 0 && !isSending && !failedPrompt ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-4">
              <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface-muted)] text-[var(--color-accent)]">
                <MessageSquareText className="h-5 w-5" />
              </div>
              <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
                Ask about your confirmed expenses
              </h2>
              <p className="mt-1 max-w-md text-xs sm:text-sm text-[var(--color-text-muted)]">
                Answers only cite numbers computed from your confirmed receipts and active expense policies, with direct receipt links.
              </p>

              <div className="mt-6 w-full max-w-xl">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)] mb-2.5">
                  Example questions (click to fill)
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {EXAMPLE_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => handleFillExample(q)}
                      className="min-h-[42px] rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2.5 text-left text-xs font-medium text-[var(--color-text-primary)] hover:border-[var(--color-accent)] hover:bg-[var(--color-surface-muted)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] transition-colors cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 space-y-4 overflow-y-auto pr-1">
              {messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-[10px] bg-[var(--color-navy)] px-4 py-2.5 text-sm text-white">
                        {msg.content}
                      </div>
                    </div>
                  );
                }

                const payload = msg.response;
                const sources = payload?.sources ?? [];
                const visibleSources = sources.slice(0, 8);
                const filterHref = payload?.receipt_filter_query
                  ? `/receipts?${payload.receipt_filter_query}`
                  : sources.length > 0
                    ? `/receipts?ids=${sources
                        .slice(0, 25)
                        .map((s) => s.receipt_id)
                        .join(',')}`
                    : '/receipts';

                return (
                  <div key={msg.id} className="flex justify-start">
                    <div className="w-full max-w-[95%] rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/40 p-4 space-y-3">
                      <p className="text-sm leading-relaxed text-[var(--color-text-primary)] whitespace-pre-wrap">
                        {msg.content}
                      </p>

                      {payload?.figures && payload.figures.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {payload.figures.map((fig) => (
                            <div
                              key={`${fig.label}:${fig.value}`}
                              className="rounded-[6px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1 text-xs"
                            >
                              <span className="text-[var(--color-text-muted)]">
                                {fig.label}:{' '}
                              </span>
                              <span className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                                {fig.value}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {payload && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--color-border)] pt-2.5 text-[11px] text-[var(--color-text-muted)]">
                          <span>
                            <strong className="font-semibold text-[var(--color-text-secondary)]">
                              Based on:
                            </strong>{' '}
                            {payload.interpreted_range.label} · {payload.basis_note}
                          </span>
                          {payload.guard_fallback_used && (
                            <Badge variant="neutral">Server summary</Badge>
                          )}
                        </div>
                      )}

                      {visibleSources.length > 0 && (
                        <div className="space-y-2 border-t border-[var(--color-border)] pt-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
                              <ReceiptIcon className="h-3.5 w-3.5" />
                              Sources ({sources.length})
                            </span>
                            <Link
                              href={filterHref}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-accent)] hover:underline"
                            >
                              View all {sources.length} in Receipts
                              <ArrowRight className="h-3 w-3" />
                            </Link>
                          </div>
                          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {visibleSources.map((src) => (
                              <li key={src.receipt_id}>
                                <Link
                                  href={`/receipts/${src.receipt_id}/review`}
                                  className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-2 text-xs hover:border-[var(--color-accent)] transition-colors"
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <p className="font-medium text-[var(--color-text-primary)] truncate">
                                        {src.merchant ?? 'Receipt'}
                                      </p>
                                      {src.is_demo && (
                                        <Badge variant="neutral" className="text-[10px]">
                                          Demo
                                        </Badge>
                                      )}
                                    </div>
                                    <p className="text-[11px] text-[var(--color-text-muted)] truncate">
                                      {formatShortDate(src.date)} ·{' '}
                                      {src.category ?? 'Uncategorized'}
                                    </p>
                                  </div>
                                  <span className="shrink-0 font-semibold tabular-nums text-[var(--color-text-primary)]">
                                    {src.converted_amount !== null
                                      ? formatCurrency(
                                          src.converted_amount,
                                          src.target_currency
                                        )
                                      : '—'}
                                  </span>
                                </Link>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {isSending && (
                <div className="flex justify-start">
                  <div className="inline-flex items-center gap-2 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/60 px-4 py-2.5 text-xs text-[var(--color-text-secondary)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-accent)]" />
                    <span>Analyzing confirmed receipts…</span>
                  </div>
                </div>
              )}

              {failedPrompt && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs sm:text-sm text-[#991B1B]"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <AlertCircle className="h-4 w-4 shrink-0 text-[var(--color-danger)]" />
                    <span className="break-words">{failedPrompt.error}</span>
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void sendPrompt(
                        failedPrompt.message,
                        failedPrompt.history,
                        true
                      )
                    }
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  >
                    Retry
                  </Button>
                </div>
              )}

              <div ref={endRef} />
            </div>
          )}

          {/* Chat Input Form */}
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 border-t border-[var(--color-border)] pt-4"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about spending, categories, merchants, or policy violations…"
              aria-label="Ask the AI spending assistant"
              disabled={isSending}
              maxLength={1000}
              className={cn(
                'h-11 flex-1 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]',
                isSending && 'opacity-70'
              )}
            />
            <Button
              type="submit"
              variant="primary"
              disabled={!input.trim() || isSending}
              isLoading={isSending}
              className="h-11 px-4"
              leftIcon={
                isSending ? undefined : <Send className="h-4 w-4" />
              }
            >
              Send
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
