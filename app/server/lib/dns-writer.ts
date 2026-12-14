import {
  TYPE_A,
  TYPE_AAAA,
  TYPE_NS,
  TYPE_CNAME,
  TYPE_MX,
  TYPE_TXT,
  TYPE_SOA,
  TYPE_OPT,
} from "./types";
import type { MxValue } from "../../shared/contracts";

/** Full SOA RDATA the writer needs (all five integers are written). */
export interface SoaWriteData {
  mname: string;
  rname: string;
  serial: number;
  refresh: number;
  retry: number;
  expire: number;
  minimum: number;
}

/**
 * One answer handed to `writeAnswer` / `createResponse`. `data` is
 * discriminated by `type` exactly as the JS switch dispatched on it:
 * address/domain/TXT strings, an MxValue for MX, a full SoaWriteData
 * for SOA, and anything at all for unsupported types, which the writer
 * serializes as zero-length RDATA (equivalence-contract quirk, #14).
 */
export type WriteAnswerInput =
  | { type: typeof TYPE_A; class: number; ttl: number; data: string }
  | { type: typeof TYPE_AAAA; class: number; ttl: number; data: string }
  | { type: typeof TYPE_NS | typeof TYPE_CNAME; class: number; ttl: number; data: string }
  | { type: typeof TYPE_MX; class: number; ttl: number; data: MxValue }
  | { type: typeof TYPE_TXT; class: number; ttl: number; data: string }
  | { type: typeof TYPE_SOA; class: number; ttl: number; data: SoaWriteData }
  | { type: number; class: number; ttl: number; data: unknown };

// splits the domain name into labels and writes them to the buffer
// eg([3]www[7]example[3]com[0]);
export function writeDomainName(buffer: Buffer, offset: number, domain: string | null | undefined): number {
  if (!domain) {
    buffer.writeUInt8(0, offset++);
    return offset;
  }
  const labels = domain.split(".");
  for (const label of labels) {
    if (label.length === 0) continue;
    // DNS Label length must not exceed 63 bytes
    const len = Math.min(label.length, 63);
    buffer.writeUInt8(len, offset++);
    buffer.write(label, offset, len, 'ascii');
    offset += len;
  }
  buffer.writeUInt8(0, offset++);
  return offset;
}

export function expandIPv6(ip: string): string[] {
  const doubleColonIndex = ip.indexOf("::");
  let segments: string[];

  if (doubleColonIndex !== -1) {
    const leftPart = ip.slice(0, doubleColonIndex);
    const rightPart = ip.slice(doubleColonIndex + 2);

    const leftSegs = leftPart ? leftPart.split(":") : [];
    const rightSegs = rightPart ? rightPart.split(":") : [];

    const missingCount = 8 - (leftSegs.length + rightSegs.length);
    const middleSegs = new Array(Math.max(0, missingCount)).fill("0");

    segments = [...leftSegs, ...middleSegs, ...rightSegs];
  } else {
    segments = ip.split(":");
  }

  // Ensure we have exactly 8 segments
  while (segments.length < 8) segments.push("0");
  while (segments.length > 8) segments.pop();

  return segments;
}

