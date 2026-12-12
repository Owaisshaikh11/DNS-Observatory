/**
 * app.js — Visualizer Backend Express application.
 *
 * Extracted from index.js in Phase 0 (spec #14) with zero behavior
 * change: route handlers, validation strings, cache-hit shape, rate
 * limiting and the /api/* catch-all are verbatim. The network seams
 * (`iterativeTrace`, `benchmarkResolvers`), the cache singleton and
 * the logger are injectable so characterization tests can exercise
 * the real routes with mocked network access; production defaults
 * are the real implementations.
 *
 * index.js owns process lifecycle (listen / signals); this module
 * only builds and returns the Express app.
 */

const path = require('path');
const express = require('express');
const cors = require('cors');
const pinoHttp = require('pino-http');

const defaultLogger = require('./logger');
const { iterativeTrace: defaultIterativeTrace, benchmarkResolvers: defaultBenchmarkResolvers } = require('./dns-iterative');
const defaultDnsCache = require('./lib/dns-cache');
const { buildDnsQuery } = require('./lib/dns-writer');
const { parseQuery, parseDnsResponse, createResponse } = require('./lib/dns-parser');

// Allow the Vite dev server and any localhost origin during development
const CORS_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
];

if (process.env.CORS_ORIGINS) {
  const envOrigins = process.env.CORS_ORIGINS.split(',')
    .map(o => o.trim())
    .filter(o => o.length > 0);
  CORS_ORIGINS.push(...envOrigins);
}

