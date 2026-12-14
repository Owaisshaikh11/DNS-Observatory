/**
 * Characterization fixtures for the compiled root-hints
 * (app/server/root-hints.ts -> app/server-dist/server/root-hints.js), pinned
 * against unconverted behavior per spec #14 Q32. The root-server
 * list is deployment data, not logic: the entries must survive the
 * TypeScript conversion byte-for-byte at the value level.
 */
import { describe, it, expect } from 'vitest';

import ROOT_SERVERS from '../../app/server-dist/server/root-hints.js';

describe('ROOT_SERVERS', () => {
  it('contains exactly the 13 IANA root servers, verbatim', () => {
    expect(ROOT_SERVERS).toEqual([
      { name: 'a.root-servers.net', ipv4: '198.41.0.4', operator: 'Verisign, Inc.', location: 'Dulles, VA, US' },
      { name: 'b.root-servers.net', ipv4: '170.247.170.2', operator: 'USC-ISI', location: 'Los Angeles, CA, US' },
      { name: 'c.root-servers.net', ipv4: '192.33.4.12', operator: 'Cogent Communications', location: 'Herndon, VA, US' },
      { name: 'd.root-servers.net', ipv4: '199.7.91.13', operator: 'University of Maryland', location: 'College Park, MD, US' },
      { name: 'e.root-servers.net', ipv4: '192.203.230.10', operator: 'NASA Ames Research Center', location: 'Mountain View, CA, US' },
      { name: 'f.root-servers.net', ipv4: '192.5.5.241', operator: 'Internet Systems Consortium (ISC)', location: 'Palo Alto, CA, US' },
      { name: 'g.root-servers.net', ipv4: '192.112.36.4', operator: 'US Department of Defense (DISA)', location: 'Columbus, OH, US' },
      { name: 'h.root-servers.net', ipv4: '198.97.190.53', operator: 'US Army Research Lab', location: 'Aberdeen, MD, US' },
      { name: 'i.root-servers.net', ipv4: '192.36.148.17', operator: 'Netnod', location: 'Stockholm, SE' },
      { name: 'j.root-servers.net', ipv4: '192.58.128.30', operator: 'Verisign, Inc.', location: 'Dulles, VA, US' },
      { name: 'k.root-servers.net', ipv4: '193.0.14.129', operator: 'RIPE NCC', location: 'Amsterdam, NL' },
      { name: 'l.root-servers.net', ipv4: '199.7.83.42', operator: 'ICANN', location: 'Los Angeles, CA, US' },
      { name: 'm.root-servers.net', ipv4: '202.12.27.33', operator: 'WIDE Project', location: 'Tokyo, JP' },
    ]);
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
