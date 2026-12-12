/**
 * Q13 spike characterization: CopyButton rendered output must be
 * identical before (CopyButton.jsx) and after (CopyButton.tsx)
 * conversion. This test runs under Vitest's transform only; the
 * React Compiler + Tailwind v4 half of the spike is proven by the
 * `vite build` step of `npm run verify` (compiler preset in
 * app/vite.config.js, Tailwind utilities in the emitted CSS).
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';

import CopyButton from '../../app/src/components/CopyButton';

describe('CopyButton (Q13 spike)', () => {
  it('renders the COPY affordance with hover-reveal styling', () => {
    const html = renderToString(<CopyButton text="93.184.216.34" />);
    expect(html).toContain('[COPY]');
    expect(html).not.toContain('[COPIED]');
    expect(html).toContain('type="button"');
    expect(html).toContain('group-hover:opacity-100');
    expect(html).toContain('uppercase');
  });

  it('renders the same affordance for empty text', () => {
    const html = renderToString(<CopyButton text="" />);
    expect(html).toContain('[COPY]');
  });
});
