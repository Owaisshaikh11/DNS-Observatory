/**
 * Characterization fixtures for the Express API
 * (app/server/app.ts, extracted from index.js in Phase 0 and converted
 * to TypeScript in Phase 4 #23), pinned against the unconverted
 * behavior recorded in Phase -1 (#14). Imports run against the
 * compiled artifact in app/server-dist/ (spec #14 Q8) — the same
 * files production executes.
 *
 * Network seams are mocked (iterativeTrace / benchmarkResolvers are
 * injected fakes); validation, error strings, caching and the cache-hit
 * trace shape run the real route code against the real DnsCache.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';

import createApp from '../../app/server-dist/server/app.js';
import dnsCache from '../../app/server-dist/server/lib/dns-cache.js';

const silentLogger = pino({ level: 'silent' });

const A_ANSWER = {
  name: 'example.com',
  typeNum: 1,
  typeName: 'A',
  class: 1,
  ttl: 60,
  value: '93.184.216.34',
};

function fakeTrace(overrides = {}) {
  return {
    domain: 'example.com',
    recordType: 'A',
    status: 'NOERROR',
    answers: [A_ANSWER],
    hops: [],
    ...overrides,
  };
}

let server;
let baseUrl;
let iterativeTrace;
let benchmarkResolvers;

async function startApp(options = {}) {
  iterativeTrace = vi.fn(async () => fakeTrace());
  benchmarkResolvers = vi.fn(async () => ({
    domain: 'example.com',
    results: [{ resolver: 'cloudflare', status: 'NOERROR', answers: [A_ANSWER] }],
  }));
  const app = createApp({ iterativeTrace, benchmarkResolvers, dnsCache, logger: silentLogger, ...options });
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

async function postJson(path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function send(method, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

beforeEach(async () => {
  dnsCache.clear();
  await startApp();
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('POST /api/dns/trace validation', () => {
  it('rejects missing/empty/non-string domains with the contract message', async () => {
    for (const body of [{}, { domain: '' }, { domain: '   ' }, { domain: 123 }]) {
      const { status, body: resBody } = await postJson('/api/dns/trace', body);
      expect(status).toBe(400);
      expect(resBody).toEqual({ error: 'domain is required and must be a non-empty string' });
    }
    expect(iterativeTrace).not.toHaveBeenCalled();
  });

  it('rejects invalid domain characters, quoting the raw input', async () => {
    const { status, body } = await postJson('/api/dns/trace', { domain: 'google!.com' });
    expect(status).toBe(400);
    expect(body).toEqual({ error: '"google!.com" is not a valid domain name' });
    expect(iterativeTrace).not.toHaveBeenCalled();
  });

  it('rejects unknown record types listing the allowed set', async () => {
    const { status, body } = await postJson('/api/dns/trace', { domain: 'google.com', type: 'UNKNOWN' });
    expect(status).toBe(400);
    expect(body).toEqual({
      error: 'Invalid type "UNKNOWN". Allowed: A, AAAA, MX, TXT, NS, CNAME, SOA, PTR, SRV, ALL',
    });
  });
});

describe('POST /api/dns/trace', () => {
  it('cleans domain/type/resolver, masks the client IP and returns the trace', async () => {
    iterativeTrace.mockResolvedValueOnce(fakeTrace({ recordType: 'AAAA' }));
    const { status, body } = await postJson('/api/dns/trace', {
      domain: ' EXAMPLE.com. ',
      type: 'aaaa',
      resolver: '8.8.8.8',
    });
    expect(status).toBe(200);
    expect(body.recordType).toBe('AAAA');
    expect(iterativeTrace).toHaveBeenCalledWith('example.com', 'AAAA', '8.8.8.8', '127.0.0.1');
  });

  it('defaults the resolver to 1.1.1.1 when the supplied resolver is not an IP', async () => {
    await postJson('/api/dns/trace', { domain: 'example.com', resolver: 'not-an-ip' });
    expect(iterativeTrace).toHaveBeenCalledWith('example.com', 'A', '1.1.1.1', '127.0.0.1');
    await postJson('/api/dns/trace', { domain: 'example.com', resolver: 42 });
    expect(iterativeTrace).toHaveBeenLastCalledWith('example.com', 'A', '1.1.1.1', '127.0.0.1');
  });

  it('returns 500 {error: message} when the trace throws', async () => {
    iterativeTrace.mockRejectedValueOnce(new Error('socket boom'));
    const { status, body } = await postJson('/api/dns/trace', { domain: 'example.com' });
    expect(status).toBe(500);
    expect(body).toEqual({ error: 'socket boom' });
  });

  it('caches NOERROR answers and negative-caches NXDOMAIN results', async () => {
    await postJson('/api/dns/trace', { domain: 'example.com', type: 'A' });
    let entries = dnsCache.getAllActive();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ domain: 'example.com', type: 'A', status: 'NOERROR' });
    expect(entries[0].answers[0].value).toBe('93.184.216.34');

    dnsCache.clear();
    iterativeTrace.mockResolvedValueOnce(fakeTrace({ status: 'NXDOMAIN', answers: [] }));
    await postJson('/api/dns/trace', { domain: 'nope.example.com', type: 'A' });
    entries = dnsCache.getAllActive();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ domain: 'nope.example.com', status: 'NXDOMAIN', answers: [] });
  });
});

describe('POST /api/dns/trace cache hits (bypassCache:false)', () => {
  it('serves the 2-hop cache-hit shape without calling the network seam', async () => {
    dnsCache.set('example.com', 'A', [A_ANSWER], 'NOERROR');
    const { status, body } = await postJson('/api/dns/trace', {
      domain: 'example.com',
      type: 'A',
      bypassCache: false,
    });
    expect(status).toBe(200);
    expect(iterativeTrace).not.toHaveBeenCalled();
    expect(body).toMatchObject({
      domain: 'example.com',
      recordType: 'A',
      status: 'NOERROR',
      totalLatency: 0,
      dnssecPresent: false,
      cnameChain: [],
      authZone: null,
      hopCount: 2,
      isCacheHit: true,
    });
    expect(body.answers).toEqual([A_ANSWER]);
    expect(body.hops).toHaveLength(2);
    expect(body.hops[0]).toMatchObject({ id: 'client-0', step: 1, type: 'CLIENT', ip: '127.0.0.1' });
    expect(body.hops[1]).toMatchObject({ id: 'local-0', step: 1, type: 'LOCAL', latencyMs: 0 });
    expect(body.hops[1].description).toBe('Resolved instantly from Virtual Cache. No external queries were made.');
    expect(body.edges).toEqual([
      { step: 1, from: 'client-0', to: 'local-0', label: 'Query (A) — example.com', type: 'query' },
      { step: 2, from: 'local-0', to: 'client-0', label: 'Response (A) — 93.184.216.34', type: 'answer' },
    ]);
    expect(body.hops[1].response.answers[0].value).toBe('93.184.216.34');
    expect(body.hops[1].parallelQueries[0]).toMatchObject({ type: 'A', latencyMs: 0, rcode: 'NOERROR', resolvedOverTcp: false });
  });

  it('serves negative NXDOMAIN cache hits with the negative-caching description', async () => {
    dnsCache.set('nope.example.com', 'A', [], 'NXDOMAIN');
    const { status, body } = await postJson('/api/dns/trace', {
      domain: 'nope.example.com',
      bypassCache: false,
    });
    expect(status).toBe(200);
    expect(body.status).toBe('NXDOMAIN');
    expect(body.answers).toEqual([]);
    expect(body.hops[1].description).toBe(
      'Resolved instantly from Virtual Cache: Target domain does not exist (Negative Caching NXDOMAIN).'
    );
    expect(body.edges[1].label).toBe('Response — NXDOMAIN');
    expect(body.hops[1].response.rcode).toBe('NXDOMAIN');
  });

  it('bypasses the cache by default (bypassCache defaults to true)', async () => {
    dnsCache.set('example.com', 'A', [A_ANSWER], 'NOERROR');
    const { body } = await postJson('/api/dns/trace', { domain: 'example.com' });
    expect(iterativeTrace).toHaveBeenCalledTimes(1);
    expect(body.isCacheHit).toBeUndefined();
  });
});

describe('cache endpoints', () => {
  it('GET /api/dns/cache lists active entries; empty cache is []', async () => {
    await expect(send('GET', '/api/dns/cache')).resolves.toMatchObject({ status: 200, body: [] });
    dnsCache.set('example.com', 'A', [A_ANSWER], 'NOERROR');
    const { status, body } = await send('GET', '/api/dns/cache');
    expect(status).toBe(200);
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ domain: 'example.com', type: 'A', status: 'NOERROR' });
  });

  it('DELETE /api/dns/cache requires domain+type and reports success', async () => {
    await expect(send('DELETE', '/api/dns/cache', {})).resolves.toMatchObject({
      status: 400,
      body: { error: 'domain and type are required' },
    });
    await expect(send('DELETE', '/api/dns/cache', { domain: 'example.com' })).resolves.toMatchObject({ status: 400 });

    dnsCache.set('example.com', 'A', [A_ANSWER], 'NOERROR');
    await expect(send('DELETE', '/api/dns/cache', { domain: 'example.com', type: 'A' })).resolves.toMatchObject({
      status: 200,
      body: { success: true },
    });
    await expect(send('DELETE', '/api/dns/cache', { domain: 'example.com', type: 'A' })).resolves.toMatchObject({
      status: 200,
      body: { success: false },
    });
  });

  it('POST /api/dns/cache/clear flushes everything', async () => {
    dnsCache.set('example.com', 'A', [A_ANSWER], 'NOERROR');
    await expect(postJson('/api/dns/cache/clear')).resolves.toMatchObject({ status: 200, body: { success: true } });
    expect(dnsCache.getAllActive()).toEqual([]);
  });
});

describe('POST /api/dns/benchmark', () => {
  it('returns the benchmark result for a cleaned domain/type', async () => {
    const { status, body } = await postJson('/api/dns/benchmark', { domain: 'EXAMPLE.com.', type: 'mx' });
    expect(status).toBe(200);
    expect(body.domain).toBe('example.com');
    expect(benchmarkResolvers).toHaveBeenCalledWith('example.com', 'MX');
  });

  it('shares the trace validation contract', async () => {
    await expect(postJson('/api/dns/benchmark', { domain: '' })).resolves.toMatchObject({
      status: 400,
      body: { error: 'domain is required and must be a non-empty string' },
    });
    await expect(postJson('/api/dns/benchmark', { domain: 'google!.com' })).resolves.toMatchObject({
      status: 400,
      body: { error: '"google!.com" is not a valid domain name' },
    });
    await expect(postJson('/api/dns/benchmark', { domain: 'google.com', type: 'NOPE' })).resolves.toMatchObject({
      status: 400,
      body: { error: 'Invalid type "NOPE". Allowed: A, AAAA, MX, TXT, NS, CNAME, SOA, PTR, SRV, ALL' },
    });
    expect(benchmarkResolvers).not.toHaveBeenCalled();
  });

  it('returns 500 {error: message} when the benchmark throws', async () => {
    benchmarkResolvers.mockRejectedValueOnce(new Error('benchmark boom'));
    await expect(postJson('/api/dns/benchmark', { domain: 'example.com' })).resolves.toMatchObject({
      status: 500,
      body: { error: 'benchmark boom' },
    });
  });
});

describe('catch-all and rate limiting', () => {
  it('404s unknown /api/* routes with the contract body', async () => {
    await expect(send('GET', '/api/does-not-exist')).resolves.toMatchObject({
      status: 404,
      body: { error: 'API route not found' },
    });
    await expect(postJson('/api/dns/nope', {})).resolves.toMatchObject({
      status: 404,
      body: { error: 'API route not found' },
    });
  });

  it('429s after the configured request budget with the contract message', async () => {
    await new Promise((resolve) => server.close(resolve));
    await startApp({ rateLimit: { max: 2, windowMs: 15 * 60 * 1000 } });
    expect((await postJson('/api/dns/cache/clear')).status).toBe(200);
    expect((await postJson('/api/dns/cache/clear')).status).toBe(200);
    const third = await postJson('/api/dns/cache/clear');
    expect(third.status).toBe(429);
    expect(third.body).toEqual({ error: 'Too many requests from this IP, please try again after 15 minutes' });
  });
});

describe('production static serving (NODE_ENV=production)', () => {
  it('serves the frontend dist at / and the SPA fallback, with the /api 404 still winning', async () => {
    // The compiled app serves the frontend build from app/dist
    // (resolved relative to app/server-dist/server/app.js). On a
    // clean checkout the frontend build has not run yet at test
    // time (`npm run verify` builds after tests), so seed a
    // minimal index.html fixture only when one is missing, and
    // remove exactly what this test created afterwards.
    const testsDir = path.dirname(fileURLToPath(import.meta.url));
    const distDir = path.join(testsDir, '../../app/dist');
    const indexPath = path.join(distDir, 'index.html');
    const distDirExisted = existsSync(distDir);
    const indexExisted = existsSync(indexPath);
    if (!indexExisted) {
      mkdirSync(distDir, { recursive: true });
      writeFileSync(indexPath, '<!doctype html><html><body><div id="root"></div></body></html>');
    }

    const savedNodeEnv = process.env.NODE_ENV;
    try {
      await new Promise((resolve) => server.close(resolve));
      process.env.NODE_ENV = 'production';
      await startApp();

      const root = await fetch(`${baseUrl}/`);
      expect(root.status).toBe(200);
      expect(await root.text()).toContain('id="root"');

      const spa = await fetch(`${baseUrl}/trace`);
      expect(spa.status).toBe(200);
      expect(await spa.text()).toContain('id="root"');

      await expect(send('GET', '/api/does-not-exist')).resolves.toMatchObject({
        status: 404,
        body: { error: 'API route not found' },
      });
    } finally {
      if (savedNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = savedNodeEnv;
      }
      if (!indexExisted) {
        rmSync(indexPath, { force: true });
        if (!distDirExisted) rmSync(distDir, { recursive: true, force: true });
      }
    }
  });
});
