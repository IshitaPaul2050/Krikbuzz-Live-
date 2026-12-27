export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * In-memory sliding-window rate limiter (default: 5 messages per 10 seconds per user).
 */
export class SlidingWindowRateLimiter {
  private readonly timestampsByKey = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now()
  ) {}

  consume(key: string): RateLimitDecision {
    const currentTime = this.now();
    const cutoff = currentTime - this.windowMs;
    const existing = this.timestampsByKey.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0];
      const retryAfterMs = Math.max(1, oldest + this.windowMs - currentTime);
      this.timestampsByKey.set(key, active);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(currentTime);
    this.timestampsByKey.set(key, active);

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterSeconds: 0,
    };
  }

  reset(key?: string): void {
    if (key) {
      this.timestampsByKey.delete(key);
      return;
    }
    this.timestampsByKey.clear();
  }
}
