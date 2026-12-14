<p align="center">
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.svg" />
    <img src=".github/assets/banner-light.svg" alt="DNS Observatory" width="420" />
  </picture>
</p>




<p align="center">
  <img src="https://img.shields.io/badge/Node.js-v26-0D0D0D?style=for-the-badge&logo=nodedotjs&logoColor=339933" />
  <img src="https://img.shields.io/badge/React-v19-0D0D0D?style=for-the-badge&logo=react&logoColor=61DAFB" />
  <img src="https://img.shields.io/badge/Express-v5-0D0D0D?style=for-the-badge&logo=express&logoColor=white" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-0D0D0D?style=for-the-badge&logo=tailwindcss&logoColor=06B6D4" />
  <img src="https://img.shields.io/badge/Docker-Ready-0D0D0D?style=for-the-badge&logo=docker&logoColor=2496ED" />
</p>

<p align="center">
  <a href="https://dns-observatory.vercel.app/">
    <img src="https://img.shields.io/badge/%E2%9A%A1_SEE_IT_IN_ACTION-FF4D00?style=for-the-badge" alt="See it in action" />
  </a>
</p>

<br />

## What is DNS Observatory?

DNS Observatory traces the **full iterative resolution path** of any domain name from root servers to authoritative nameservers and visualizes every hop with per-server latency, GeoIP metadata, DNSSEC presence flags, and raw wire-format packet bytes.

It includes a **client-side PCAP exporter** that reconstructs Ethernet, IP, and UDP headers for Wireshark analysis, and a **resolver benchmark** comparing Cloudflare and Google query latency side-by-side.

---

## Features

### 🔬 Iterative DNS Tracing

- Full iterative resolution path: **Client → Local DNS → Root → TLD → Authoritative**
- Per-hop RTT measurement with cumulative latency waterfall
- CNAME chain following with automatic re-resolution (up to 4 levels deep)
- Configurable resolver selection (Cloudflare `1.1.1.1`, Google `8.8.8.8`, Quad9 `9.9.9.9`, or custom IP)
- Batch `ALL` type queries resolves A, AAAA, MX, TXT, NS in parallel against the authoritative server

### 🌍 GeoIP Enrichment

- API-first lookup via `ip-api.com` for maximum accuracy
- Local fallback using MaxMind GeoLite2 City & ASN databases
- Country flag emoji rendering from ISO country codes
- ASN / ISP organization identification
- LRU cache (500 entries) to minimize redundant lookups
- Private/loopback IP detection with automatic local placeholders

### 📦 Packet Inspection

- Full DNS response dissection: header flags, questions, answers, authority, additional sections
- Raw hex byte viewer with interactive field highlighting
- Request vs response packet tab switching
- Per-attempt protocol tracking (UDP → TCP failover visibility)
- Wireshark-ready **PCAP export** single hop or full trace session

### 🧬 PCAP Export Engine

- Client-side packet reconstruction builds Ethernet, IPv4/IPv6, UDP/TCP headers from raw DNS bytes
- Full TCP session synthesis: SYN → SYN-ACK → ACK → PSH-ACK (data) → FIN-ACK → ACK
- Correct IP checksums, proper TCP sequence/acknowledgment numbers
- Connection failure simulation (RST-ACK for refused, truncated SYN for timeout)
- Downloads valid `.pcap` files openable in Wireshark, tcpdump, tshark

### ⚡ Resolver Benchmark

- Parallel latency comparison: Cloudflare (1.1.1.1) vs Google (8.8.8.8)
- Per-resolver RCODE, answer count, and individual record display
- Runs concurrently with the iterative trace

### 🎯 Visualizer Interface

- Interactive SVG delegation tree with animated hop progression
- Animated playback with play/pause, step forward/backward, replay, and slow-mo controls
- Keyboard shortcuts: `Space` (play/pause), `←/→` (step), `R` (replay), `Esc` (exit)
- CNAME chain explorer with visual redirection path
- Hierarchical record inspector with grouped answer/authority/additional sections
- Live TTL countdown with cache expiry stamps on individual records
- Resolver console log stream with per-hop protocol details
- Resizable split panels with drag handle
- Lab Notes overlay with contextual DNS educational content

