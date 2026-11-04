/** Fixed-window in-memory rate limiter. Good enough for a single process; use Redis/KV when scaling out. */
export class RateLimiter {
  private hits = new Map<string, { count: number; reset: number }>();

  constructor(private limit: number, private windowMs: number) {}

  /** Returns seconds to wait if limited, or 0 if allowed. */
  check(key: string, now = Date.now()): number {
    const entry = this.hits.get(key);
    if (!entry || entry.reset <= now) {
      this.hits.set(key, { count: 1, reset: now + this.windowMs });
      if (this.hits.size > 10_000) this.sweep(now);
      return 0;
    }
    entry.count++;
    return entry.count > this.limit ? Math.ceil((entry.reset - now) / 1000) : 0;
  }

  private sweep(now: number) {
    for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
  }
}
