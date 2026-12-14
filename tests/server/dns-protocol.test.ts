/**
 * Characterization fixtures for the DNS wire protocol core
 * (app/server/lib/dns-writer + dns-parser), pinned against the
 * unconverted JavaScript behavior per spec #14 Q32 and carried
 * verbatim through the Phase 1 TypeScript conversion (#20): every
 * assertion below is unchanged, only the imports/helpers gained types.
 *
 * Fixed txIds everywhere: transaction IDs are exempt from byte-equality
 * in live traffic (#14 equivalence contract), but fixture packets must
 * be deterministic.
 */
import { describe, it, expect } from 'vitest';

import { buildDnsQuery, expandIPv6, writeDomainName, writeAnswer } from '../../app/server/lib/dns-writer';
import { parseDomainName, parseQuery, parseDnsResponse, createResponse } from '../../app/server/lib/dns-parser';
import type { WriteAnswerInput } from '../../app/server/lib/dns-writer';

describe('buildDnsQuery', () => {
  it('builds an iterative A query with EDNS0 OPT (DO bit) by default', () => {
    const buf = buildDnsQuery('google.com', 1, { txId: 0x1234 });
    // id=1234 flags=0000 qd=1 an=0 ns=0 ar=1 | google.com | type A class IN
    // | root OPT 4096 TTL 0x00008000 rdlen 0
    expect(buf.toString('hex')).toBe(
      '12340000000100000000000106676f6f676c6503636f6d00000100010000291000000080000000'
    );
  });

  it('sets the RD bit and omits OPT when dnssecOk is false', () => {
    const buf = buildDnsQuery('google.com', 1, {
      txId: 0x1234,
      recursionDesired: true,
      dnssecOk: false,
    });
    expect(buf.toString('hex')).toBe(
      '12340100000100000000000006676f6f676c6503636f6d0000010001'
    );
  });

  it('truncates a label longer than 63 bytes to 63 bytes', () => {
    const longLabel = 'a'.repeat(70);
    const buf = buildDnsQuery(`${longLabel}.com`, 1, { txId: 1, dnssecOk: false });
    expect(buf[12]).toBe(63);
    expect(parseQuery(buf).questions[0]!.name).toBe(`${'a'.repeat(63)}.com`);
  });

  it('skips empty labels (trailing dot) when writing the question name', () => {
    const buf = buildDnsQuery('example.com.', 28, { txId: 7, recursionDesired: true });
    const parsed = parseQuery(buf);
    expect(parsed.questions[0]!.name).toBe('example.com');
    expect(parsed.questions[0]!.typeName).toBe('AAAA');
    expect(parsed.edns).toEqual({ present: true, udpPayloadSize: 4096, dnssecOk: true });
  });
});

describe('writeDomainName / expandIPv6', () => {
  it('writes a root label for an empty domain', () => {
    const buf = Buffer.alloc(8);
    expect(writeDomainName(buf, 0, '')).toBe(1);
    expect(buf[0]).toBe(0);
    expect(writeDomainName(buf, 0, null)).toBe(1);
  });

  it('expands "::" compression and pads/truncates to 8 segments (current quirks)', () => {
    expect(expandIPv6('2001:db8::1')).toEqual(['2001', 'db8', '0', '0', '0', '0', '0', '1']);
    expect(expandIPv6('::')).toEqual(['0', '0', '0', '0', '0', '0', '0', '0']);
    expect(expandIPv6('1:2:3:4:5:6:7:8')).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    // Fewer than 8 segments without "::" are zero-padded at the end.
    expect(expandIPv6('1:2:3')).toEqual(['1', '2', '3', '0', '0', '0', '0', '0']);
    // More than 8 segments are truncated from the end.
    expect(expandIPv6('1:2:3:4:5:6:7:8:9')).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
  });
});

