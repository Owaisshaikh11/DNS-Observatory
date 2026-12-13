/**
 * logger — the shared pino logger instance.
 *
 * Pretty-printed console transport outside production; plain JSON
 * to stdout in production. Level comes from LOG_LEVEL, defaulting
 * to "info" in production and "debug" otherwise.
 */
// pino ships `export =` types; the server compiles to CommonJS
// without esModuleInterop (spec #14 Q8/Q19), so `import = require`
// is the correct interop form here.
// eslint-disable-next-line @typescript-eslint/no-require-imports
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

declare global {
  // Declaration merging into the Express namespace is the canonical
  // augmentation form; module augmentation would need the
  // express-serve-static-core types loaded in the server project.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    /**
     * Per-request child logger attached by pino-http (`req.log`).
     * Augmenting here (Phase 2, spec #14) keeps the declaration
     * beside the logger instead of rediscovering it when the
     * Express app converts in Phase 4. pino-http's own types
     * separately augment `http.IncomingMessage.log` with the same
     * `pino.Logger` type.
     */
    interface Request {
      log: pino.Logger;
    }
  }
}

export = logger;
