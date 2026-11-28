export type RateLimitRule = { limit: number; windowMs: number };

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
};

const UNLIMITED: RateLimitResult = {
  allowed: true,
  limit: 0,
  remaining: 0,
  retryAfterSec: 0,
};

type Bucket = { windowStart: number; windowMs: number; count: number };

/**
 * Small in-memory fixed-window limiter. Suitable for a single local/private
 * process; public multi-instance deployments still need an edge limiter.
 */
const DEFAULT_MAX_ENTRIES = 10_000;
const PRUNE_INTERVAL_MS = 10_000;

export class RateLimiter {
  private readonly hits = new Map<string, Bucket>();
  private lastPrunedAt = 0;

  constructor(
    private readonly rules: Readonly<Record<string, RateLimitRule>>,
    private readonly now: () => number = Date.now,
    private readonly maxEntries: number = DEFAULT_MAX_ENTRIES,
  ) {}

  check(route: string, key: string): RateLimitResult {
    const rule = this.rules[route];
    if (!rule) return UNLIMITED;

    const current = this.now();
    const pruneInterval = Math.min(PRUNE_INTERVAL_MS, rule.windowMs);
    if (current - this.lastPrunedAt >= pruneInterval || this.hits.size >= this.maxEntries) {
      this.prune(current);
      this.lastPrunedAt = current;
    }

    const bucketKey = `${route}:${key}`;
    const windowStart = Math.floor(current / rule.windowMs) * rule.windowMs;
    const existing = this.hits.get(bucketKey);
    const bucket: Bucket =
      existing && existing.windowStart === windowStart && existing.windowMs === rule.windowMs
        ? existing
        : { windowStart, windowMs: rule.windowMs, count: 0 };

    const allowed = bucket.count < rule.limit;
    if (allowed) bucket.count += 1;
    // Refresh insertion order for oldest-entry eviction when capped
    if (existing) this.hits.delete(bucketKey);
    if (this.hits.size >= this.maxEntries) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey !== undefined) this.hits.delete(oldestKey);
    }
    this.hits.set(bucketKey, bucket);

    return {
      allowed,
      limit: rule.limit,
      remaining: Math.max(0, rule.limit - bucket.count),
      retryAfterSec: allowed
        ? 0
        : Math.max(1, Math.ceil((windowStart + rule.windowMs - current) / 1000)),
    };
  }

  /** Live bucket count; useful for detecting unbounded growth under load. */
  get size(): number {
    return this.hits.size;
  }

  reset(): void {
    this.hits.clear();
  }

  private prune(current: number): void {
    for (const [key, bucket] of this.hits) {
      if (bucket.windowStart + bucket.windowMs <= current) this.hits.delete(key);
    }
  }
}
