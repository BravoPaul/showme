export function createRateLimiter({ windowMs = 15 * 60 * 1000, maxAttempts = 10 } = {}) {
  const buckets = new Map();

  function pruneExpired(now) {
    for (const [key, entry] of buckets.entries()) {
      const active = entry.timestamps.filter((ts) => now - ts < windowMs);
      if (active.length === 0) {
        buckets.delete(key);
      } else {
        entry.timestamps = active;
      }
    }
  }

  return {
    check(key) {
      const now = Date.now();
      if (buckets.size > 500) {
        pruneExpired(now);
      }
      const entry = buckets.get(key);
      if (!entry) return { allowed: true, remaining: maxAttempts, retryAfterSec: 0 };

      const active = entry.timestamps.filter((ts) => now - ts < windowMs);
      if (active.length === 0) {
        buckets.delete(key);
        return { allowed: true, remaining: maxAttempts, retryAfterSec: 0 };
      }
      entry.timestamps = active;
      if (active.length >= maxAttempts) {
        const oldest = active[0];
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
        return { allowed: false, remaining: 0, retryAfterSec };
      }
      return {
        allowed: true,
        remaining: Math.max(0, maxAttempts - active.length),
        retryAfterSec: 0,
      };
    },

    recordFailure(key) {
      const now = Date.now();
      const entry = buckets.get(key) || { timestamps: [] };
      entry.timestamps = entry.timestamps.filter((ts) => now - ts < windowMs);
      entry.timestamps.push(now);
      buckets.set(key, entry);
      if (buckets.size > 1000) {
        pruneExpired(now);
      }
    },

    reset(key) {
      buckets.delete(key);
    },
  };
}
