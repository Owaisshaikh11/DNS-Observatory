/**
 * dns-cache — in-memory cache engine for DNS Observatory resolvers.
 *
 * Respects DNS TTL records, supports negative caching of
 * NXDOMAINs, and handles normalized domain/type key matching.
 * Entries are capped at 500 with LRU eviction; `get` refreshes an
 * entry's recency. The module exports a singleton instance.
 */
import type { ResourceRecord } from "../../shared/contracts";

/** One stored cache entry (absolute expiry + original TTL kept for projections). */
interface CacheEntry {
  answers: ResourceRecord[];
  originalTtl: number;
  expiresAt: number;
  cachedAt: number;
  status: string;
}

/** Result of a successful `get`: answers with TTLs decremented by elapsed time. */
interface CacheGetResult {
  answers: ResourceRecord[];
  status: string;
}

/** Projection of one active entry, as served by GET /api/dns/cache. */
interface ActiveCacheEntry {
  domain: string;
  type: string;
  answers: ResourceRecord[];
  originalTtl: number;
  expiresAt: number;
  ttlRemaining: number;
  status: string;
}

const MAX_CACHE_ENTRIES = 500;

/** Copies answers with TTLs decremented by the elapsed whole seconds, clamped at zero. */
function withDecrementedTtls(answers: ResourceRecord[], elapsedSec: number): ResourceRecord[] {
  return answers.map(ans => ({ ...ans, ttl: Math.max(0, ans.ttl - elapsedSec) }));
}

class DnsCache {
  private readonly cache = new Map<string, CacheEntry>();

  /**
   * Builds a normalized cache key, e.g. "GOOGLE.COM" + "A" ->
   * "google.com:A". Non-string inputs are coerced exactly as the
   * JS original coerced them (`String(value || '')` etc.).
   */
  private _buildKey(domain: unknown, type: unknown): string {
    const cleanDomain = String(domain || '').trim().toLowerCase().replace(/\.$/, '');
    const cleanType = String(type || 'A').toUpperCase().trim();
    return `${cleanDomain}:${cleanType}`;
  }

  /**
   * Retrieves active cached answers. Evicts the key lazily if expired.
   * Returns `{ answers, status }` with TTLs decremented by the elapsed
   * whole seconds (clamped at zero), or null on a miss/expiry.
   */
  get(domain: unknown, type: unknown): CacheGetResult | null {
    const key = this._buildKey(domain, type);
    const entry = this.cache.get(key);

    if (!entry) return null;

    const now = Date.now();
    if (now >= entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }

    // Refresh position for LRU
    this.cache.delete(key);
    this.cache.set(key, entry);

    const timeElapsedSec = Math.floor((now - entry.cachedAt) / 1000);

    return {
      answers: withDecrementedTtls(entry.answers, timeElapsedSec),
      status: entry.status || 'NOERROR'
    };
  }

  /**
   * Caches a resolved DNS query. The absolute expiration uses the
   * minimum positive answer TTL (60s default for negative/empty
   * results, floored at 5s), capped at MAX_CACHE_ENTRIES entries
   * with least-recently-used eviction.
   */
  set(domain: unknown, type: unknown, answers: ResourceRecord[] = [], status: string = 'NOERROR'): void {
    const key = this._buildKey(domain, type);

    // Calculate minimum TTL in seconds
    let originalTtl = 60; // 60s default for negative caching or empty answers

    if (status === 'NOERROR' && Array.isArray(answers) && answers.length > 0) {
      const ttls = answers
        .map(a => typeof a.ttl === 'number' ? a.ttl : 0)
        .filter(ttl => ttl > 0);
      if (ttls.length > 0) {
        originalTtl = Math.min(...ttls);
      }
    }

    // Ensure we have a sensible lower bound for visibility (minimum 5s)
    if (originalTtl < 5) {
      originalTtl = 5;
    }

    // LRU Eviction: Limit size to 500 entries
    if (!this.cache.has(key) && this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }

    const expiresAt = Date.now() + originalTtl * 1000;

    this.cache.set(key, {
      answers,
      originalTtl,
      expiresAt,
      cachedAt: Date.now(),
      status
    });
  }

  /** Manually evicts a single record. Returns true if an entry existed. */
  delete(domain: unknown, type: unknown): boolean {
    const key = this._buildKey(domain, type);
    return this.cache.delete(key);
  }

  /** Flushes the entire cache. */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Returns a list of all active (unexpired) cache entries with
   * recalculated TTLs, evicting expired entries lazily.
   */
  getAllActive(): ActiveCacheEntry[] {
    const now = Date.now();
    const active: ActiveCacheEntry[] = [];

    for (const [key, entry] of this.cache.entries()) {
      if (now >= entry.expiresAt) {
        this.cache.delete(key);
      } else {
        const [domain = '', type = ''] = key.split(':');
        const timeElapsedSec = Math.floor((now - entry.cachedAt) / 1000);
        const adjustedAnswers = withDecrementedTtls(entry.answers, timeElapsedSec);
        active.push({
          domain,
          type,
          answers: adjustedAnswers,
          originalTtl: entry.originalTtl,
          expiresAt: entry.expiresAt,
          ttlRemaining: Math.max(0, Math.ceil((entry.expiresAt - now) / 1000)),
          status: entry.status || 'NOERROR'
        });
      }
    }

    return active;
  }
}

// Export singleton instance
const dnsCache = new DnsCache();
export = dnsCache;
