// @vitest-environment jsdom
/**
 * Characterization fixtures for EntryPage / NotFoundPage / App routing
 * (Phase 7, #26), pinned against unconverted JSX behavior (#14 Q32).
 * ResizeObserver/IntersectionObserver/scrollIntoView are jsdom gaps
 * stubbed here; fetch is mocked at the network boundary and store +
 * navigation state are asserted as the observable outcomes.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import EntryPage from '../../app/src/pages/EntryPage';
import NotFoundPage from '../../app/src/pages/NotFoundPage';
import App from '../../app/src/App';
import { useTraceStore } from '../../app/src/stores/useTraceStore';
import { makeBenchmark, makeTrace } from './fixtures/trace-fixtures';

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname + loc.search}</div>;
}

function resetStore(overrides = {}) {
  useTraceStore.setState({
    domain: '',
    recordType: 'ALL',
    traceData: null,
    traceError: null,
    activeStep: 0,
    playbackState: 'IDLE',
    selectedHop: null,
    selectedHopId: null,
    isBenchmarkMode: false,
    benchmarkData: null,
    isBenchmarking: false,
    resolver: '1.1.1.1 (Cloudflare)',
    recentQueries: [],
    bypassCache: true,
    completedAt: null,
    ...overrides,
  });
}

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
  if (!('ResizeObserver' in window)) {
    Object.defineProperty(window, 'ResizeObserver', {
      value: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      configurable: true,
    });
  }
  if (!('IntersectionObserver' in window)) {
    Object.defineProperty(window, 'IntersectionObserver', {
      value: class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      },
      configurable: true,
    });
  }
});

beforeEach(() => {
  resetStore();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/api/dns/benchmark')) {
        return { ok: true, status: 200, json: async () => makeBenchmark() };
      }
      if (url.includes('/api/dns/cache')) {
        return { ok: true, status: 200, json: async () => [] };
      }
      return { ok: true, status: 200, json: async () => makeTrace() };
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.title = '';
});

function renderEntry() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <EntryPage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe('EntryPage', () => {
  it('renders the brand shell with record-type and resolver selects', () => {
    renderEntry();
    expect(screen.getByText('DNS Observatory')).toBeTruthy();
    expect(screen.getByText('BATCH ALL')).toBeTruthy();
    expect(screen.getByText('1.1.1.1 (Cloudflare)')).toBeTruthy();
    expect(screen.getByText('Initiate Trace')).toBeTruthy();
  });

  it('submits a valid domain: lowercases, starts the trace, and navigates to /trace', async () => {
    const { container } = renderEntry();
    const input = container.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Example.COM' } });
    expect(screen.getByText('EXAMPLE.COM')).toBeTruthy();
    fireEvent.click(screen.getByText('Initiate Trace'));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe(
        '/trace?q=example.com&type=ALL&benchmark=false&resolver=1.1.1.1%20(Cloudflare)',
      ),
    );
    expect(useTraceStore.getState().domain).toBe('example.com');
    expect(useTraceStore.getState().recordType).toBe('ALL');
    const fetchMock = vi.mocked(fetch);
    const traceCall = fetchMock.mock.calls.find(([u]) => String(u).includes('/api/dns/trace'));
    expect(traceCall).toBeTruthy();
    const body = JSON.parse(String((traceCall?.[1] as { body?: string }).body));
    expect(body).toMatchObject({ domain: 'example.com', type: 'ALL' });
  });

  it('rejects an invalid domain without fetching or navigating', async () => {
    const { container } = renderEntry();
    const input = container.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'bad_domain!' } });
    fireEvent.click(screen.getByText('Initiate Trace'));
    await waitFor(() => expect(screen.getByText('BAD_DOMAIN!')).toBeTruthy());
    expect(screen.getByTestId('location').textContent).toBe('/');
    const traceCalls = vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes('/api/dns/trace'));
    expect(traceCalls).toHaveLength(0);
  });

  it('extracts the hostname from a pasted URL', () => {
    const { container } = renderEntry();
    const input = container.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.paste(input, {
      clipboardData: { getData: () => 'https://www.github.com/some/repo?x=1' },
    });
    expect(screen.getByText('WWW.GITHUB.COM')).toBeTruthy();
  });

  it('rejects a pasted invalid value with a paste error', () => {
    const { container } = renderEntry();
    const input = container.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.paste(input, {
      clipboardData: { getData: () => 'bad domain!!' },
    });
    expect(screen.getByText(/PASTE REJECTED: Spaces are not allowed/)).toBeTruthy();
  });

  it('follows a recent-history selection into a trace for that domain/type', async () => {
    resetStore({ recentQueries: [{ domain: 'google.com', type: 'MX' }] });
    const { container } = renderEntry();
    const input = container.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(await screen.findByText('google.com', {}, { timeout: 3000 })).toBeTruthy();
    fireEvent.mouseDown(screen.getByText('google.com'));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toContain('/trace?q=google.com&type=MX'),
    );
    expect(useTraceStore.getState().domain).toBe('google.com');
    expect(useTraceStore.getState().recordType).toBe('MX');
  });

  it('propagates the benchmark checkbox into the trace URL', async () => {
    const { container } = renderEntry();
    const input = container.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'example.com' } });
    fireEvent.click(screen.getByText('Compare Resolvers Benchmark'));
    fireEvent.click(screen.getByText('Initiate Trace'));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toContain('benchmark=true'),
    );
  });
});

describe('NotFoundPage', () => {
  it('renders the NXDOMAIN hero, sets the document title, and returns home on click', async () => {
    render(
      <MemoryRouter initialEntries={['/whatever']}>
        <NotFoundPage />
        <LocationProbe />
      </MemoryRouter>,
    );
    expect(document.title).toBe('404 NXDOMAIN | DNS Observatory');
    expect(screen.getByText(/NXDOMAIN/)).toBeTruthy();
    expect(screen.getByText('Re-Initialize Connection')).toBeTruthy();
    fireEvent.click(screen.getByText('Re-Initialize Connection'));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/'));
  });

  it('enters panic styling after a fast mouse flick (velocity > 4.5px/ms)', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/x']}>
        <NotFoundPage />
      </MemoryRouter>,
    );
    const root = container.firstElementChild as HTMLElement;
    await waitFor(
      () => {
        fireEvent.mouseMove(window, { clientX: 900, clientY: 0 });
        fireEvent.mouseMove(window, { clientX: 0, clientY: 0 });
        expect(root.className).toContain('bg-accent/5');
      },
      { timeout: 3000 },
    );
  });
});

describe('App routing', () => {
  it('serves the entry page at / and the 404 page on unknown paths', () => {
    const home = render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByText('Initiate Trace')).toBeTruthy();
    cleanup();
    render(
      <MemoryRouter initialEntries={['/definitely-not-a-route']}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByText(/NXDOMAIN/)).toBeTruthy();
    void home;
  });
});
