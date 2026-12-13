/**
 * Characterization fixtures for app/src/utils/pcapExporter.ts
 * (converted from pcapExporter.js in Phase 5, #24), pinned against
 * unconverted behavior per spec #14 Q32 (PCAP exporter output bytes
 * for fixture traces must stay byte-identical). All timestamps are
 * fixed; no randomness exists on these paths.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

import {
  hexToBytes,
  cleanIpAddress,
  parseIPv4,
  parseIPv6,
  calculateIpChecksum,
  buildEthernetPacket,
  generatePcapFile,
  exportHopPcap,
  exportTracePcap,
} from '../../app/src/utils/pcapExporter';

const QUERY_HEX =
  '1234 0100 0001 0000 0000 0000 06 676f6f676c65 03 636f6d 00 0001 0001';

const toHex = (bytes) => Buffer.from(bytes).toString('hex');

function stubDownload() {
  const anchor = { click: vi.fn() };
  let blob = null;
  vi.stubGlobal('document', {
    createElement: () => anchor,
    body: { appendChild: () => {}, removeChild: () => {} },
  });
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: (b) => {
      blob = b;
      return 'blob:fake';
    },
    revokeObjectURL: () => {},
  });
  return { anchor, getBlob: () => blob };
}

describe('hexToBytes / cleanIpAddress / parseIPv6 / calculateIpChecksum', () => {
  it('decodes space-separated hex and returns empty for empty/odd-length input', () => {
    expect([...hexToBytes('de ad be ef')]).toEqual([0xde, 0xad, 0xbe, 0xef]);
    expect(hexToBytes('').length).toBe(0);
    expect(hexToBytes(null).length).toBe(0);
    // Odd-length hex is dropped entirely (current quirk).
    expect(hexToBytes('abc').length).toBe(0);
  });

  it('strips brackets/ports from IPs', () => {
    expect(cleanIpAddress('[::1]:53')).toBe('::1');
    expect(cleanIpAddress('127.0.0.1:5354')).toBe('127.0.0.1');
    expect(cleanIpAddress('2001:db8::1')).toBe('2001:db8::1');
    expect(cleanIpAddress('')).toBe('127.0.0.1');
    expect(cleanIpAddress(null)).toBe('127.0.0.1');
  });

  it('falls back to ::1 for IPv6 with multiple "::" (current quirk)', () => {
    expect(toHex(parseIPv6('1::2::3'))).toBe('00000000000000000000000000000001');
    expect(toHex(parseIPv6('2001:db8::1'))).toBe('20010db8000000000000000000000001');
  });

  it('parses IPv4 strings (port stripped, missing octets zero-filled)', () => {
    expect([...parseIPv4('8.8.8.8')]).toEqual([8, 8, 8, 8]);
    expect([...parseIPv4('127.0.0.1:5354')]).toEqual([127, 0, 0, 1]);
    expect([...parseIPv4('1.2')]).toEqual([1, 2, 0, 0]);
    expect([...parseIPv4(null)]).toEqual([127, 0, 0, 1]);
    expect(cleanIpAddress('[::1]')).toBe('::1');
  });

  it('computes the IPv4 header checksum', () => {
    expect(calculateIpChecksum(new Uint8Array([0x00, 0x01, 0x00, 0x02]))).toBe(0xfffc);
  });
});

describe('buildEthernetPacket goldens', () => {
  it('builds the exact IPv4/UDP frame + pcap packet header for a fixed request', () => {
    const { pcapPacketHeader, fullPacket } = buildEthernetPacket({
      dnsBytes: hexToBytes(QUERY_HEX),
      isRequest: true,
      serverIpStr: '8.8.8.8',
      timestampMs: 1700000000123,
    });
    expect(fullPacket.length).toBe(70);
    expect(toHex(fullPacket)).toBe(
      '020000000002020000000001080045000038000000004011a899c0a8016408080808c35000350024000012340100000100000000000006676f6f676c6503636f6d0000010001'
    );
    // sec=1700000000, usec=123000, caplen=len=70 (all little-endian)
    expect(toHex(pcapPacketHeader)).toBe('00f15365' + '78e00100' + '46000000' + '46000000');
  });

  it('builds the exact IPv6/UDP frame for a fixed response', () => {
    const { fullPacket } = buildEthernetPacket({
      dnsBytes: hexToBytes(QUERY_HEX),
      isRequest: false,
      serverIpStr: '2001:4860:4860::8888',
      timestampMs: 1700000000123,
    });
    expect(fullPacket.length).toBe(90);
    expect(toHex(fullPacket)).toBe(
      '02000000000102000000000286dd600000000024114020014860486000000000000000008888000000000000000000000000000000010035c3500024000012340100000100000000000006676f6f676c6503636f6d0000010001'
    );
  });
});

describe('generatePcapFile golden', () => {
  it('writes the libpcap global header (magic a1b2c3d4 LE bytes, v2.4, snaplen 65535, linktype 1)', () => {
    const pkt = buildEthernetPacket({
      dnsBytes: hexToBytes(QUERY_HEX),
      isRequest: true,
      serverIpStr: '8.8.8.8',
      timestampMs: 1700000000123,
    });
    const file = generatePcapFile([pkt]);
    expect(file.length).toBe(110);
    expect(toHex(file)).toBe(
      'd4c3b2a1020004000000000000000000ffff00000100000000f1536578e001004600000046000000020000000002020000000001080045000038000000004011a899c0a8016408080808c35000350024000012340100000100000000000006676f6f676c6503636f6d0000010001'
    );
  });
});

describe('exportTracePcap (download path stubbed)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exports query+response packets, skipping CLIENT/CNAME_REDIRECT hops', async () => {
    const { anchor, getBlob } = stubDownload();
    const hops = [
      { type: 'CLIENT', step: 1 },
      { type: 'CNAME_REDIRECT', step: 2 },
      {
        type: 'ROOT', step: 3, ip: '192.112.36.4', port: 53,
        cumulativeMs: 100, latencyMs: 40,
        queryPacket: { rawHex: QUERY_HEX },
        response: { rawHex: QUERY_HEX, rcode: 'NOERROR' },
      },
    ];
    expect(exportTracePcap(hops, 1700000000000, 'google.com')).toBe(true);
    expect(anchor.download).toBe('trace_google.com.pcap');
    expect(anchor.click).toHaveBeenCalledTimes(1);
    const bytes = Buffer.from(await getBlob().arrayBuffer());
    expect(bytes.length).toBe(196);
    expect(bytes.toString('hex')).toBe(
      'd4c3b2a1020004000000000000000000ffff00000100000000f1536560ea00004600000046000000020000000002020000000001080045000038000000004011d434c0a80164c0702404c35000350024000012340100000100000000000006676f6f676c6503636f6d000001000100f15365a08601004600000046000000020000000001020000000002080045000038000000004011d434c0702404c0a801640035c3500024000012340100000100000000000006676f6f676c6503636f6d0000010001'
    );
  });

  it('returns false and downloads nothing when no hop has wire packets', () => {
    stubDownload();
    expect(exportTracePcap([], 1700000000000)).toBe(false);
    expect(exportTracePcap([{ type: 'CLIENT', step: 1 }], 1700000000000)).toBe(false);
  });

  it('exports parallel queries, skipping TIMEOUT responses', async () => {
    const { anchor, getBlob } = stubDownload();
    const hops = [
      {
        type: 'LOCAL', step: 2, ip: '8.8.8.8', port: 53, cumulativeMs: 120,
        parallelQueries: [
          {
            type: 'A', latencyMs: 30, rcode: 'NOERROR',
            queryPacket: { rawHex: QUERY_HEX }, responsePacket: { rawHex: QUERY_HEX },
          },
          {
            type: 'AAAA', latencyMs: 40, rcode: 'TIMEOUT',
            queryPacket: { rawHex: QUERY_HEX }, responsePacket: { rawHex: QUERY_HEX },
          },
        ],
      },
    ];
    expect(exportTracePcap(hops, 1700000000000, 'google.com')).toBe(true);
    expect(anchor.download).toBe('trace_google.com.pcap');
    const bytes = Buffer.from(await getBlob().arrayBuffer());
    expect(bytes.length).toBe(282);
    expect(bytes.toString('hex')).toBe(
      'd4c3b2a1020004000000000000000000ffff00000100000000f15365905f01004600000046000000020000000002020000000001080045000038000000004011a899c0a8016408080808c35000350024000012340100000100000000000006676f6f676c6503636f6d000001000100f15365c0d401004600000046000000020000000001020000000002080045000038000000004011a89908080808c0a801640035c3500024000012340100000100000000000006676f6f676c6503636f6d000001000100f15365803801004600000046000000020000000002020000000001080045000038000000004011a899c0a8016408080808c35100350024000012340100000100000000000006676f6f676c6503636f6d0000010001'
    );
  });

  it('exports UDP attempts sequentially (failed attempt emits query only)', async () => {
    const { getBlob } = stubDownload();
    const hops = [
      {
        type: 'ROOT', step: 3, ip: '192.112.36.4', port: 53, cumulativeMs: 200, latencyMs: 50,
        attempts: [
          {
            protocol: 'UDP', success: false, latencyMs: 20, error: 'timeout',
            queryPacket: { rawHex: QUERY_HEX },
          },
          {
            protocol: 'UDP', success: true, latencyMs: 30,
            queryPacket: { rawHex: QUERY_HEX }, responsePacket: { rawHex: QUERY_HEX },
          },
        ],
      },
    ];
    expect(exportTracePcap(hops, 1700000000000, 'google.com')).toBe(true);
    const bytes = Buffer.from(await getBlob().arrayBuffer());
    expect(bytes.length).toBe(282);
    expect(bytes.toString('hex')).toBe(
      'd4c3b2a1020004000000000000000000ffff00000100000000f15365d0fb01004600000046000000020000000002020000000001080045000038000000004011d434c0a80164c0702404c35000350024000012340100000100000000000006676f6f676c6503636f6d000001000100f1536580a903004600000046000000020000000002020000000001080045000038000000004011d434c0a80164c0702404c35a00350024000012340100000100000000000006676f6f676c6503636f6d000001000100f15365b01e04004600000046000000020000000001020000000002080045000038000000004011d434c0702404c0a801640035c35a0024000012340100000100000000000006676f6f676c6503636f6d0000010001'
    );
  });

  it('forwards a hop custom port into the UDP header (single-query path)', async () => {
    const { getBlob } = stubDownload();
    const hops = [
      {
        type: 'ROOT', step: 3, ip: '192.112.36.4', port: 5353,
        cumulativeMs: 100, latencyMs: 40,
        queryPacket: { rawHex: QUERY_HEX },
        response: { rawHex: QUERY_HEX, rcode: 'NOERROR' },
      },
    ];
    expect(exportTracePcap(hops, 1700000000000, 'google.com')).toBe(true);
    const bytes = Buffer.from(await getBlob().arrayBuffer());
    expect(bytes.length).toBe(196);
    // 5353 = 0x14e9 in the UDP destination/source port fields.
    expect(bytes.toString('hex')).toBe(
      'd4c3b2a1020004000000000000000000ffff00000100000000f1536560ea00004600000046000000020000000002020000000001080045000038000000004011d434c0a80164c0702404c35014e90024000012340100000100000000000006676f6f676c6503636f6d000001000100f15365a08601004600000046000000020000000001020000000002080045000038000000004011d434c0702404c0a8016414e9c3500024000012340100000100000000000006676f6f676c6503636f6d0000010001'
    );
  });
});

describe('exportHopPcap (download path stubbed)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const baseHop = {
    type: 'ROOT', step: 3, ip: '192.112.36.4', port: 53, cumulativeMs: 100, latencyMs: 40,
    queryPacket: { rawHex: QUERY_HEX },
    response: { rawHex: QUERY_HEX, rcode: 'NOERROR' },
  };

  it('exports a single-query UDP hop and sanitises the filename domain', async () => {
    const { anchor, getBlob } = stubDownload();
    const hop = { ...baseHop, queryDomain: 'exa mple!.com' };
    expect(exportHopPcap(hop, 1700000000000)).toBe(true);
    expect(anchor.download).toBe('hop_3_root_exa_mple_.com.pcap');
    const bytes = Buffer.from(await getBlob().arrayBuffer());
    expect(bytes.length).toBe(196);
    expect(bytes.toString('hex')).toBe(
      'd4c3b2a1020004000000000000000000ffff00000100000000f1536560ea00004600000046000000020000000002020000000001080045000038000000004011d434c0a80164c0702404c35300350024000012340100000100000000000006676f6f676c6503636f6d000001000100f15365a08601004600000046000000020000000001020000000002080045000038000000004011d434c0702404c0a801640035c3530024000012340100000100000000000006676f6f676c6503636f6d0000010001'
    );
  });

  it('exports a full TCP flow (SYN/SYN-ACK/ACK/data/FIN) for a TCP attempt', async () => {
    const { anchor, getBlob } = stubDownload();
    const hop = {
      ...baseHop,
      queryDomain: 'google.com',
      attempts: [
        {
          protocol: 'TCP', success: true, latencyMs: 50,
          queryPacket: { rawHex: QUERY_HEX }, responsePacket: { rawHex: QUERY_HEX },
        },
      ],
    };
    expect(exportHopPcap(hop, 1700000000000)).toBe(true);
    expect(anchor.download).toBe('hop_3_root_google.com.pcap');
    const bytes = Buffer.from(await getBlob().arrayBuffer());
    // 24-byte global header + 8 packets (6 empty TCP segments of
    // 16+54 bytes, query/response of 16+84 bytes with the 2-byte
    // TCP length prefix).
    expect(bytes.length).toBe(644);
    expect(bytes.toString('hex')).toBe(
      'd4c3b2a1020004000000000000000000ffff00000100000000f1536560ea00003600000036000000020000000002020000000001080045000028000000004006d44fc0a80164c0702404c3530035000003e8000000005002faf00000000000f1536548ee00003600000036000000020000000001020000000002080045000028000000004006d44fc0702404c0a801640035c353000007d0000003e95012faf00000000000f1536530f200003600000036000000020000000002020000000001080045000028000000004006d44fc0a80164c0702404c3530035000003e9000007d15010faf00000000000f15365e8fd00005400000054000000020000000002020000000001080045000046000000004006d431c0a80164c0702404c3530035000003e9000007d15018faf000000000001c12340100000100000000000006676f6f676c6503636f6d000001000100f15365f82401005400000054000000020000000001020000000002080045000046000000004006d431c0702404c0a801640035c353000007d1000004075018faf000000000001c12340100000100000000000006676f6f676c6503636f6d000001000100f15365803801003600000036000000020000000002020000000001080045000028000000004006d44fc0a80164c0702404c353003500000407000007ef5011faf00000000000f15365504001003600000036000000020000000001020000000002080045000028000000004006d44fc0702404c0a801640035c353000007ef000004085011faf00000000000f15365384401003600000036000000020000000002020000000001080045000028000000004006d44fc0a80164c0702404c353003500000408000007f05010faf000000000'
    );
  });

  it('exports SYN + RST-ACK only for a refused TCP attempt', async () => {
    const { getBlob } = stubDownload();
    const hop = {
      ...baseHop,
      queryDomain: 'exa mple!.com',
      attempts: [
        {
          protocol: 'TCP', success: false, latencyMs: 10,
          error: 'connect ECONNREFUSED 192.112.36.4:53',
          queryPacket: { rawHex: QUERY_HEX },
        },
      ],
    };
    expect(exportHopPcap(hop, 1700000000000)).toBe(true);
    const bytes = Buffer.from(await getBlob().arrayBuffer());
    expect(bytes.length).toBe(164);
    expect(bytes.toString('hex')).toBe(
      'd4c3b2a1020004000000000000000000ffff00000100000000f1536560ea00003600000036000000020000000002020000000001080045000028000000004006d44fc0a80164c0702404c3530035000003e8000000005002faf00000000000f1536548ee00003600000036000000020000000001020000000002080045000028000000004006d44fc0702404c0a801640035c353000007d0000003e95014faf000000000'
    );
  });

  it('exports the lone SYN for a timed-out TCP attempt', async () => {
    const { getBlob } = stubDownload();
    const hop = {
      ...baseHop,
      queryDomain: 'exa mple!.com',
      attempts: [
        {
          protocol: 'TCP', success: false, latencyMs: 10, error: 'Query timed out',
          queryPacket: { rawHex: QUERY_HEX },
        },
      ],
    };
    expect(exportHopPcap(hop, 1700000000000)).toBe(true);
    const bytes = Buffer.from(await getBlob().arrayBuffer());
    expect(bytes.length).toBe(94);
    expect(bytes.toString('hex')).toBe(
      'd4c3b2a1020004000000000000000000ffff00000100000000f1536560ea00003600000036000000020000000002020000000001080045000028000000004006d44fc0a80164c0702404c3530035000003e8000000005002faf000000000'
    );
  });

  it('returns false and downloads nothing when the hop has no wire packets', () => {
    const { anchor } = stubDownload();
    expect(exportHopPcap({ type: 'CLIENT', step: 1 }, 1700000000000)).toBe(false);
    expect(anchor.download).toBeUndefined();
  });
});