### 🔒 Protocol Support

- EDNS0 (OPT record) with 1232-byte UDP payload size advertisement
- DNSSEC visibility: RRSIG, DNSKEY, DS record parsing and presence flags
- Automatic UDP → TCP failover on truncated responses (TC flag)
- Transaction ID matching to prevent stray packet acceptance

### 🛡️ Backend Hardening

- Sliding window rate limiter (100 requests / 15 minutes per IP)
- Domain name sanitization with regex validation
- Record type whitelist enforcement
- Graceful shutdown with SIGINT handler
- Structured logging via Pino with HTTP request correlation

---

## Architecture

```mermaid
flowchart TB
    subgraph FRONTEND["Frontend — Vite + React 19"]
        EP["EntryPage"] --> VP["VisualizerPage"] --> PV["PacketViewerPage"]
        EP & VP & PV <-.-> ZS["useTraceStore\n(Zustand)"]
    end

    FRONTEND -- "fetch('/api/dns/trace')\nfetch('/api/dns/benchmark')" --> PROXY

    PROXY["Vercel Rewrites (prod)\nVite Proxy (dev)"] --> API

    subgraph API["API Server — Express 5, Port 4000"]
        R1["POST /api/dns/trace"] --> IT["iterativeTrace()"]
        R2["POST /api/dns/benchmark"] --> BR["benchmarkResolvers()"]

        subgraph ENGINE["dns-iterative.ts — Core Engine"]
            IT --> BQ["buildDnsQuery()"]
            BQ --> SQ["sendUdpQuery / sendTcpQuery"]
            SQ --> PR["parseDnsResponse()"]
            IT --> GEO["lookupGeoIp()\nip-api.com / MaxMind"]
            IT --> REF["extractReferral()\nglue record extraction"]
        end
    end

    SQ -- "UDP port 53 queries" --> DNS_PUB["Root Servers\nTLD Servers\nAuth Servers"]
```

The server is TypeScript (`app/server/**`) compiled by `tsc` to CommonJS into `app/server-dist/` (ADR 0001). Production — and `npm run dev`'s watch-compile loop — runs that compiled artifact (`app/server-dist/server/index.js`), never the sources directly. Frontend and server share one type-only contracts module (`app/shared/contracts.ts`, ADR 0002; terms in `GLOSSARY.md`).

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | React 19, Vite 8, Tailwind CSS 4, Zustand, Framer Motion, Lucide Icons |
| **Backend** | Node.js 26, Express 5, Pino (structured logging) |
| **DNS** | Raw UDP/TCP sockets (`dgram`, `net`), from-scratch binary parser/writer |
| **GeoIP** | ip-api.com (primary), MaxMind GeoLite2 MMDB (fallback) |
| **Compiler** | React Compiler (babel-plugin-react-compiler) |
| **DevOps** | Docker, Vercel (frontend), Render (backend) |
| **Code Quality** | TypeScript 6 (strict), ESLint 10, Vitest 5, Husky, lint-staged, Commitizen, conventional commits |
| **API Collection** | Bruno |

---

## Getting Started

### Prerequisites

- **Node.js** 26.x (see `.nvmrc` and `engines` in `package.json` — the pin is exact because production runs `node:26-alpine`)
- **npm** (the version bundled with Node 26)

### Installation

```sh
# Clone the repository
git clone https://github.com/Owaisshaikh11/DNS-Observatory.git
cd DNS-Observatory

# Install all workspace dependencies
npm install
```

Download the MaxMind GeoLite2 databases used for local GeoIP fallback with the explicit command (also run during the Docker image build):

```sh
npm run geoip:download
```

### Running Locally

```sh
# Start both the API server and Vite dev server concurrently
npm run dev
```

This starts three watch processes side by side:

- **API server** at `http://localhost:4000` — runs the compiled artifact under `node --watch` (`scripts/dev-server.js`)
- **TypeScript compiler** in watch mode — recompiles `app/server/**` into `app/server-dist/` on every save, so dev runs the exact production artifact
- **Vite dev server** at `http://127.0.0.1:3000` (bound by `app/vite.config.js`; proxies `/api` to `:4000`)

