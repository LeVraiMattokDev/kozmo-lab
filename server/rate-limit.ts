/**
 * Fixed-window in-memory rate limiter. Good enough for a single process; use Redis/KV when scaling out.
 *
 * Keys are client IPs. They live only in this process's memory for the length of the window
 * (expired keys are dropped on the first request after their window ends), are never
 * persisted, never logged, and vanish on restart.
 */
export class RateLimiter {
  private hits = new Map<string, { count: number; reset: number }>();
  private nextSweep = 0;

  constructor(private limit: number, private windowMs: number) {}

  /** Returns seconds to wait if limited, or 0 if allowed. */
  check(key: string, now = Date.now()): number {
    // Forget expired keys at least once per window, so IPs are not kept longer than needed.
    if (now >= this.nextSweep || this.hits.size > 10_000) {
      this.sweep(now);
      this.nextSweep = now + this.windowMs;
    }
    const entry = this.hits.get(key);
    if (!entry || entry.reset <= now) {
      this.hits.set(key, { count: 1, reset: now + this.windowMs });
      return 0;
    }
    entry.count++;
    return entry.count > this.limit ? Math.ceil((entry.reset - now) / 1000) : 0;
  }

  /** Number of keys currently held (for tests). */
  get size() {
    return this.hits.size;
  }

  private sweep(now: number) {
    for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
  }
}
