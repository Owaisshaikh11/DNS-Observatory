/**
 * Characterization fixtures for app/src/utils/layoutMath.ts
 * (cleanOrg, formatLabelLines, calculateNodePositions; converted
 * from layoutMath.js in Phase 5, #24), pinned against unconverted
 * behavior (#14 Q32). Expected coordinates/strings are literals derived
 * from the documented layout constants, not recomputed layout code.
 *
 * Seam: the three exported functions.
 */
import { describe, it, expect } from 'vitest';

import {
  cleanOrg,
  formatLabelLines,
  calculateNodePositions,
} from '../../app/src/utils/layoutMath';

describe('cleanOrg', () => {
  it('returns empty string for falsy input', () => {
    expect(cleanOrg('')).toBe('');
    expect(cleanOrg(null)).toBe('');
    expect(cleanOrg(undefined)).toBe('');
  });

  it('strips a leading AS number and common corporate suffixes', () => {
    expect(cleanOrg('AS15169 Google LLC')).toBe('Google');
    expect(cleanOrg('AS13335 Cloudflare, Inc.')).toBe('Cloudflare');
    expect(cleanOrg('Example Corporation')).toBe('Example');
    expect(cleanOrg('Example Ltd.')).toBe('Example');
    expect(cleanOrg('AS12345 ')).toBe('');
  });

  it('leaves orgs without an AS prefix or suffix untouched (and trimmed)', () => {
    expect(cleanOrg('Google')).toBe('Google');
    expect(cleanOrg('  Google  ')).toBe('Google');
    // The AS-strip regex is case-sensitive (photographed).
    expect(cleanOrg('as12345 Foo')).toBe('as12345 Foo');
  });
});

describe('formatLabelLines', () => {
  it('returns [] for falsy labels', () => {
    expect(formatLabelLines('')).toEqual([]);
    expect(formatLabelLines(null)).toEqual([]);
    expect(formatLabelLines(undefined)).toEqual([]);
  });

  it('returns the label as one line when there is no em-dash delimiter', () => {
    expect(formatLabelLines('Plain label')).toEqual(['Plain label']);
  });

  it('splits title/details on the first " — " and drops later parts', () => {
    expect(formatLabelLines('Root Server — a.root-servers.net')).toEqual([
      'Root Server',
      'a.root-servers.net',
    ]);
    // Only parts[0] and parts[1] are used (photographed wart).
    expect(formatLabelLines('A — B — C')).toEqual(['A', 'B']);
  });

  it('splits parenthesised details into a third line', () => {
    expect(formatLabelLines('Root Server — a.root-servers.net (192.5.5.241)')).toEqual([
      'Root Server',
      'a.root-servers.net',
      '(192.5.5.241)',
    ]);
    expect(formatLabelLines('T — main (sub) trailing')).toEqual(['T', 'main', '(sub) trailing']);
  });
});

const hop = (id, type) => ({ id, type });

