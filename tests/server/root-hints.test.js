/**
 * Characterization fixtures for app/server/root-hints.js, pinned
 * against unconverted behavior per spec #14 Q32. The root-server
 * list is deployment data, not logic: the entries must survive the
 * TypeScript conversion byte-for-byte at the value level.
 */
import { describe, it, expect } from 'vitest';

import ROOT_SERVERS from '../../app/server/root-hints.js';

describe('ROOT_SERVERS', () => {
  it('contains exactly the 13 IANA root servers', () => {
    expect(ROOT_SERVERS).toHaveLength(13);
    expect(ROOT_SERVERS[0]).toEqual({
      name: 'a.root-servers.net',
      ipv4: '198.41.0.4',
      operator: 'Verisign, Inc.',
      location: 'Dulles, VA, US',
    });
    expect(ROOT_SERVERS[12]).toEqual({
      name: 'm.root-servers.net',
      ipv4: '202.12.27.33',
      operator: 'WIDE Project',
      location: 'Tokyo, JP',
    });
  });

  it('gives every entry exactly {name, ipv4, operator, location} string fields', () => {
    for (const server of ROOT_SERVERS) {
      expect(Object.keys(server).sort()).toEqual([
        'ipv4',
        'location',
        'name',
        'operator',
      ]);
      for (const value of Object.values(server)) {
        expect(typeof value).toBe('string');
        expect(value.length).toBeGreaterThan(0);
      }
    }
  });

  it('has unique names and ipv4 addresses', () => {
    expect(new Set(ROOT_SERVERS.map((s) => s.name)).size).toBe(13);
    expect(new Set(ROOT_SERVERS.map((s) => s.ipv4)).size).toBe(13);
  });
});
