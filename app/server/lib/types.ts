/**
 * lib/types — runtime DNS constants (Phase 1, spec #14 Q11/Q22/Q31 split).
 *
 * This module holds ONLY runtime values. The wire/consumption contract
 * types (packets, records, RDATA values) live in the type-only shared
 * contracts module (`app/shared/contracts.ts`), imported by both
 * tsconfigs; server-local input shapes live beside their consumers
 * (e.g. `WriteAnswerInput` in `dns-writer.ts`). Per Q11/Q31 there are
 * no TS enums: each constant is a literal-typed `const` and unions are
 * built from `typeof` where a closed set is needed.
 */

// Header flag masks
export const QR_MASK = 0x8000; // 1 << 15 — response flag
export const AA_MASK = 0x0400; // 1 << 10 — authoritative answer
export const TC_MASK = 0x0200; // 1 << 9  — truncation
export const RD_MASK = 0x0100; // 1 << 8  — recursion desired
export const RA_MASK = 0x0080; // 1 << 7  — recursion available

// Standard record types
export const TYPE_A = 1;
export const TYPE_NS = 2;
export const TYPE_CNAME = 5;
export const TYPE_SOA = 6;
export const TYPE_PTR = 12;
export const TYPE_MX = 15;
export const TYPE_TXT = 16;
export const TYPE_AAAA = 28;
export const TYPE_SRV = 33;

// DNSSEC + EDNS0 types
export const TYPE_OPT = 41; // EDNS0 pseudo-record (DO flag)
export const TYPE_DS = 43; // Delegation Signer
export const TYPE_RRSIG = 46; // DNSSEC Signature
export const TYPE_DNSKEY = 48; // DNSSEC Key
export const TYPE_ANY = 255; // Wildcard query (matches any type)

export const CLASS_IN = 1;

export const DEFAULT_TTL = 3600;
