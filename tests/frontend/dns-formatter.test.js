/**
 * Characterization fixtures for app/src/utils/dnsFormatter.ts
 * (formatRecordValue; converted from dnsFormatter.js in Phase 5,
 * #24), pinned against unconverted behavior (#14 Q32). Expected strings
 * are taken from the fixtures below, not recomputed via the formatter.
 *
 * Seam: the exported formatRecordValue function (record value + type
 * in, display string out).
 */
import { describe, it, expect } from 'vitest';

import { formatRecordValue } from '../../app/src/utils/dnsFormatter';

describe('formatRecordValue (non-object values)', () => {
  it('passes plain string/number values through String()', () => {
    expect(formatRecordValue('93.184.216.34', 'A')).toBe('93.184.216.34');
    expect(formatRecordValue(1234, 'A')).toBe('1234');
    expect(formatRecordValue('ns1.example.com.', 'NS')).toBe('ns1.example.com.');
  });

  it('quotes TXT strings that are not already quoted', () => {
    expect(formatRecordValue('hello world', 'TXT')).toBe('"hello world"');
    expect(formatRecordValue('', 'TXT')).toBe('""');
    expect(formatRecordValue(1234, 'TXT')).toBe('"1234"');
  });

  it('does not double-quote an already-quoted TXT string', () => {
    expect(formatRecordValue('"already quoted"', 'TXT')).toBe('"already quoted"');
  });

  it('photographs the case-sensitive TXT check on the non-object path', () => {
    // The object branch uppercases the type; this branch compares
    // exactly, so lowercase 'txt' is not quoted.
    expect(formatRecordValue('hello', 'txt')).toBe('hello');
  });

  it('stringifies null/undefined exactly like String() (with TXT quoting)', () => {
    expect(formatRecordValue(null, 'A')).toBe('null');
    expect(formatRecordValue(undefined, 'A')).toBe('undefined');
    expect(formatRecordValue(null, 'TXT')).toBe('"null"');
  });
});

describe('formatRecordValue (object values)', () => {
  it('formats MX preference + exchange', () => {
    expect(formatRecordValue({ preference: 10, exchange: 'mail.example.com.' }, 'MX')).toBe(
      '10 mail.example.com.'
    );
  });

  it('formats SOA fields, including the truncated partial-object wart', () => {
    expect(
      formatRecordValue(
        {
          mname: 'ns1.example.com.',
          rname: 'hostmaster.example.com.',
          serial: 2024010101,
          refresh: 7200,
          retry: 3600,
        },
        'SOA'
      )
    ).toBe(
      'MNAME: ns1.example.com. | RNAME: hostmaster.example.com. | S: 2024010101 | RF: 7200 | RT: 3600'
    );
    // dns-parser returns {} for truncated SOA RDATA; missing fields
    // interpolate as "undefined" (photographed, not fixed).
    expect(formatRecordValue({}, 'SOA')).toBe(
      'MNAME: undefined | RNAME: undefined | S: undefined | RF: undefined | RT: undefined'
    );
  });

  it('formats SRV, DNSKEY and RRSIG fields', () => {
    expect(
      formatRecordValue({ priority: 1, weight: 5, port: 5060, target: 'sip.example.com.' }, 'SRV')
    ).toBe('Pri: 1 | Wgt: 5 | Port: 5060 | Tgt: sip.example.com.');
    expect(formatRecordValue({ flags: 257, protocol: 3, keyLength: 392 }, 'DNSKEY')).toBe(
      'Flags: 257 | Proto: 3 | KeyLen: 392B'
    );
    expect(
      formatRecordValue(
        { typeCovered: 'A', keyTag: 12345, signerName: 'example.com.' },
        'RRSIG'
      )
    ).toBe('Covers: A | KeyTag: 12345 | Signer: example.com.');
  });

  it('formats DS with the digest truncated to 10 chars + "..."', () => {
    expect(
      formatRecordValue(
        { keyTag: 60485, algorithm: 8, digestType: 2, digest: 'abcdef1234567890' },
        'DS'
      )
    ).toBe('Tag: 60485 | Alg: 8 | Type: 2 | Dig: abcdef1234...');
    // Short or missing digests still get the trailing "..." (wart).
    expect(
      formatRecordValue({ keyTag: 1, algorithm: 8, digestType: 2, digest: 'abc' }, 'DS')
    ).toBe('Tag: 1 | Alg: 8 | Type: 2 | Dig: abc...');
    expect(formatRecordValue({ keyTag: 1, algorithm: 8, digestType: 2 }, 'DS')).toBe(
      'Tag: 1 | Alg: 8 | Type: 2 | Dig: ...'
    );
  });

  it('uppercases the type on the object path (lowercase mx formats as MX)', () => {
    expect(formatRecordValue({ preference: 20, exchange: 'mx.example.com.' }, 'mx')).toBe(
      '20 mx.example.com.'
    );
  });

  it('falls back to JSON for object values of unhandled types', () => {
    expect(formatRecordValue({ a: 1 }, 'A')).toBe('{"a":1}');
    // TXT quoting only applies to non-object values.
    expect(formatRecordValue({ a: 1 }, 'TXT')).toBe('{"a":1}');
    expect(formatRecordValue(['one', 'two'], 'TXT')).toBe('["one","two"]');
  });
});