describe('createResponse -> parseDnsResponse round trip', () => {
  function roundTrip(
    answers: WriteAnswerInput[],
    { type = 1, txId = 0x1111, rcode = 0, dnssecOk = false }: { type?: number; txId?: number; rcode?: number; dnssecOk?: boolean } = {}
  ) {
    const query = parseQuery(
      buildDnsQuery('example.com', type, { txId, recursionDesired: true, dnssecOk })
    );
    return parseDnsResponse(createResponse(query, answers, rcode));
  }

  it('serializes A and AAAA answers and echoes an OPT record when the query had EDNS', () => {
    const parsed = roundTrip(
      [
        { type: 1, class: 1, ttl: 60, data: '93.184.216.34' },
        { type: 28, class: 1, ttl: 60, data: '2001:db8::1' },
      ],
      { txId: 0xabcd, dnssecOk: true }
    );
    expect(parsed.id).toBe(0xabcd);
    expect(parsed.flags).toEqual(['QR', 'RD', 'RA']);
    expect(parsed.rcode).toBe('NOERROR');
    expect(parsed.answers.map((a) => a.value)).toEqual([
      '93.184.216.34',
      // Parser quirk (#14 contract): IPv6 groups are emitted unpadded.
      '2001:db8:0:0:0:0:0:1',
    ]);
    expect(parsed.additional).toHaveLength(1);
    expect(parsed.additional[0]!.value).toBe('UDP Payload Size: 4096B | DO: 1 | Version: 0');
    expect(parsed.dnssecPresent).toBe(false);
    expect(parsed.isTruncated).toBe(false);
  });

  it('round-trips MX, NS, CNAME and SOA values', () => {
    expect(
      roundTrip([{ type: 15, class: 1, ttl: 300, data: { preference: 10, exchange: 'mail.example.com' } }], { type: 15 })
        .answers[0]!.value
    ).toEqual({ preference: 10, exchange: 'mail.example.com' });

    expect(roundTrip([{ type: 2, class: 1, ttl: 60, data: 'ns1.example.com' }]).answers[0]!.value).toBe(
      'ns1.example.com'
    );
    expect(roundTrip([{ type: 5, class: 1, ttl: 60, data: 'target.example.net' }]).answers[0]!.value).toBe(
      'target.example.net'
    );
    expect(
      roundTrip([
        {
          type: 6, class: 1, ttl: 3600,
          data: {
            mname: 'ns1.example.com', rname: 'hostmaster.example.com',
            serial: 2024010101, refresh: 7200, retry: 3600, expire: 1209600, minimum: 3600,
          },
        },
      ]).answers[0]!.value
    ).toEqual({
      mname: 'ns1.example.com', rname: 'hostmaster.example.com',
      serial: 2024010101, refresh: 7200, retry: 3600, expire: 1209600, minimum: 3600,
    });
  });

  it('writes TXT as length-prefixed strings and parses them back space-joined', () => {
    expect(roundTrip([{ type: 16, class: 1, ttl: 60, data: 'hello world' }]).answers[0]!.value).toBe('hello world');
    // Empty TXT is a single zero-length string on the wire, parses back to "".
    expect(roundTrip([{ type: 16, class: 1, ttl: 60, data: '' }]).answers[0]!.value).toBe('');
  });

  it('chunks TXT longer than 255 bytes into multiple strings', () => {
    const long = 'x'.repeat(300);
    const value = roundTrip([{ type: 16, class: 1, ttl: 60, data: long }]).answers[0]!.value;
    // Two wire strings (255 + 45) re-join with a single space (#14 quirk).
    expect(value).toBe(`${'x'.repeat(255)} ${'x'.repeat(45)}`);
  });

  it('writes zero-length RDATA for unsupported types (contract quirk)', () => {
    const parsed = roundTrip([{ type: 99, class: 1, ttl: 60, data: 'whatever' }]);
    expect(parsed.answers[0]!.typeName).toBe('TYPE99');
    expect(parsed.answers[0]!.value).toBe('0 bytes of type 99');
    // PTR is not handled by writeAnswer either: zero-length RDATA -> "".
    expect(roundTrip([{ type: 12, class: 1, ttl: 60, data: 'host.example.com' }]).answers[0]!.value).toBe('');
  });

  it('propagates NXDOMAIN as rcode 3 with no answers', () => {
    const parsed = roundTrip([], { rcode: 3 });
    expect(parsed.rcode).toBe('NXDOMAIN');
    expect(parsed.rcodeNum).toBe(3);
    expect(parsed.answers).toEqual([]);
  });

  it('sets TC and drops the OPT record when answers overflow the 4KB buffer', () => {
    const parsed = roundTrip(
      Array.from({ length: 50 }, () => ({ type: 16, class: 1, ttl: 60, data: 'x'.repeat(200) })),
      { type: 16, dnssecOk: true }
    );
    expect(parsed.isTruncated).toBe(true);
    expect(parsed.ancount).toBeLessThan(50);
    expect(parsed.arcount).toBe(0);
  });

  it('throws on invalid A / AAAA answer data', () => {
    expect(() => roundTrip([{ type: 1, class: 1, ttl: 60, data: '1.2.3' }])).toThrow(
      'Invalid IPv4 address: 1.2.3'
    );
    expect(() => roundTrip([{ type: 1, class: 1, ttl: 60, data: '999.1.1.1' }])).toThrow(
      'Invalid IPv4 octet: 999 in address 999.1.1.1'
    );
    expect(() => roundTrip([{ type: 28, class: 1, ttl: 60, data: 'gggg::1' }])).toThrow(
      'Invalid IPv6 segment: gggg in address gggg::1'
    );
  });

  it('writeAnswer returns the offset just past RDATA', () => {
    const buf = Buffer.alloc(512);
    const end = writeAnswer(buf, 0, 'example.com', { type: 1, class: 1, ttl: 60, data: '10.0.0.1' });
    // name (13) + type/class/ttl/rdlen (10) + rdata (4)
    expect(end).toBe(27);
  });
});