function maskIpAddress(ip) {
  if (!ip) return '127.0.0.xx';
  // If it's a standard loopback address, don't mask it or just return it as is
  if (ip === '::1' || ip === '127.0.0.1' || ip === '::ffff:127.0.0.1') {
    return '127.0.0.1';
  }

  // IPv4-mapped IPv6 address (e.g. ::ffff:192.0.2.128)
  let cleanIp = ip;
  if (ip.startsWith('::ffff:')) {
    cleanIp = ip.substring(7);
  }

  if (cleanIp.includes('.')) {
    // IPv4
    const parts = cleanIp.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.xx`;
    }
  } else if (cleanIp.includes(':')) {
    // IPv6
    const parts = cleanIp.split(':');
    if (parts.length > 1) {
      parts[parts.length - 1] = 'xx';
      return parts.join(':');
    }
  }
  return cleanIp;
}

/**
 * @param {object} [options]
 * @param {Function} [options.iterativeTrace]    Network seam (default: real iterative trace)
 * @param {Function} [options.benchmarkResolvers] Network seam (default: real benchmark)
 * @param {object}   [options.dnsCache]          Cache instance (default: singleton)
 * @param {object}   [options.logger]            Pino logger (default: ./logger)
 * @param {object}   [options.rateLimit]         { max, windowMs } (default: 100 / 15 min)
 * @returns {import('express').Express}
 */
function createApp(options = {}) {
  const iterativeTrace = options.iterativeTrace || defaultIterativeTrace;
  const benchmarkResolvers = options.benchmarkResolvers || defaultBenchmarkResolvers;
  const dnsCache = options.dnsCache || defaultDnsCache;
  const logger = options.logger || defaultLogger;

  // In-memory sliding window rate limiter for /api/dns/*
  const RATE_LIMIT_WINDOW_MS = (options.rateLimit && options.rateLimit.windowMs) || 15 * 60 * 1000; // 15 minutes
  const RATE_LIMIT_MAX = (options.rateLimit && options.rateLimit.max) || 100; // 100 requests per window
  const ipRequests = new Map(); // key: ip -> value: array of timestamps (numbers)

  // Periodically clean up expired IPs to avoid memory leaks
  setInterval(() => {
    const now = Date.now();
    for (const [ip, timestamps] of ipRequests.entries()) {
      const validTimestamps = timestamps.filter(time => now - time < RATE_LIMIT_WINDOW_MS);
      if (validTimestamps.length === 0) {
        ipRequests.delete(ip);
      } else {
        ipRequests.set(ip, validTimestamps);
      }
    }
  }, 5 * 60 * 1000).unref();

  function apiRateLimiter(req, res, next) {
    const ip = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    const now = Date.now();

    if (!ipRequests.has(ip)) {
      ipRequests.set(ip, []);
    }

    const timestamps = ipRequests.get(ip);
    const activeTimestamps = timestamps.filter(time => now - time < RATE_LIMIT_WINDOW_MS);

    if (activeTimestamps.length >= RATE_LIMIT_MAX) {
      return res.status(429).json({
        error: 'Too many requests from this IP, please try again after 15 minutes'
      });
    }

    activeTimestamps.push(now);
    ipRequests.set(ip, activeTimestamps);
    next();
  }

  // ── Set up Express ─────────────────────────────────────────────────────────
  const app = express();

  app.use(cors({ origin: CORS_ORIGINS }));
  app.use(pinoHttp({ logger }));
  app.use(express.json());
  app.use('/api/dns/', apiRateLimiter);

  // ── API Routes ─────────────────────────────────────────────────────────────

  /**
   * POST /api/dns/trace
   * Body: { domain: string, type: string }
   *
   * Runs a full iterative trace from root to authoritative nameserver,
   * collecting RTT, GeoIP, DNSSEC presence, and raw hex for every hop.
   *
   * Returns a TraceResult object (see dns-iterative.js for the full shape).
   */
  app.post('/api/dns/trace', async (req, res) => {
    try {
      const { domain, type = 'A', resolver, bypassCache } = req.body || {};

      if (!domain || typeof domain !== 'string' || domain.trim().length === 0) {
        return res.status(400).json({ error: 'domain is required and must be a non-empty string' });
      }

      // Sanitise: lowercase, remove trailing dot, reject obviously bad input
      const cleanDomain = domain.trim().toLowerCase().replace(/\.$/, '');
      if (!/^[a-z0-9_]([a-z0-9\-_.]*[a-z0-9_])?$/.test(cleanDomain)) {
        return res.status(400).json({ error: `"${domain}" is not a valid domain name` });
      }

      const allowedTypes = ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'PTR', 'SRV', 'ALL'];
      const cleanType = String(type).toUpperCase().trim();
      if (!allowedTypes.includes(cleanType)) {
        return res.status(400).json({ error: `Invalid type "${type}". Allowed: ${allowedTypes.join(', ')}` });
      }

      // Validate the resolver parameter
      let cleanResolver = '1.1.1.1';
      if (resolver && typeof resolver === 'string') {
        const trimmed = resolver.trim();
        const net = require('net');
        if (net.isIP(trimmed)) {
          cleanResolver = trimmed;
        }
      }

      const bypass = bypassCache !== false; // defaults to true
      const rawClientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
      const rawIp = typeof rawClientIp === 'string' && rawClientIp.includes(',')
        ? rawClientIp.split(',')[0].trim()
        : rawClientIp;
      const maskedClientIp = maskIpAddress(rawIp);

      if (!bypass) {
        const cached = dnsCache.get(cleanDomain, cleanType);
        if (cached) {
          req.log.info({ domain: cleanDomain, recordType: cleanType, resolver: cleanResolver }, `Cache HIT for trace query ${cleanDomain} (${cleanType})`);

          const TYPE_NUMBERS = {
            A: 1,
            NS: 2,
            CNAME: 5,
            SOA: 6,
            PTR: 12,
            MX: 15,
            TXT: 16,
            AAAA: 28,
            SRV: 33,
          };
          const typeNum = TYPE_NUMBERS[cleanType] || 1;

          const queryBuffer = buildDnsQuery(cleanDomain, typeNum, { recursionDesired: true });
          const queryHex = [...queryBuffer].map(b => b.toString(16).padStart(2, '0')).join(' ');
          const queryPacket = parseQuery(queryBuffer);
          queryPacket.rawHex = queryHex;

          const mappedAnswers = (cached.answers || []).map(ans => ({
            type: ans.typeNum,
            class: ans.class,
            ttl: ans.ttl,
            data: ans.value,
          }));

          const responseBuffer = createResponse(queryPacket, mappedAnswers, cached.status === 'NXDOMAIN' ? 3 : 0);
          const responseParsed = parseDnsResponse(responseBuffer);

          const clientHop = {
            id: 'client-0',
            step: 1,
            type: 'CLIENT',
            label: 'Stub Resolver',
            server: null,
            ip: maskedClientIp,
            port: null,
            latencyMs: 0,
            cumulativeMs: 0,
            parsed: null,
            geo: { flag: '💻', org: 'Local Machine', country: 'Local', city: null, countryCode: null },
            queryDomain: cleanDomain,
            description: `Initiating trace for cached domain ${cleanDomain} (Cache Hit).`,
            queriedTypes: [cleanType],
            parallelQueries: null,
          };

          const localHop = {
            id: 'local-0',
            step: 1,
            type: 'LOCAL',
            label: 'Recursive Resolver (Cache Hit)',
            server: 'dns-resolver',
            ip: cleanResolver,
            port: 53,
            latencyMs: 0,
            cumulativeMs: 0,
            queryPacket: {
              id: queryPacket.id,
              flags: queryPacket.flags,
              rawFlags: queryPacket.rawFlags,
              opcode: queryPacket.opcode,
              rcode: queryPacket.rcode,
              qdcount: queryPacket.qdcount,
              questions: queryPacket.questions,
              rawHex: queryPacket.rawHex,
            },
            response: {
              id: responseParsed.id,
              flags: responseParsed.flags,
              rawFlags: responseParsed.rawFlags,
              opcode: responseParsed.opcode,
              opcodeNum: responseParsed.opcodeNum,
              rcode: responseParsed.rcode,
              rcodeNum: responseParsed.rcodeNum,
              qdcount: responseParsed.qdcount,
              ancount: responseParsed.ancount,
              nscount: responseParsed.nscount,
              arcount: responseParsed.arcount,
              questions: responseParsed.questions,
              answers: responseParsed.answers,
              authority: responseParsed.authority,
              additional: responseParsed.additional,
              dnssec: responseParsed.dnssec,
              dnssecPresent: responseParsed.dnssecPresent,
              rawHex: responseParsed.rawHex,
              byteLength: responseBuffer.length,
            },
            geo: { flag: '⚡', org: 'Recursive Resolver (Cached)', country: 'Cached', city: null, countryCode: null },
            queryDomain: cleanDomain,
            description: cached.status === 'NXDOMAIN'
              ? `Resolved instantly from Virtual Cache: Target domain does not exist (Negative Caching NXDOMAIN).`
              : `Resolved instantly from Virtual Cache. No external queries were made.`,
            byteLength: responseBuffer.length,
            queriedTypes: [cleanType],
            parallelQueries: [{
              type: cleanType,
              latencyMs: 0,
              byteLength: responseBuffer.length,
              rcode: cached.status,
              queryPacket: {
                id: queryPacket.id,
                flags: queryPacket.flags,
                rawFlags: queryPacket.rawFlags,
                questions: queryPacket.questions,
                rawHex: queryPacket.rawHex,
              },
              responsePacket: {
                id: responseParsed.id,
                flags: responseParsed.flags,
                rawFlags: responseParsed.rawFlags,
                rcode: responseParsed.rcode,
                answers: responseParsed.answers,
                questions: responseParsed.questions,
                authority: responseParsed.authority,
                additional: responseParsed.additional,
                dnssec: responseParsed.dnssec,
                dnssecPresent: responseParsed.dnssecPresent,
                rawHex: responseParsed.rawHex,
              },
              resolvedOverTcp: false,
              failureReason: null,
              attempts: [],
            }],
          };

          const traceResult = {
            domain: cleanDomain,
            recordType: cleanType,
            status: cached.status,
            totalLatency: 0,
            dnssecPresent: cached.answers.some(ans => ans.typeName === 'RRSIG' || ans.typeName === 'DS' || ans.typeName === 'DNSKEY'),
            answers: cached.answers,
            cnameChain: [],
            authZone: null,
            authNs: null,
            hopCount: 2,
            hops: [clientHop, localHop],
            edges: [
              { step: 1, from: 'client-0', to: 'local-0', label: `Query (${cleanType}) — ${cleanDomain}`, type: 'query' },
              { step: 2, from: 'local-0', to: 'client-0', label: (() => {
                const answers = cached.answers || [];
                if (cached.status === 'NXDOMAIN') {
                  return 'Response — NXDOMAIN';
                } else if (answers.length > 0) {
                  const firstAns = answers[0];
                  const valStr = typeof firstAns.value === 'string' ? firstAns.value : JSON.stringify(firstAns.value);
                  return `Response (${firstAns.typeName || cleanType}) — ${valStr}`;
                } else {
                  return `Response — RCODE ${cached.status}`;
                }
              })(), type: 'answer' }
            ],
            timestamp: Date.now(),
            isCacheHit: true
          };

          return res.json(traceResult);
        }
      }

      req.log.info({ domain: cleanDomain, recordType: cleanType, resolver: cleanResolver }, `Initiating trace for ${cleanDomain} (${cleanType}) using resolver ${cleanResolver}`);

      const trace = await iterativeTrace(cleanDomain, cleanType, cleanResolver, maskedClientIp);

      // Cache successful response OR negative cache NXDOMAIN response
      if (trace.status === 'NOERROR' && trace.answers && trace.answers.length > 0) {
        dnsCache.set(cleanDomain, cleanType, trace.answers, 'NOERROR');
      } else if (trace.status === 'NXDOMAIN') {
        dnsCache.set(cleanDomain, cleanType, [], 'NXDOMAIN');
      }

      res.json(trace);
    } catch (err) {
      const domainVal = req.body && typeof req.body.domain === 'string' ? req.body.domain.trim() : 'unknown';
      const typeVal = req.body && req.body.type ? String(req.body.type) : 'A';
      req.log.error({ err, domain: domainVal, recordType: typeVal }, `Error executing trace for ${domainVal}`);
      res.status(500).json({ error: err.message });
    }
  });

  /**
   * GET /api/dns/cache
   * Returns active cached entries.
   */
  app.get('/api/dns/cache', (req, res) => {
    try {
      res.json(dnsCache.getAllActive());
    } catch (err) {
      logger.error({ err }, 'Error retrieving active cache');
      res.status(500).json({ error: err.message });
    }
  });

  /**
   * DELETE /api/dns/cache
   * Evicts a single record.
   */
  app.delete('/api/dns/cache', (req, res) => {
    try {
      const { domain, type } = req.body || {};
      if (!domain || !type) {
        return res.status(400).json({ error: 'domain and type are required' });
      }
      const success = dnsCache.delete(domain, type);
      res.json({ success });
    } catch (err) {
      logger.error({ err }, 'Error deleting cache entry');
      res.status(500).json({ error: err.message });
    }
  });

  /**
   * POST /api/dns/cache/clear
   * Flushes the entire cache.
   */
  app.post('/api/dns/cache/clear', (req, res) => {
    try {
      dnsCache.clear();
      res.json({ success: true });
    } catch (err) {
      logger.error({ err }, 'Error clearing cache');
      res.status(500).json({ error: err.message });
    }
  });

  /**
   * POST /api/dns/benchmark
   * Body: { domain: string, type: string }
   *
   * Queries Cloudflare (1.1.1.1) and Google (8.8.8.8) in parallel and
   * returns each resolver's latency, RCODE, and answer records.
   */
  app.post('/api/dns/benchmark', async (req, res) => {
    try {
      const { domain, type = 'A' } = req.body || {};

      if (!domain || typeof domain !== 'string' || domain.trim().length === 0) {
        return res.status(400).json({ error: 'domain is required and must be a non-empty string' });
      }

      // Sanitise: lowercase, remove trailing dot, reject obviously bad input
      const cleanDomain = domain.trim().toLowerCase().replace(/\.$/, '');
      if (!/^[a-z0-9_]([a-z0-9\-_.]*[a-z0-9_])?$/.test(cleanDomain)) {
        return res.status(400).json({ error: `"${domain}" is not a valid domain name` });
      }

      const allowedTypes = ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'PTR', 'SRV', 'ALL'];
      const cleanType = String(type).toUpperCase().trim();
      if (!allowedTypes.includes(cleanType)) {
        return res.status(400).json({ error: `Invalid type "${type}". Allowed: ${allowedTypes.join(', ')}` });
      }

      req.log.info({ domain: cleanDomain, recordType: cleanType }, `Initiating benchmark for ${cleanDomain} (${cleanType})`);

      const result = await benchmarkResolvers(cleanDomain, cleanType);
      res.json(result);
    } catch (err) {
      const domainVal = req.body && typeof req.body.domain === 'string' ? req.body.domain.trim() : 'unknown';
      const typeVal = req.body && req.body.type ? String(req.body.type) : 'A';
      req.log.error({ err, domain: domainVal, recordType: typeVal }, `Error executing benchmark for ${domainVal}`);
      res.status(500).json({ error: err.message });
    }
  });



  // ── API Catch-All (failsafe JSON 404 for unmatched /api/* routes) ──────────
  app.all('/api/{*splat}', (req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  // ── Production Static Asset serving & SPA routing fallback ────────────────
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, '../dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  return app;
}

module.exports = createApp;
module.exports.createApp = createApp;