describe('calculateNodePositions', () => {
  it('returns empty layout for null/undefined/empty hops', () => {
    expect(calculateNodePositions({ hops: null, isCacheHit: false })).toEqual({
      calculatedNodes: [],
      segments: [],
    });
    expect(calculateNodePositions({ hops: undefined, isCacheHit: false })).toEqual({
      calculatedNodes: [],
      segments: [],
    });
    expect(calculateNodePositions({ hops: [], isCacheHit: false })).toEqual({
      calculatedNodes: [],
      segments: [],
    });
  });

  it('lays out CLIENT/LOCAL/ROOT at the fixed segment columns', () => {
    const hops = [hop('c', 'CLIENT'), hop('l', 'LOCAL'), hop('r', 'ROOT')];
    const { calculatedNodes, segments } = calculateNodePositions({ hops, isCacheHit: false });
    expect(segments).toEqual([hops]);
    expect(calculatedNodes).toEqual([
      { id: 'c', type: 'CLIENT', treeX: 30, treeY: 218, isPlaceholder: false },
      { id: 'l', type: 'LOCAL', treeX: 450, treeY: 218, isPlaceholder: false },
      { id: 'r', type: 'ROOT', treeX: 890, treeY: 218, isPlaceholder: false },
    ]);
  });

  it('skips nameserver hops on a cache hit but keeps CLIENT/LOCAL', () => {
    const hops = [hop('c', 'CLIENT'), hop('l', 'LOCAL'), hop('r', 'ROOT')];
    const { calculatedNodes } = calculateNodePositions({ hops, isCacheHit: true });
    expect(calculatedNodes.map((n) => n.id)).toEqual(['c', 'l']);
  });

  it('stacks 2 nameservers at y 148/288 and 3 at y 78/218/358', () => {
    const two = calculateNodePositions({
      hops: [hop('r', 'ROOT'), hop('t', 'TLD')],
      isCacheHit: false,
    });
    expect(two.calculatedNodes.map((n) => n.treeY)).toEqual([148, 288]);

    const three = calculateNodePositions({
      hops: [hop('r', 'ROOT'), hop('t', 'TLD'), hop('a', 'AUTH')],
      isCacheHit: false,
    });
    expect(three.calculatedNodes.map((n) => n.treeY)).toEqual([78, 218, 358]);
    expect(three.calculatedNodes.every((n) => n.treeX === 890)).toBe(true);
  });

  it('interpolates more than 3 nameservers evenly between y 30 and 406', () => {
    const hops = [hop('1', 'ROOT'), hop('2', 'TLD'), hop('3', 'AUTH'), hop('4', 'AUTH')];
    const { calculatedNodes } = calculateNodePositions({ hops, isCacheHit: false });
    expect(calculatedNodes[0].treeY).toBe(30);
    expect(calculatedNodes[1].treeY).toBeCloseTo(30 + 376 / 3);
    expect(calculatedNodes[2].treeY).toBeCloseTo(30 + (2 * 376) / 3);
    expect(calculatedNodes[3].treeY).toBe(406);
  });

  it('ends a segment at CNAME_REDIRECT and offsets the next segment', () => {
    const hops = [
      hop('c1', 'CLIENT'),
      hop('cn', 'CNAME_REDIRECT'),
      hop('c2', 'CLIENT'),
      hop('l2', 'LOCAL'),
    ];
    const { calculatedNodes, segments } = calculateNodePositions({ hops, isCacheHit: false });
    expect(segments.map((s) => s.length)).toEqual([2, 2]);
    // CNAME node sits at segmentStartX + 1180; second CLIENT at
    // 1 * (1400 + 180) + 30 = 1610.
    expect(calculatedNodes.find((n) => n.id === 'cn')).toMatchObject({
      treeX: 1210,
      treeY: 218,
    });
    expect(calculatedNodes.find((n) => n.id === 'c2')).toMatchObject({ treeX: 1610, treeY: 218 });
    expect(calculatedNodes.find((n) => n.id === 'l2')).toMatchObject({ treeX: 2030, treeY: 218 });
  });

  it('honours custom segWidth/gap/paddingX for segment starts', () => {
    const hops = [hop('cn', 'CNAME_REDIRECT'), hop('c2', 'CLIENT')];
    const { calculatedNodes } = calculateNodePositions({
      hops,
      isCacheHit: false,
      segWidth: 1000,
      gap: 100,
      paddingX: 10,
    });
    expect(calculatedNodes.find((n) => n.id === 'cn').treeX).toBe(1190);
    expect(calculatedNodes.find((n) => n.id === 'c2').treeX).toBe(1110);
  });

  it('does not emit a trailing empty segment after a final CNAME_REDIRECT', () => {
    const hops = [hop('c', 'CLIENT'), hop('cn', 'CNAME_REDIRECT')];
    const { segments } = calculateNodePositions({ hops, isCacheHit: false });
    expect(segments).toHaveLength(1);
  });
});
