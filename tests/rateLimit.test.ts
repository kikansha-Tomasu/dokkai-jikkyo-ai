import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../server/rateLimit.ts';

describe('RateLimiter', () => {
  it('allows requests up to the configured limit, then reports retry time', () => {
    let now = 0;
    const limiter = new RateLimiter({ '/api/chat': { limit: 2, windowMs: 1000 } }, () => now);

    expect(limiter.check('/api/chat', 'ip-1')).toMatchObject({ allowed: true, remaining: 1 });
    expect(limiter.check('/api/chat', 'ip-1')).toMatchObject({ allowed: true, remaining: 0 });
    const blocked = limiter.check('/api/chat', 'ip-1');
    expect(blocked).toMatchObject({ allowed: false, remaining: 0, retryAfterSec: 1 });
  });

  it('separates clients and frees slots after the window', () => {
    let now = 0;
    const limiter = new RateLimiter({ '/api/analyze': { limit: 1, windowMs: 1000 } }, () => now);

    expect(limiter.check('/api/analyze', 'a').allowed).toBe(true);
    expect(limiter.check('/api/analyze', 'a').allowed).toBe(false);
    expect(limiter.check('/api/analyze', 'b').allowed).toBe(true);

    now = 1001;
    expect(limiter.check('/api/analyze', 'a').allowed).toBe(true);
  });

  it('uses a fixed window rather than a rolling one', () => {
    let now = 999;
    const limiter = new RateLimiter({ '/api/chat': { limit: 1, windowMs: 1000 } }, () => now);

    expect(limiter.check('/api/chat', 'a').allowed).toBe(true);
    expect(limiter.check('/api/chat', 'a')).toMatchObject({ allowed: false, retryAfterSec: 1 });

    now = 1000;
    expect(limiter.check('/api/chat', 'a')).toMatchObject({ allowed: true, remaining: 0 });
  });

  it('does not limit routes without a rule', () => {
    const limiter = new RateLimiter({});
    expect(limiter.check('/api/health', 'a')).toMatchObject({ allowed: true, limit: 0 });
  });

  it('prunes expired buckets so distinct clients do not grow the map forever', () => {
    let now = 0;
    const limiter = new RateLimiter({ '/api/chat': { limit: 1, windowMs: 1000 } }, () => now);
    for (let i = 0; i < 500; i += 1) {
      now = i * 100;
      limiter.check('/api/chat', `ip-${i}`);
    }
    // At most one window worth of clients (~10) can still be live.
    expect(limiter.size).toBeLessThan(20);
  });

  it('enforces maxEntries cap under an in-window burst of distinct clients', () => {
    const limiter = new RateLimiter({ '/api/chat': { limit: 1, windowMs: 60_000 } }, () => 0, 50);
    for (let i = 0; i < 200; i += 1) {
      limiter.check('/api/chat', `burst-${i}`);
    }
    expect(limiter.size).toBeLessThanOrEqual(50);
  });
});
