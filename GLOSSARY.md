# Glossary

Domain vocabulary for DNS Observatory, as typed in the one shared
contracts module (`app/shared/contracts.ts`, ADR 0002) and pinned by
the characterization fixtures in `tests/`. Types photograph the wire
exactly as the JavaScript originals produced it — **warts included**;
where a shape below looks inconsistent, that inconsistency is the
contract. Prefer these terms in code, issues, and PRs.

## Record types: `ALL` vs wire type

- **`HttpRecordTypeName`** — record types accepted over HTTP and used
  by the frontend: `A | AAAA | MX | TXT | NS | CNAME | SOA | PTR | SRV
  | ALL`.
- **`ALL` (pseudo-type)** — an HTTP/frontend-only fan-out request: the
  server resolves A, AAAA, MX, TXT, and NS **in parallel** instead of
  one type. `ALL` is **never a wire type**: it never appears in a DNS
  packet or as an engine parallel query's `type` (the engine maps an
  `ALL` request to wire type `A` for its first/parallel bookkeeping
  queries). One photographed exception: inside a **cache-hit** LOCAL
  hop, `CacheHitParallelQuery.type` is typed `HttpRecordTypeName`.
- **`WireRecordTypeName`** — `Exclude<HttpRecordTypeName, 'ALL'>`:
  the nine types that can appear on the wire.

## Packet variants

Five packet-family shapes coexist because different producers build
different subsets. Do not "unify" them casually — each is pinned by
fixtures.

| Variant | Producer | Defining traits |
|---|---|---|
| `DnsPacket` | `parseDnsPacket` (unified decode) | Numeric `opcode`/`rcode`; full sections; no EDNS summary |
| `ParsedQuery` | `parseQuery` (backward-compatible query shape) | `header.flags` is the raw 16-bit **number** while top-level `flags` is the decoded name array; carries `edns` |
| `ParsedDnsResponse` | `parseDnsResponse` (backward-compatible response shape) | `opcode`/`rcode` are **names** (`OPCODE3`/`RCODE9` fallbacks) with `opcodeNum`/`rcodeNum` alongside; `dnssec` summary + `dnssecPresent` |
| `HopResponsePacket` | `buildHop` (+ synthetic LOCAL response) | Subset of `ParsedDnsResponse`: no `opcodeNum`/`rcodeNum`/`isAuthoritative`/`dnssecPresent`; `byteLength: number \| null` |
| `AttemptResponsePacket` | `performHop` attempt records | Bare `{ rawHex }` wrapper, nothing more |

Cache-hit packet subsets (literal shapes in the cache-hit path, all
smaller than the variants above) — `CacheHitLocalQueryPacket`,
`CacheHitLocalResponsePacket`, `CacheHitParallelQueryPacket`,
`CacheHitParallelResponsePacket`. When a hop arrives via
`POST /api/dns/trace` with a cache hit, its packets are these subsets,
not the engine variants; consumers must narrow accordingly.

Related packet-level terms:

- **`EdnsInfo`** — discriminated union: `{ present: false }` (exactly,
  no size/DO fields) or `{ present: true; udpPayloadSize; dnssecOk }`.
- **`ResourceRecordValue`** — per-type RDATA union: `string`
  (A/AAAA/NS/CNAME/PTR/TXT, the OPT summary string, sentinel strings),
  `MxValue`, `SoaValue` (partial `{}`/`{mname}` shapes for truncated
  RDATA, photographed as-is), or `null` (parser's too-short return for
  SRV/DS/DNSKEY/RRSIG/MX) — plus `DsValue`/`DnskeyValue`/`RrsigValue`
  for the DNSSEC types.

## Hops and the hop union

- **`HopType`** — `CLIENT | LOCAL | ROOT | TLD | AUTH |
  CNAME_REDIRECT`: where a hop sits in the iterative path.
- **`BuiltHop`** — a hop built by `buildHop` (CLIENT/LOCAL/ROOT/TLD/
  AUTH). Warts: `port` is `port || 53` (a null CLIENT port becomes
  53); `attempts`/`queryPacket`/`response` default to `null`; only
  the LOCAL hop gains a top-level `byteLength` after construction.
- **`CnameRedirectHop`** — the manually constructed redirect hop:
  `geo` has only `flag` + `org`, `server`/`ip`/`port` are `null`, and
  `resolvedOverTcp`/`failureReason`/`attempts`/`queryPacket` keys do
  not exist at all. Carries `cnameFrom`/`cnameTo`.
- **`EngineHop`** — `BuiltHop | CnameRedirectHop`: hops of a fresh
  (non-cache-hit) trace.
- **`CacheHitClientHop` / `CacheHitLocalHop`** — the two hops of a
  cache-hit trace (literal shapes; CLIENT carries `parsed: null` and
  no packet fields, LOCAL carries the cache-hit packet subsets and a
  top-level `byteLength`).
- **`TraceHop`** — the full union: `EngineHop | CacheHitClientHop |
  CacheHitLocalHop`. Branch on hop `type` and on which union member
  produced it; key presence differs per member (see warts above).
- **`ParallelQuery`** — one parallel query inside an engine hop:
  `EngineParallelQuery` (on UDP success, `resolvedOverTcp` and
  `failureReason` are present-but-`undefined` in-process; JSON drops
  them) or `EngineParallelQueryTimeout` (ALL-type rejection variant:
  carries `error`, `null` packets, `attempts: null`).
- **`HopAttempt`** — one UDP/TCP attempt: `HopAttemptSuccess`
  (with `byteLength` + bare-`{rawHex}` response packet) or
  `HopAttemptFailure` (no `byteLength`/`responsePacket` keys, carries
  `error`).

## Trace results and GeoIP shapes

- **`TraceResult`** — full iterative trace (`totalLatency` measured,
  `hops: EngineHop[]`, `isCacheHit` absent or false).
- **`CacheHitTraceResult`** — cache-hit trace (`totalLatency: 0`,
  `hopCount: 2`, `authZone`/`authNs: null`, `isCacheHit: true`).
- **`AnyTraceResult`** — `TraceResult | CacheHitTraceResult`, the
  return type of `POST /api/dns/trace`.
- **GeoIP shapes** (three, deliberately distinct):
  `HopGeo` (flag/org/country/city/countryCode — literal CLIENT/LOCAL
  construction), `GeoIpResult` (the full `lookupGeoIp` result:
  `HopGeo` fields plus `isp`; nameserver hops attach this directly),
  and `CnameHopGeo` (flag + org only, on `CnameRedirectHop`).
- **`CacheActiveEntry`** — one entry of `GET /api/dns/cache`;
  `ttlRemaining` is recomputed server-side at serve time.
- **`BenchmarkResolverResult`** — `BenchmarkResolverSuccess`, or
  `BenchmarkResolverTimeout` (same fields plus `error`) when the
  underlying hop itself throws.
