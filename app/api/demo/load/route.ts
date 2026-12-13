import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { processReceiptExtraction } from '@/lib/ai/process-receipt';
import {
  checkDemoEligibility,
  listSampleFiles,
  loadSampleFileBytes,
  uploadAndInsertSampleReceipt,
} from '@/lib/demo';
import type { Receipt } from '@/types/database';

const DEMO_RATE_WINDOW_MS = 60_000;
const DEMO_MAX_CALLS = 5;
const demoCallsByUser = new Map<string, number[]>();

function checkDemoRateLimit(userId: string): boolean {
  const now = Date.now();
  const recent = (demoCallsByUser.get(userId) ?? []).filter(
    (ts) => ts > now - DEMO_RATE_WINDOW_MS
  );
  if (recent.length >= DEMO_MAX_CALLS) {
    demoCallsByUser.set(userId, recent);
    return false;
  }
  recent.push(now);
  demoCallsByUser.set(userId, recent);
  return true;
}

const MAX_CONCURRENT_DEMO_SCANS = 2;

export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!checkDemoRateLimit(user.id)) {
      return NextResponse.json(
        { error: 'Please wait a moment before trying sample receipts again.' },
        { status: 429 }
      );
    }

    const eligibility = await checkDemoEligibility(supabase, user.id);
    if (eligibility.error) {
      return NextResponse.json({ error: eligibility.error }, { status: 500 });
    }
    if (!eligibility.allowed) {
      return NextResponse.json(
        {
          error:
            'Sample receipts have already been loaded for this account. Remove demo data in Settings first if you want to load them again.',
        },
        { status: 409 }
      );
    }

    const samples = await listSampleFiles();
    if (samples.length === 0) {
      return NextResponse.json(
        { error: 'No sample receipts were found in public/samples/.' },
        { status: 404 }
      );
    }

    const origin = new URL(request.url).origin;
    const encoder = new TextEncoder();

    const stream = new ReadableStream({
      async start(controller) {
        const writeEvent = (payload: Record<string, unknown>) => {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        };

        try {
          writeEvent({
            type: 'init',
            samples: samples.map((s) => ({
              fileName: s.fileName,
              label: s.label,
              sizeBytes: s.sizeBytes,
            })),
          });

          const uploadedReceipts: Array<{
            fileName: string;
            receipt: Receipt;
            bytes: Buffer;
          }> = [];
          let failedCount = 0;

          // Upload & insert sequentially so created_at order stays deterministic for duplicate detection
          for (const sample of samples) {
            writeEvent({
              type: 'progress',
              fileName: sample.fileName,
              status: 'uploading',
              receiptId: null,
              error: null,
            });

            try {
              const bytes = await loadSampleFileBytes(sample.fileName, {
                origin,
              });
              const insertRes = await uploadAndInsertSampleReceipt(supabase, {
                userId: user.id,
                sample,
                bytes,
              });

              if (!insertRes.ok) {
                failedCount += 1;
                writeEvent({
                  type: 'progress',
                  fileName: sample.fileName,
                  status: 'failed',
                  receiptId: null,
                  error: insertRes.error,
                });
                continue;
              }

              uploadedReceipts.push({
                fileName: sample.fileName,
                receipt: insertRes.receipt,
                bytes,
              });
              writeEvent({
                type: 'progress',
                fileName: sample.fileName,
                status: 'scanning',
                receiptId: insertRes.receipt.id,
                error: null,
              });
            } catch (err) {
              failedCount += 1;
              writeEvent({
                type: 'progress',
                fileName: sample.fileName,
                status: 'failed',
                receiptId: null,
                error:
                  err instanceof Error
                    ? err.message
                    : 'Could not load sample file.',
              });
            }
          }

          // Extract up to 2 samples concurrently through the real Gemini + validation + FX pipeline
          let readyCount = 0;
          let cursor = 0;

          const worker = async () => {
            while (cursor < uploadedReceipts.length) {
              const idx = cursor;
              cursor += 1;
              const entry = uploadedReceipts[idx];
              if (!entry) continue;

              const extractionResult = await processReceiptExtraction(
                supabase,
                entry.receipt,
                user.id,
                { prefetchedBuffer: entry.bytes }
              );

              if (extractionResult.ok) {
                readyCount += 1;
                writeEvent({
                  type: 'progress',
                  fileName: entry.fileName,
                  status: 'ready_for_review',
                  receiptId: entry.receipt.id,
                  error: null,
                });
              } else {
                failedCount += 1;
                writeEvent({
                  type: 'progress',
                  fileName: entry.fileName,
                  status: 'failed',
                  receiptId: entry.receipt.id,
                  error: extractionResult.error,
                });
              }
            }
          };

          await Promise.all(
            Array.from(
              {
                length: Math.min(
                  MAX_CONCURRENT_DEMO_SCANS,
                  uploadedReceipts.length
                ),
              },
              () => worker()
            )
          );

          revalidatePath('/');
          revalidatePath('/receipts');
          revalidatePath('/upload');
          revalidatePath('/review');
          revalidatePath('/analytics');
          revalidatePath('/policies');
          revalidatePath('/reports');
          revalidatePath('/settings');

          writeEvent({
            type: 'done',
            totalCount: samples.length,
            readyCount,
            failedCount,
          });
        } catch (err) {
          writeEvent({
            type: 'error',
            error:
              err instanceof Error
                ? err.message
                : 'Sample loading interrupted.',
          });
        } finally {
          controller.close();
        }
      },
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to load sample receipts.',
      },
      { status: 500 }
    );
  }
}
