/**
 * Characterization fixtures for app/server/logger.js, pinned
 * against unconverted behavior per spec #14 Q32.
 *
 * Seam: the exported pino logger instance (level methods + level
 * resolution from LOG_LEVEL / NODE_ENV at import time).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

import logger from '../../app/server/logger.js';

describe('logger instance', () => {
  afterEach(() => {
    delete process.env.LOG_LEVEL;
    vi.resetModules();
  });

  it('exposes the pino level methods and child()', () => {
    for (const method of ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'child']) {
      expect(typeof logger[method]).toBe('function');
    }
    expect(typeof logger.level).toBe('string');
  });

  it('honors LOG_LEVEL from the environment at import time', async () => {
    process.env.LOG_LEVEL = 'warn';
    vi.resetModules();
    const fresh = await import('../../app/server/logger.js');
    expect(fresh.default.level).toBe('warn');
  });
});
