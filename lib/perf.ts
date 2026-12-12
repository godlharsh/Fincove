export function perfEnabled(): boolean {
  return process.env.FINCOVE_PERF_LOG === '1';
}

export async function withPerfLog<T>(
  label: string,
  fn: () => Promise<T>
): Promise<T> {
  if (!perfEnabled()) {
    return fn();
  }
  const start = performance.now();
  try {
    return await fn();
  } finally {
    const ms = (performance.now() - start).toFixed(1);
    console.info(`[PERF] ${label}: ${ms}ms`);
  }
}

export function logPerfMs(label: string, startMs: number): void {
  if (!perfEnabled()) return;
  const ms = (performance.now() - startMs).toFixed(1);
  console.info(`[PERF] ${label}: ${ms}ms`);
}
