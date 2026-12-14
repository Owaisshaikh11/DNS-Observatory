/**
 * logger — the shared pino logger instance.
 *
 * Pretty-printed console transport outside production; plain JSON
 * to stdout in production. Level comes from LOG_LEVEL, defaulting
 * to "info" in production and "debug" otherwise.
 */
// pino ships `export =` types; the server compiles to CommonJS
// without esModuleInterop (spec #14 Q8/Q19), so `import = require`
// is the correct interop form here (see eslint.config.js override).
import pino = require("pino");

const isProduction = process.env.NODE_ENV === "production";
const defaultLogLevel = isProduction ? "info" : "debug";
const logLevel = process.env.LOG_LEVEL || defaultLogLevel;

const transport = !isProduction
  ? {
      target: "pino-pretty",
      options: {
        colorize: true,
        translateTime: "HH:MM:ss",
        ignore: "pid,hostname",
      },
    }
  : undefined;

const logger = pino({
  level: logLevel,
  transport,
});

/**
 * `req.log` augmentation (Phase 2, spec #14): pino-http attaches a
 * per-request child logger to every incoming message. Declaring it
 * here, beside the logger it comes from, keeps the type available
 * when the Express app converts in Phase 4 (Express's `Request`
 * extends `http.IncomingMessage`, so handlers see `req.log` typed).
 * Mirrors pino-http's own declaration with the identical type.
 */
declare module "node:http" {
  interface IncomingMessage {
    log: pino.Logger;
  }
}

export = logger;
