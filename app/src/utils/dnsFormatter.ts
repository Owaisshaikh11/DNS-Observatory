import type {
  DnskeyValue,
  DsValue,
  MxValue,
  ResourceRecordValue,
  RrsigValue,
  SoaValue,
  SrvValue,
} from '../../shared/contracts';

/**
 * Formats a DNS record value of any type (A, MX, SOA, SRV, DS, DNSKEY,
 * RRSIG, TXT, ...) into a human-readable string for display.
 *
 * Non-object values pass through `String()` (TXT values are quoted).
 * Object values are formatted per record type; unhandled types fall
 * back to their JSON representation.
 */
export function formatRecordValue(
  val: ResourceRecordValue | number | undefined,
  type: string
): string {
  if (typeof val !== 'object' || val === null) {
    if (type === 'TXT') {
      // Ensure we don't double-quote if it is already quoted
      const strVal = String(val);
      if (strVal.startsWith('"') && strVal.endsWith('"')) {
        return strVal;
      }
      return `"${strVal}"`;
    }
    return String(val);
  }

  const upperType = String(type).toUpperCase();

  // The parser emits each (type, value) pair in its matching RDATA
  // shape, but that correlation cannot be expressed from a plain
  // string type parameter — each branch views `val` as its own
  // RDATA type (a mismatch renders missing fields as "undefined",
  // exactly as the unconverted code did).
  if (upperType === 'MX') {
    const mx = val as MxValue;
    return `${mx.preference} ${mx.exchange}`;
  }

  if (upperType === 'SOA') {
    const soa = val as SoaValue;
    return `MNAME: ${soa.mname} | RNAME: ${soa.rname} | S: ${soa.serial} | RF: ${soa.refresh} | RT: ${soa.retry}`;
  }

  if (upperType === 'SRV') {
    const srv = val as SrvValue;
    return `Pri: ${srv.priority} | Wgt: ${srv.weight} | Port: ${srv.port} | Tgt: ${srv.target}`;
  }

  if (upperType === 'DS') {
    const ds = val as DsValue;
    const digest = ds.digest ? String(ds.digest) : '';
    return `Tag: ${ds.keyTag} | Alg: ${ds.algorithm} | Type: ${ds.digestType} | Dig: ${digest.substring(0, 10)}...`;
  }

  if (upperType === 'DNSKEY') {
    const dnskey = val as DnskeyValue;
    return `Flags: ${dnskey.flags} | Proto: ${dnskey.protocol} | KeyLen: ${dnskey.keyLength}B`;
  }

  if (upperType === 'RRSIG') {
    const rrsig = val as RrsigValue;
    return `Covers: ${rrsig.typeCovered} | KeyTag: ${rrsig.keyTag} | Signer: ${rrsig.signerName}`;
  }

  return JSON.stringify(val);
}