### Individual Services

```sh
# API server only (compiles first, then runs the artifact)
npm run start:server

# Vite frontend only
npm run start:app
```

### Verification

```sh
# Full gate: typecheck → lint → test → build → Docker smoke
npm run verify
```

`verify` is the merge gate (also run by CI on every PR): `tsc` typechecks the frontend, server, and tests with zero errors and zero waivers (`MIGRATION_WAIVERS.md`); ESLint lints the whole repo; the Vitest characterization suite (parser/writer fixtures, PCAP goldens, API validation/cache-hit matrix, frontend components) runs against the compiled server; both projects build; and `scripts/verify-docker-smoke.sh` boots the production Docker image and probes the contract endpoints (cache list, validation errors, 404 catch-all, static serving, GeoIP databases). Run the steps individually with `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`, or `npm run verify:docker`.

### Branches and promotion

`main` is production (Vercel + Render deploy from it) and stays frozen and deployable. Changes are promoted in stages — `chore/typescript-migration` → `dev` → `main` — each step behind the gates recorded on spec #14 (ADR 0003). Work in flight targets `chore/typescript-migration` via pull requests (never `main` directly); each completed phase leaves a checkpoint tag (`ts-phase-<n>`). Promotions merge with merge commits, and only maintainers merge.

---

## Docker

```sh
# Build and run with Docker Compose
docker compose up

# Or build the image directly
docker build -t dns-observatory .
docker run -p 4000:4000 dns-observatory
```

The image's builder stage compiles the server (`tsc` → `app/server-dist/`) and builds the frontend; the runner copies both artifacts and downloads the GeoIP databases at image-build time (the same step as `npm run geoip:download`). The container starts the compiled server with `node app/server-dist/server/index.js`.

### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `API_PORT` | `4000` | Express API server port |
| `NODE_ENV` | — | Set to `production` to serve static frontend from `app/dist` (and JSON logs; otherwise pretty-printed logs) |
| `CORS_ORIGINS` | — | Comma-separated allowed origins for CORS |
| `LOG_LEVEL` | `info` in production, `debug` otherwise | Pino log level |
| `SKIP_GEOIP_DOWNLOAD` | — (unset) | Build-time only: set to `true` to skip the GeoIP database download (see `app/server/scripts/download-geoip.ts`) |

---

## API Reference

### `POST /api/dns/trace`

Runs a full iterative DNS trace from root to authoritative nameserver.

**Request:**

```json
{
  "domain": "github.com",
  "type": "A",
  "resolver": "1.1.1.1"
}
```

**Response:**

```json
{
  "domain": "github.com",
  "recordType": "A",
  "status": "NOERROR",
  "totalLatency": 342,
  "dnssecPresent": true,
  "answers": [{ "typeName": "A", "value": "140.82.121.3", "ttl": 60 }],
  "cnameChain": [],
  "hopCount": 5,
  "hops": [{ "id": "client-0", "type": "CLIENT", "latencyMs": 0, "geo": {} }],
  "edges": [{ "from": "client-0", "to": "local-0", "label": "Query github.com A" }],
  "timestamp": 1719200000000
}
```

**Supported types:** `A`, `AAAA`, `MX`, `TXT`, `NS`, `CNAME`, `SOA`, `PTR`, `SRV`, `ALL`

---

### `POST /api/dns/benchmark`

Compares Cloudflare (1.1.1.1) vs Google (8.8.8.8) resolution latency.

**Request:**

```json
{ "domain": "example.com", "type": "A" }
```

**Response:**

```json
{
  "cloudflare": { "resolver": "Cloudflare", "ip": "1.1.1.1", "latencyMs": 12, "rcode": "NOERROR", "answers": [] },
  "google": { "resolver": "Google", "ip": "8.8.8.8", "latencyMs": 24, "rcode": "NOERROR", "answers": [] },
  "domain": "example.com",
  "recordType": "A"
}
```