export function writeAnswer(buffer: Buffer, offset: number, name: string, answer: WriteAnswerInput): number {
  offset = writeDomainName(buffer, offset, name);
  buffer.writeUInt16BE(answer.type, offset);
  offset += 2;
  buffer.writeUInt16BE(answer.class, offset);
  offset += 2;
  buffer.writeUInt32BE(answer.ttl, offset);
  offset += 4;

  const dataOffset = offset + 2;
  // The length of the data field is written at offset for reserve space
  let length: number;

  switch (answer.type) {
    case TYPE_A: {
      // The switch on `type` is the proof `data` is a string here.
      const data = answer.data as string;
      const octets = data.split(".");
      if (octets.length !== 4) {
        throw new Error(`Invalid IPv4 address: ${data}`);
      }
      octets.forEach((octet, i) => {
        const val = parseInt(octet, 10);
        if (isNaN(val) || val < 0 || val > 255) {
          throw new Error(`Invalid IPv4 octet: ${octet} in address ${data}`);
        }
        buffer.writeUInt8(val, dataOffset + i);
      });
      length = 4;
      break;
    }

    case TYPE_AAAA: {
      const data = answer.data as string;
      const segments = expandIPv6(data);
      segments.forEach((part, i) => {
        const val = parseInt(part || "0", 16);
        if (isNaN(val) || val < 0 || val > 0xffff) {
          throw new Error(`Invalid IPv6 segment: ${part} in address ${data}`);
        }
        buffer.writeUInt16BE(val, dataOffset + i * 2);
      });
      length = 16;
      break;
    }

    case TYPE_CNAME:
    case TYPE_NS:
      length = writeDomainName(buffer, dataOffset, answer.data as string) - dataOffset;
      break;

    case TYPE_MX: {
      const data = answer.data as MxValue;
      buffer.writeUInt16BE(data.preference, dataOffset);
      length =
        2 +
        writeDomainName(buffer, dataOffset + 2, data.exchange) -
        (dataOffset + 2);
      break;
    }

    case TYPE_TXT: {
      const data = answer.data as string;
      let dataPos = 0;
      let txtOffset = dataOffset;
      const textBuffer = Buffer.from(data, 'utf8');
      const totalLen = textBuffer.length;

      if (totalLen === 0) {
        buffer.writeUInt8(0, txtOffset);
        txtOffset += 1;
      } else {
        while (dataPos < totalLen) {
          const chunkLen = Math.min(totalLen - dataPos, 255);
          buffer.writeUInt8(chunkLen, txtOffset);
          txtOffset += 1;
          textBuffer.copy(buffer, txtOffset, dataPos, dataPos + chunkLen);
          txtOffset += chunkLen;
          dataPos += chunkLen;
        }
      }
      length = txtOffset - dataOffset;
      break;
    }
    case TYPE_SOA: {
      const data = answer.data as SoaWriteData;
      // MNAME (primary nameserver) + RNAME (admin email)
      let soaOffset = dataOffset;
      soaOffset = writeDomainName(buffer, soaOffset, data.mname);
      soaOffset = writeDomainName(buffer, soaOffset, data.rname);
      // Serial, Refresh, Retry, Expire, Minimum — each 4 bytes
      buffer.writeUInt32BE(data.serial,  soaOffset);      soaOffset += 4;
      buffer.writeUInt32BE(data.refresh, soaOffset);      soaOffset += 4;
      buffer.writeUInt32BE(data.retry,   soaOffset);      soaOffset += 4;
      buffer.writeUInt32BE(data.expire,  soaOffset);      soaOffset += 4;
      buffer.writeUInt32BE(data.minimum, soaOffset);      soaOffset += 4;
      length = soaOffset - dataOffset;
      break;
    }
    default:
      length = 0;
  }
  buffer.writeUInt16BE(length, offset);
  return dataOffset + length;
}

export interface BuildDnsQueryOptions {
  /** Set the RD bit (default: false for iterative) */
  recursionDesired?: boolean;
  /** Include EDNS0 OPT with DO flag (default: true) */
  dnssecOk?: boolean;
  /** Transaction ID (default: random 1–65535) */
  txId?: number;
}

/**
 * Builds a DNS query packet.
 *
 * @param domain - The domain name to query (e.g. "github.com")
 * @param type   - The record type number (e.g. 1 for A, 28 for AAAA)
 * @param opts   - Recursion / DNSSEC / TXID options (see BuildDnsQueryOptions)
 * @returns The raw DNS query packet
 */
export function buildDnsQuery(domain: string, type: number, opts: BuildDnsQueryOptions = {}): Buffer {
  const {
    recursionDesired = false,
    dnssecOk = true,
    txId = Math.floor(Math.random() * 65535) + 1,
  } = opts;

  const buf = Buffer.alloc(512);
  let offset = 12;

  // ── DNS Header (12 bytes) ─────────────────────────────────────────────────
  buf.writeUInt16BE(txId, 0);
  buf.writeUInt16BE(recursionDesired ? 0x0100 : 0x0000, 2); // flags — RD bit
  buf.writeUInt16BE(1, 4);               // QDCOUNT: 1 question
  buf.writeUInt16BE(0, 6);               // ANCOUNT: 0 answers
  buf.writeUInt16BE(0, 8);               // NSCOUNT: 0 authority
  buf.writeUInt16BE(dnssecOk ? 1 : 0, 10); // ARCOUNT: 1 if adding OPT record

  // ── Question Section ──────────────────────────────────────────────────────
  offset = writeDomainName(buf, offset, domain);
  buf.writeUInt16BE(type, offset); offset += 2; // QTYPE
  buf.writeUInt16BE(1,    offset); offset += 2; // QCLASS: IN (1)

  // ── EDNS0 OPT Record (optional) ──────────────────────────────────────────
  // Asking the server to include DNSSEC records (RRSIG, DNSKEY, DS) in its
  // response by setting the DO (DNSSEC OK) bit in the extended RCODE field.
  if (dnssecOk) {
    buf.writeUInt8(0, offset++);              // NAME: root label (empty)
    buf.writeUInt16BE(TYPE_OPT, offset); offset += 2; // TYPE: OPT (41)
    buf.writeUInt16BE(4096, offset);     offset += 2; // CLASS: requestor's UDP payload size
    buf.writeUInt32BE(0x00008000, offset); offset += 4; // TTL: extended RCODE + DO bit
    buf.writeUInt16BE(0, offset);        offset += 2; // RDLENGTH: 0 (no options)
  }

  return buf.slice(0, offset);
}
