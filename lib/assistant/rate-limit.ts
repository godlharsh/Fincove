const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 15;

const requestLogByUser = new Map<string, number[]>();

export function checkAssistantRateLimit(
  userId: string,
  nowMs: number = Date.now()
): { allowed: true; remaining: number } | { allowed: false; retryAfterSeconds: number } {
  const cutoff = nowMs - WINDOW_MS;
  const recent = (requestLogByUser.get(userId) ?? []).filter((ts) => ts > cutoff);

  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    const oldest = recent[0] ?? nowMs;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + WINDOW_MS - nowMs) / 1000)
    );
    requestLogByUser.set(userId, recent);
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(nowMs);
  requestLogByUser.set(userId, recent);
  return {
    allowed: true,
    remaining: MAX_REQUESTS_PER_WINDOW - recent.length,
  };
}
