/**
 * Characterization fixtures for the compiled dns-cache (app/server/lib/dns-cache.ts
 * -> app/server-dist/server/lib/dns-cache.js, spec #14 Q8; singleton),
 * pinned against unconverted behavior per spec #14 Q32.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import dnsCache from '../../app/server-dist/server/lib/dns-cache.js';

const answer = (overrides = {}) => ({
  name: 'google.com',
  typeNum: 1,
  typeName: 'A',
  class: 1,
  ttl: 60,
  value: '142.250.80.46',
  ...overrides,
});

describe('DnsCache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T00:00:00.000Z'));
    dnsCache.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('normalizes domain/type keys (case, surrounding space, trailing dot)', () => {
    dnsCache.set('google.com', 'A', [answer()]);
    expect(dnsCache.get('GOOGLE.COM.', 'a')?.answers).toHaveLength(1);
    expect(dnsCache.get(' google.com ', ' A ')?.status).toBe('NOERROR');
  });

  it('decrements answer TTLs by elapsed whole seconds on get', () => {
    dnsCache.set('google.com', 'A', [answer({ ttl: 60 })]);
    vi.setSystemTime(new Date('2026-12-13T00:00:10.500Z'));
    expect(dnsCache.get('google.com', 'A')?.answers[0].ttl).toBe(50);
  });

  it('floors small TTLs at a 5 second cache lifetime', () => {
    dnsCache.set('google.com', 'A', [answer({ ttl: 2 })]);
    const [entry] = dnsCache.getAllActive();
    expect(entry.originalTtl).toBe(5);
    expect(entry.ttlRemaining).toBe(5);
  });

  it('uses the minimum positive answer TTL as the cache lifetime', () => {
    dnsCache.set('google.com', 'A', [answer({ ttl: 300 }), answer({ ttl: 45, value: '142.250.80.47' })]);
    expect(dnsCache.getAllActive()[0].originalTtl).toBe(45);
  });

  it('defaults to 60s for empty-answer and NXDOMAIN entries', () => {
    dnsCache.set('google.com', 'A', [], 'NOERROR');
    dnsCache.set('nope.example.com', 'A', [], 'NXDOMAIN');
    const entries = dnsCache.getAllActive();
    expect(entries.map((e) => e.originalTtl)).toEqual([60, 60]);
    expect(dnsCache.get('nope.example.com', 'A')).toEqual({ answers: [], status: 'NXDOMAIN' });
  });

  it('evicts expired entries lazily on get and getAllActive', () => {
    dnsCache.set('google.com', 'A', [answer({ ttl: 10 })]);
    vi.setSystemTime(new Date('2026-12-13T00:00:11.000Z'));
    expect(dnsCache.get('google.com', 'A')).toBeNull();
    expect(dnsCache.getAllActive()).toEqual([]);
  });

  it('clamps decremented TTLs at zero instead of going negative', () => {
    dnsCache.set('google.com', 'A', [answer({ ttl: 60 }), answer({ ttl: 0, value: '142.250.80.47' })]);
    vi.setSystemTime(new Date('2026-12-13T00:00:30.000Z'));
    const got = dnsCache.get('google.com', 'A');
    expect(got?.answers.map((a) => a.ttl)).toEqual([30, 0]);
  });

  it('delete returns whether an entry existed; clear empties the cache', () => {
    dnsCache.set('google.com', 'A', [answer()]);
    expect(dnsCache.delete('google.com', 'A')).toBe(true);
    expect(dnsCache.delete('google.com', 'A')).toBe(false);
    dnsCache.set('google.com', 'A', [answer()]);
    dnsCache.clear();
    expect(dnsCache.getAllActive()).toEqual([]);
  });

  it('evicts the least-recently-used entry beyond 500 entries', () => {
    for (let i = 0; i < 500; i++) {
      dnsCache.set(`d${i}.example.com`, 'A', [answer({ ttl: 3600 })]);
    }
    // Touch d0 so it is no longer the LRU candidate.
    expect(dnsCache.get('d0.example.com', 'A')).not.toBeNull();
    dnsCache.set('d500.example.com', 'A', [answer({ ttl: 3600 })]);
    expect(dnsCache.get('d1.example.com', 'A')).toBeNull();
    expect(dnsCache.get('d0.example.com', 'A')).not.toBeNull();
    expect(dnsCache.getAllActive()).toHaveLength(500);
  });

  it('getAllActive projects {domain,type,answers,originalTtl,ttlRemaining,status}', () => {
    dnsCache.set('google.com', 'A', [answer({ ttl: 60 })]);
    vi.setSystemTime(new Date('2026-12-13T00:00:15.000Z'));
    const [entry] = dnsCache.getAllActive();
    expect(entry.domain).toBe('google.com');
    expect(entry.type).toBe('A');
    expect(entry.originalTtl).toBe(60);
    expect(entry.ttlRemaining).toBe(45);
    expect(entry.status).toBe('NOERROR');
    expect(entry.answers[0].ttl).toBe(45);
    expect(typeof entry.expiresAt).toBe('number');
  });
});
