/**
 * Characterization fixtures for the compiled logger
 * (app/server/logger.ts -> app/server-dist/server/logger.js), pinned
 * against unconverted behavior per spec #14 Q32.
 *
 * Seam: the exported pino logger instance (level methods + level
 * resolution from LOG_LEVEL / NODE_ENV at import time).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

import logger from '../../app/server-dist/server/logger.js';

describe('logger instance', () => {
  const savedNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    delete process.env.LOG_LEVEL;
    if (savedNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = savedNodeEnv;
    }
    vi.resetModules();
  });

  it('exposes the pino level methods and child()', () => {
    for (const method of ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'child']) {
      expect(typeof logger[method]).toBe('function');
    }
    expect(typeof logger.level).toBe('string');
  });

  it('defaults to debug level outside production', async () => {
    delete process.env.NODE_ENV;
    delete process.env.LOG_LEVEL;
    vi.resetModules();
    const fresh = await import('../../app/server-dist/server/logger.js');
    expect(fresh.default.level).toBe('debug');
  });

  it('defaults to info level in production', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.LOG_LEVEL;
    vi.resetModules();
    const fresh = await import('../../app/server-dist/server/logger.js');
    expect(fresh.default.level).toBe('info');
  });

  it('honors LOG_LEVEL from the environment at import time', async () => {
    process.env.LOG_LEVEL = 'warn';
    vi.resetModules();
    const fresh = await import('../../app/server-dist/server/logger.js');
    expect(fresh.default.level).toBe('warn');
  });

  it('honors LOG_LEVEL over the production default', async () => {
    process.env.NODE_ENV = 'production';
    process.env.LOG_LEVEL = 'error';
    vi.resetModules();
    const fresh = await import('../../app/server-dist/server/logger.js');
    expect(fresh.default.level).toBe('error');
  });
});