---

### Cache endpoints

The server keeps a short-lived in-memory cache of resolved answers (the frontend cache drawer reads it).

| Endpoint | Description |
|---|---|
| `GET /api/dns/cache` | Active entries: `[{ "domain", "type", "answers", "originalTtl", "expiresAt", "ttlRemaining", "status" }]` (`ttlRemaining` recomputed server-side at serve time) |
| `POST /api/dns/cache/clear` | Flush the whole cache → `{ "success": true }` |
| `DELETE /api/dns/cache` | Evict one entry; body `{ "domain": "...", "type": "A" }` → `{ "success": true \| false }` |

---

## Project Structure

```
DNS-Observatory/
├── app/                            # Frontend + API server workspace (npm workspaces)
│   ├── src/                        # React frontend (TypeScript)
│   │   ├── pages/                  # EntryPage, VisualizerPage, PacketViewerPage, NotFoundPage (.tsx)
│   │   ├── components/             # CompactTree, HopCard, HopInspector, HexViewer, RecordTable, … (.tsx)
│   │   ├── stores/useTraceStore.ts # Global trace state (Zustand)
│   │   ├── hooks/                  # usePlaybackEngine, useCountdownTtl
│   │   ├── utils/                  # pcapExporter, dnsFormatter, layoutMath, validation (.ts)
│   │   ├── constants/animations.ts
│   │   └── main.tsx                # Vite entry
│   ├── server/                     # Express API server (TypeScript → CommonJS)
│   │   ├── index.ts                # Server entry (compiled to app/server-dist/server/index.js)
│   │   ├── app.ts                  # Express app: /api/dns/* routes + static serving
│   │   ├── dns-iterative.ts        # Core iterative resolution engine
│   │   ├── geoip-service.ts        # GeoIP lookup (API + MMDB fallback)
│   │   ├── logger.ts               # Pino logger (+ req.log augmentation)
│   │   ├── root-hints.ts           # IANA root server list
│   │   ├── lib/                    # types.ts, dns-parser.ts, dns-writer.ts, dns-cache.ts
│   │   └── scripts/download-geoip.ts
│   ├── shared/contracts.ts         # Type-only wire contracts shared by frontend + server
│   ├── dist/                       # Frontend build output (gitignored)
│   └── server-dist/                # Compiled server output (gitignored)
│
├── tests/                          # Vitest characterization suites (server/, frontend/, shared/, spike/)
├── scripts/                        # dev-server.js, verify-docker-smoke.sh, write-server-dist-package-json.js
├── bruno-collection/               # Bruno API collection
├── docs/adr/                       # Architecture decision records (0001–0004)
├── GLOSSARY.md                     # Domain vocabulary (packet variants, hop union, ALL vs wire type)
├── MIGRATION_WAIVERS.md            # TypeScript migration waivers (count must stay zero)
├── Dockerfile                      # Multi-stage Docker build (node:26-alpine)
├── docker-compose.yml              # Docker Compose config
└── package.json                    # Root workspace configuration (scripts: verify, geoip:download, …)
```

---

## Known Limitations

- **Free-tier hosting**: The backend runs on Render's free tier, which spins down after inactivity. The first request after idle may take 30–60 seconds for cold start.
- **No recursive caching**: The iterative resolver intentionally bypasses caching to demonstrate the full resolution path every time.
- **GeoIP accuracy**: The free ip-api.com tier is rate-limited to 45 requests/minute. High-traffic usage will fall back to the less precise local MaxMind databases (city-level fallback).

---

## Roadmap

Future planned enhancements for the DNS Observatory platform:
* **DNS-over-HTTPS (DoH) / DNS-over-TLS (DoT):** Support tracing and parsing encrypted DNS request streams.
* **DNSSEC Chain of Trust Validator:** Build a strict visual validator confirming cryptographic keys down from the root zone anchors.

---

## License

© 2026 Owais Shaikh. All rights reserved.

---

<p align="center">
  <sub>Built with ❤️ by <a href="https://github.com/Owaisshaikh11">Owaiss</a></sub>
</p>