/**
 * Hand-built packets for parser paths the writer cannot produce
 * (compression pointers, SRV/PTR wire shapes, DNSSEC records,
 * invalid RDATA lengths, OPT options).
 */
interface QuestionSpec {
  name: string;
  type: number;
}

interface RrSpec {
  name?: string;
  nameOffset?: number;
  type: number;
  class?: number;
  ttl?: number;
  writeRdata: (buf: Buffer, offset: number) => number;
}

function buildPacket({
  txId = 0x2222,
  flags = 0x8580,
  questions = [],
  answers = [],
  authority = [],
  additional = [],
}: {
  txId?: number;
  flags?: number;
  questions?: QuestionSpec[];
  answers?: RrSpec[];
  authority?: RrSpec[];
  additional?: RrSpec[];
}): Buffer {
  const buf = Buffer.alloc(2048);
  buf.writeUInt16BE(txId, 0);
  buf.writeUInt16BE(flags, 2);
  buf.writeUInt16BE(questions.length, 4);
  buf.writeUInt16BE(answers.length, 6);
  buf.writeUInt16BE(authority.length, 8);
  buf.writeUInt16BE(additional.length, 10);
  let offset = 12;
  const writeRR = (rr: RrSpec) => {
    if (rr.nameOffset !== undefined) {
      buf.writeUInt16BE(0xc000 | rr.nameOffset, offset);
      offset += 2;
    } else {
      offset = writeDomainName(buf, offset, rr.name || 'example.com');
    }
    buf.writeUInt16BE(rr.type, offset); offset += 2;
    buf.writeUInt16BE(rr.class ?? 1, offset); offset += 2;
    buf.writeUInt32BE(rr.ttl ?? 60, offset); offset += 4;
    const rdlenAt = offset; offset += 2;
    const rdataStart = offset;
    offset = rr.writeRdata(buf, offset);
    buf.writeUInt16BE(offset - rdataStart, rdlenAt);
  };
  for (const q of questions) {
    offset = writeDomainName(buf, offset, q.name);
    buf.writeUInt16BE(q.type, offset); offset += 2;
    buf.writeUInt16BE(1, offset); offset += 2;
  }
  answers.forEach(writeRR);
  authority.forEach(writeRR);
  additional.forEach(writeRR);
  return buf.slice(0, offset);
}

