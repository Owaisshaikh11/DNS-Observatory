/**
 * Characterization fixtures for the compiled geoip-service
 * (app/server/geoip-service.ts -> app/server-dist/server/geoip-service.js),
 * pinned against unconverted behavior per spec #14 Q32.
 *
 * Seams: the public `lookupGeoIp(ip)` interface only. Network and
 * database boundaries are mocked from their real contracts:
 * `fetch` (ip-api.com JSON) and `maxmind.open` (Reader.get). No
 * live network or real MMDB file is ever touched.
 *
 * Note on the maxmind mock: geoip-service.js loads maxmind through
 * Node's CJS require(), which Vitest's ESM mock registry cannot
 * intercept (verified empirically in this suite's development). The
 * fake is therefore seeded into require.cache before the service
 * module is imported; `open` dispatches City/ASN readers by path,
 * mirroring the real module's contract.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The compiled service resolves its MMDBs beside itself
// (app/server-dist/server/data/geoip, Phase 4 #23) and only calls
// maxmind.open when the files exist. `open` is mocked below, so
// empty placeholder files satisfy the existsSync check without a
// network download — keeping this suite deterministic on a clean
// checkout (the old postinstall download used to mask this).
const geoipDataDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../app/server-dist/server/data/geoip',
);
mkdirSync(geoipDataDir, { recursive: true });
for (const file of ['GeoLite2-City.mmdb', 'GeoLite2-ASN.mmdb']) {
  const filePath = path.join(geoipDataDir, file);
  if (!existsSync(filePath)) writeFileSync(filePath, '');
}

const mocks = {
  cityGet: vi.fn(() => null),
  asnGet: vi.fn(() => null),
};

const nodeRequire = createRequire(import.meta.url);
const maxmindPath = nodeRequire.resolve('maxmind');
nodeRequire.cache[maxmindPath] = {
  id: maxmindPath,
  filename: maxmindPath,
  loaded: true,
  exports: {
    open: vi.fn(async (filepath) =>
      filepath.includes('City')
        ? { get: mocks.cityGet }
        : { get: mocks.asnGet },
    ),
  },
};

const { lookupGeoIp } = await import('../../app/server-dist/server/geoip-service.js');

const UNKNOWN_RESULT = {
  flag: '🌐',
  org: 'Unknown',
  country: 'Unknown',
  city: null,
  countryCode: null,
  isp: null,
};

let ipCounter = 0;
// Unique public IPs keep the module-level LRU cache from leaking
// state between tests (the cache tests below opt in explicitly).
function uniquePublicIp() {
  ipCounter += 1;
  const hi = Math.floor(ipCounter / 200);
  const lo = ipCounter % 200;
  return `198.${50 + hi}.${lo}.7`;
}

function stubFetchOk(payload) {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => payload,
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cityGet.mockReturnValue(null);
  mocks.asnGet.mockReturnValue(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('lookupGeoIp input handling', () => {
  it('returns the Unknown shape for invalid IPs without any network call', async () => {
    const fetchMock = stubFetchOk({});
    for (const bad of ['', 'not-an-ip', '999.1.1.1', 'google.com']) {
      await expect(lookupGeoIp(bad)).resolves.toEqual(UNKNOWN_RESULT);
    }
    await expect(lookupGeoIp(undefined)).resolves.toEqual(UNKNOWN_RESULT);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns loopback placeholders locally for 127.x and ::1', async () => {
    const fetchMock = stubFetchOk({});
    const expected = {
      flag: '🖥️',
      org: 'Local DNS Server',
      country: 'Local',
      city: null,
      countryCode: null,
      isp: null,
    };
    await expect(lookupGeoIp('127.0.0.1')).resolves.toEqual(expected);
    await expect(lookupGeoIp('127.5.0.9')).resolves.toEqual(expected);
    await expect(lookupGeoIp('::1')).resolves.toEqual(expected);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns Private Network placeholders for RFC1918/link-local/multicast ranges', async () => {
    const fetchMock = stubFetchOk({});
    const privates = [
      '10.0.0.5',
      '192.168.1.1',
      '172.16.0.1',
      '172.31.255.1',
      '169.254.1.1',
      '224.0.0.1',
      '0.0.0.0',
    ];
    for (const ip of privates) {
      const result = await lookupGeoIp(ip);
      expect(result).toEqual({
        flag: '🌐',
        org: 'Private Network',
        country: 'Local',
        city: null,
        countryCode: null,
        isp: null,
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('treats 172.15.x and 172.32.x as public (outside 172.16-31)', async () => {
    const fetchMock = stubFetchOk({
      status: 'success',
      country: 'United States',
      countryCode: 'US',
      city: null,
      isp: null,
      org: null,
    });
    await lookupGeoIp('172.15.0.1');
    await lookupGeoIp('172.32.0.1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('lookupGeoIp ip-api.com path', () => {
  it('maps a successful ip-api response, including the flag emoji', async () => {
    const ip = uniquePublicIp();
    const fetchMock = stubFetchOk({
      status: 'success',
      country: 'United States',
      countryCode: 'US',
      city: 'Mountain View',
      isp: 'Google LLC',
      org: 'Google LLC',
    });
    await expect(lookupGeoIp(ip)).resolves.toEqual({
      flag: '🇺🇸',
      org: 'Google LLC',
      country: 'United States',
      city: 'Mountain View',
      countryCode: 'US',
      isp: 'Google LLC',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain(`http://ip-api.com/json/${ip}?fields=`);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('falls back to isp when org is absent, and nulls missing city', async () => {
    stubFetchOk({
      status: 'success',
      country: 'Canada',
      countryCode: 'CA',
      isp: 'Example ISP',
    });
    const result = await lookupGeoIp(uniquePublicIp());
    expect(result.org).toBe('Example ISP');
    expect(result.city).toBeNull();
    expect(result.flag).toBe('🇨🇦');
  });

  it('uses Unknown org/country and globe flag for sparse payloads', async () => {
    stubFetchOk({ status: 'success' });
    await expect(lookupGeoIp(uniquePublicIp())).resolves.toEqual(UNKNOWN_RESULT);
  });

  it('caches a successful ip-api result (one fetch for two lookups)', async () => {
    const ip = uniquePublicIp();
    const fetchMock = stubFetchOk({
      status: 'success',
      country: 'Germany',
      countryCode: 'DE',
      city: 'Berlin',
      isp: 'Deutsche Telekom',
      org: 'Deutsche Telekom',
    });
    const first = await lookupGeoIp(ip);
    const second = await lookupGeoIp(ip);
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('lookupGeoIp MMDB fallback path', () => {
  it('falls back to MMDB when ip-api returns HTTP error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) })),
    );
    mocks.cityGet.mockReturnValue({
      country: { iso_code: 'DE', names: { en: 'Germany' } },
      city: { names: { en: 'Berlin' } },
    });
    mocks.asnGet.mockReturnValue({
      autonomous_system_number: 3320,
      autonomous_system_organization: 'Deutsche Telekom AG',
    });
    await expect(lookupGeoIp(uniquePublicIp())).resolves.toEqual({
      flag: '🇩🇪',
      org: 'AS3320 Deutsche Telekom AG',
      country: 'Germany',
      city: 'Berlin',
      countryCode: 'DE',
      isp: 'AS3320 Deutsche Telekom AG',
    });
  });

  it('falls back to MMDB when ip-api reports status=fail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'fail', message: 'reserved range' }),
      })),
    );
    mocks.asnGet.mockReturnValue({
      autonomous_system_organization: 'Example ASN Org',
    });
    const result = await lookupGeoIp(uniquePublicIp());
    expect(result.org).toBe('Example ASN Org');
    expect(result.isp).toBe('Example ASN Org');
    expect(result.country).toBe('Unknown');
  });

  it('falls back to MMDB when fetch rejects (offline/timeout)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('fetch failed');
      }),
    );
    mocks.asnGet.mockReturnValue({ autonomous_system_number: 15169 });
    const result = await lookupGeoIp(uniquePublicIp());
    expect(result.org).toBe('AS15169');
    expect(result.isp).toBe('AS15169');
  });

  it('reports Unknown org with isp null when only city data exists', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    mocks.cityGet.mockReturnValue({
      country: { iso_code: 'JP', names: { en: 'Japan' } },
      city: { names: { en: 'Tokyo' } },
    });
    const result = await lookupGeoIp(uniquePublicIp());
    expect(result.org).toBe('Unknown');
    expect(result.isp).toBeNull();
    expect(result.city).toBe('Tokyo');
    expect(result.flag).toBe('🇯🇵');
  });

  it('returns the final Unknown fallback when ip-api and MMDB both miss, uncached', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('offline');
    });
    vi.stubGlobal('fetch', fetchMock);
    const ip = uniquePublicIp();
    await expect(lookupGeoIp(ip)).resolves.toEqual(UNKNOWN_RESULT);
    // The final fallback is not cached: a second lookup retries ip-api.
    await expect(lookupGeoIp(ip)).resolves.toEqual(UNKNOWN_RESULT);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('evicts the least-recently-used entry beyond 500 cached results', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('offline');
    });
    vi.stubGlobal('fetch', fetchMock);
    mocks.asnGet.mockReturnValue({ autonomous_system_organization: 'Org' });

    const ips = Array.from({ length: 501 }, () => uniquePublicIp());
    for (const ip of ips.slice(0, 500)) {
      await lookupGeoIp(ip);
    }
    expect(fetchMock).toHaveBeenCalledTimes(500);

    // Touching the oldest entry makes another entry the LRU victim.
    await lookupGeoIp(ips[0]);
    expect(fetchMock).toHaveBeenCalledTimes(500);

    await lookupGeoIp(ips[500]);
    expect(fetchMock).toHaveBeenCalledTimes(501);

    // ips[1] was evicted (fresh fetch); ips[0] survived (still cached).
    await lookupGeoIp(ips[1]);
    expect(fetchMock).toHaveBeenCalledTimes(502);
    await lookupGeoIp(ips[0]);
    expect(fetchMock).toHaveBeenCalledTimes(502);
  });

  it('caches MMDB fallback results', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('offline');
    });
    vi.stubGlobal('fetch', fetchMock);
    mocks.cityGet.mockReturnValue({
      country: { iso_code: 'FR', names: { en: 'France' } },
    });
    const ip = uniquePublicIp();
    await lookupGeoIp(ip);
    await lookupGeoIp(ip);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mocks.cityGet).toHaveBeenCalledTimes(1);
  });
});
