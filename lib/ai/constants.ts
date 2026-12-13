export const STALE_PROCESSING_THRESHOLD_MS = 3 * 60 * 1000;

export function getStaleProcessingCutoffIso(nowMs = Date.now()): string {
  return new Date(nowMs - STALE_PROCESSING_THRESHOLD_MS).toISOString();
}

export function isProcessingReceiptStale(
  updatedAt: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!updatedAt) return true;
  const parsed = Date.parse(updatedAt);
  if (!Number.isFinite(parsed)) return true;
  return nowMs - parsed >= STALE_PROCESSING_THRESHOLD_MS;
}

/**
 * Extract a positive retry delay in whole seconds (1..120) from Gemini / HTTP 429 errors.
 */
export function parseGeminiRetryDelaySeconds(err: unknown): number | null {
  if (!err) return null;

  const candidates: string[] = [];

  if (typeof err === 'object') {
    const record = err as Record<string, unknown>;
    const headers = record.headers as
      | { get?: (name: string) => string | null }
      | Record<string, string | undefined>
      | undefined;

    if (headers) {
      const headerVal =
        typeof (headers as { get?: unknown }).get === 'function'
          ? (headers as { get: (n: string) => string | null }).get('retry-after')
          : (headers as Record<string, string | undefined>)['retry-after'];
      if (typeof headerVal === 'string' && headerVal.trim()) {
        const numeric = Number(headerVal.trim());
        if (Number.isFinite(numeric) && numeric > 0) {
          return Math.min(120, Math.max(1, Math.ceil(numeric)));
        }
        const dateMs = Date.parse(headerVal.trim());
        if (Number.isFinite(dateMs)) {
          const deltaSec = Math.ceil((dateMs - Date.now()) / 1000);
          if (deltaSec > 0) {
            return Math.min(120, Math.max(1, deltaSec));
          }
        }
      }
    }

    if (typeof record.message === 'string') {
      candidates.push(record.message);
    }
    if (record.error && typeof record.error === 'object') {
      try {
        candidates.push(JSON.stringify(record.error));
      } catch {
        // Ignore non-serializable details
      }
    }
  } else if (typeof err === 'string') {
    candidates.push(err);
  }

  for (const text of candidates) {
    // e.g. "retryDelay":"34s" or "retryDelay": "34.5s"
    const jsonDelay = text.match(/["']retryDelay["']\s*:\s*["']([\d.]+)s["']/i);
    if (jsonDelay?.[1]) {
      const parsed = Number(jsonDelay[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.min(120, Math.max(1, Math.ceil(parsed)));
      }
    }

    // e.g. "Please retry in 34.56789s." or "retry after 12 seconds"
    const proseDelay = text.match(
      /retry\s+(?:in|after)\s+([\d.]+)\s*(?:s|sec|secs|second|seconds)\b/i
    );
    if (proseDelay?.[1]) {
      const parsed = Number(proseDelay[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.min(120, Math.max(1, Math.ceil(parsed)));
      }
    }
  }

  return null;
}