const nameAtQuestion = 12;

describe('parseDnsResponse on hand-built packets', () => {
  const q = { name: 'example.com', type: 1 };

  it('follows compression pointers in answer names', () => {
    const pkt = buildPacket({
      questions: [q],
      answers: [
        {
          nameOffset: nameAtQuestion, type: 1, ttl: 120,
          writeRdata: (b, o) => { b.set([10, 0, 0, 1], o); return o + 4; },
        },
      ],
    });
    const parsed = parseDnsResponse(pkt);
    expect(parsed.answers[0]!.name).toBe('example.com');
    expect(parsed.answers[0]!.value).toBe('10.0.0.1');
    expect(parsed.isAuthoritative).toBe(true); // 0x8580 has AA set
  });

  it('returns sentinel strings for invalid A/AAAA RDATA lengths', () => {
    const badA = buildPacket({
      questions: [q],
      answers: [{ type: 1, writeRdata: (b, o) => { b.set([1, 2, 3], o); return o + 3; } }],
    });
    expect(parseDnsResponse(badA).answers[0]!.value).toBe('<invalid A length: 3>');

    const badAAAA = buildPacket({
      questions: [q],
      answers: [{ type: 28, writeRdata: (b, o) => { b.set(new Array(15).fill(0), o); return o + 15; } }],
    });
    expect(parseDnsResponse(badAAAA).answers[0]!.value).toBe('<invalid AAAA length: 15>');
  });

  it('space-joins multiple TXT strings', () => {
    const pkt = buildPacket({
      questions: [q],
      answers: [
        {
          type: 16,
          writeRdata: (b, o) => {
            b.writeUInt8(3, o); b.write('foo', o + 1, 'ascii');
            b.writeUInt8(3, o + 4); b.write('bar', o + 5, 'ascii');
            return o + 8;
          },
        },
      ],
    });
    expect(parseDnsResponse(pkt).answers[0]!.value).toBe('foo bar');
  });

  it('parses SRV and PTR wire shapes', () => {
    const srv = buildPacket({
      questions: [q],
      answers: [
        {
          type: 33,
          writeRdata: (b, o) => {
            b.writeUInt16BE(10, o); b.writeUInt16BE(60, o + 2); b.writeUInt16BE(5060, o + 4);
            return writeDomainName(b, o + 6, 'sip.example.com');
          },
        },
      ],
    });
    expect(parseDnsResponse(srv).answers[0]!.value).toEqual({
      priority: 10, weight: 60, port: 5060, target: 'sip.example.com',
    });

    const ptr = buildPacket({
      questions: [q],
      answers: [
        { type: 12, writeRdata: (b, o) => writeDomainName(b, o, 'host.example.com'), },
      ],
    });
    expect(parseDnsResponse(ptr).answers[0]!.value).toBe('host.example.com');
  });

  it('parses DS, DNSKEY and RRSIG DNSSEC records and flags dnssecPresent', () => {
    const ds = buildPacket({
      questions: [q],
      answers: [
        {
          type: 43,
          writeRdata: (b, o) => {
            b.writeUInt16BE(12345, o); b.writeUInt8(8, o + 2); b.writeUInt8(2, o + 3);
            b.write('abcd', o + 4, 'hex');
            return o + 6;
          },
        },
      ],
    });
    const dsParsed = parseDnsResponse(ds);
    expect(dsParsed.answers[0]!.value).toEqual({
      keyTag: 12345, algorithm: 8, algorithmName: 'RSASHA256',
      digestType: 2, digestTypeName: 'SHA-256', digest: 'abcd',
    });
    expect(dsParsed.dnssec).toEqual({ rrsigPresent: false, dnskeyPresent: false, dsPresent: true });
    expect(dsParsed.dnssecPresent).toBe(true);

    const dnskey = buildPacket({
      questions: [q],
      answers: [
        {
          type: 48,
          writeRdata: (b, o) => {
            b.writeUInt16BE(0x0101, o); b.writeUInt8(3, o + 2); b.writeUInt8(13, o + 3);
            b.write('deadbeef', o + 4, 'hex');
            return o + 8;
          },
        },
      ],
    });
    expect(parseDnsResponse(dnskey).answers[0]!.value).toEqual({
      flags: 0x0101, protocol: 3, algorithm: 13, algorithmName: 'ECDSAP256SHA256',
      isZoneKey: true, isSep: true, keyLength: 4,
    });

    const rrsig = buildPacket({
      questions: [q],
      answers: [
        {
          type: 46,
          writeRdata: (b, o) => {
            b.writeUInt16BE(1, o); b.writeUInt8(8, o + 2); b.writeUInt8(2, o + 3);
            b.writeUInt32BE(3600, o + 4);
            b.writeUInt32BE(1700000000, o + 8);
            b.writeUInt32BE(1690000000, o + 12);
            b.writeUInt16BE(12345, o + 16);
            return writeDomainName(b, o + 18, 'example.com');
          },
        },
      ],
    });
    const rrsigValue = parseDnsResponse(rrsig).answers[0]!.value;
    expect(rrsigValue).toMatchObject({
      typeCovered: 'A', algorithmName: 'RSASHA256', origTtl: 3600,
      expiration: 1700000000, inception: 1690000000, keyTag: 12345, signerName: 'example.com',
    });
  });

  it('surfaces unknown OPT options as OPTION_<code> hex values', () => {
    const pkt = buildPacket({
      questions: [q],
      additional: [
        {
          name: '', type: 41, class: 1232, ttl: 0,
          writeRdata: (b, o) => {
            b.writeUInt16BE(65001, o); b.writeUInt16BE(2, o + 2); b.write('beef', o + 4, 'hex');
            return o + 6;
          },
        },
      ],
    });
    const opt = parseDnsResponse(pkt).additional[0]!;
    expect(opt.optDetails).toEqual({
      udpPayloadSize: 1232, extendedRcode: 0, version: 0, dnssecOk: false,
      options: [{ code: 65001, name: 'OPTION_65001', value: 'be ef' }],
    });
  });

  it('names unknown opcodes/rcodes/types with numeric fallbacks', () => {
    // flags: QR + opcode 3 (unassigned -> OPCODE3), rcode 9 (-> RCODE9)
    const pkt = buildPacket({ flags: 0x8000 | (3 << 11) | 9, questions: [q] });
    const parsed = parseDnsResponse(pkt);
    expect(parsed.opcode).toBe('OPCODE3');
    expect(parsed.rcode).toBe('RCODE9');
  });
});

describe('parseDomainName error paths', () => {
  it('throws on a truncated header', () => {
    expect(() => parseDnsResponse(Buffer.alloc(5))).toThrow('DNS packet parsing error: Header truncated');
  });

  it('throws on a circular compression pointer', () => {
    const buf = Buffer.alloc(16);
    buf.writeUInt16BE(0xc00c, 12); // pointer to itself (offset 12)
    expect(() => parseDomainName(buf, 12)).toThrow('DNS packet parsing error: Circular reference detected');
  });

  it('throws when a pointer walks out of bounds', () => {
    const buf = Buffer.alloc(16);
    buf.writeUInt16BE(0xc0ff, 12); // pointer to offset 255 (past end)
    expect(() => parseDomainName(buf, 12)).toThrow('DNS packet parsing error: Pointer out of bounds');
  });

  it('throws on a truncated compression pointer', () => {
    const buf = Buffer.from([0xc0]);
    expect(() => parseDomainName(buf, 0)).toThrow('DNS packet parsing error: Compressed pointer truncated');
  });
});
