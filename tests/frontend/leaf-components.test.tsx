// @vitest-environment jsdom
/**
 * Characterization fixtures for the leaf presentational components
 * (Phase 7, #26), pinned against unconverted JSX behavior (#14 Q32).
 * jsdom gaps (IntersectionObserver, scrollIntoView) are stubbed here;
 * framer-motion's whileInView never fires under jsdom, so BentoBox
 * assertions cover rendered content, not entrance animation state.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import BentoBox from '../../app/src/components/BentoBox';
import WaterfallBar from '../../app/src/components/WaterfallBar';
import FlagBadge from '../../app/src/components/FlagBadge';
import CountryFlag from '../../app/src/components/CountryFlag';
import ResolverIcon from '../../app/src/components/ResolverIcon';
import CnameChain from '../../app/src/components/CnameChain';
import HexViewer from '../../app/src/components/HexViewer';
import InteractiveGrid from '../../app/src/components/InteractiveGrid';
import PayloadLogo from '../../app/src/components/PayloadLogo';
import HistoryDropdown from '../../app/src/components/HistoryDropdown';
import BrutalistSelect from '../../app/src/components/BrutalistSelect';

beforeAll(() => {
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
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => cleanup());

describe('BentoBox', () => {
  it('renders title, text, icon and decoration slots with merged className', () => {
    const { container } = render(
      <BentoBox
        title="Spatial Graph"
        text="Body copy"
        icon="[ GRAPH ]"
        decoration={<span>DECORATION</span>}
        className="extra-class"
        delay={0.2}
      />,
    );
    expect(screen.getByText('Spatial Graph')).toBeTruthy();
    expect(screen.getByText('Body copy')).toBeTruthy();
    expect(screen.getByText('[ GRAPH ]')).toBeTruthy();
    expect(screen.getByText('DECORATION')).toBeTruthy();
    expect(container.firstElementChild?.className).toContain('extra-class');
    expect(container.firstElementChild?.className).toContain('brutalist-bento');
  });
});

describe('WaterfallBar', () => {
  it('animates to the proportional width/offset for a mid-bar segment', async () => {
    const { container } = render(<WaterfallBar latencyMs={50} cumulativeMs={100} totalMs={200} />);
    // off = (100-50)/200 = 25%, w = 50/200 = 25%
    const bar = container.querySelector('.bg-accent') as HTMLElement;
    expect(bar).toBeTruthy();
    await waitFor(() => expect(bar.style.width).toBe('25%'), { timeout: 3000 });
    expect(bar.style.left).toBe('25%');
    // scale lines at 25/50/75
    expect(container.querySelectorAll('[style*="left: 25%"], [style*="left: 50%"], [style*="left: 75%"]').length).toBeGreaterThanOrEqual(3);
  });

  it('clamps to a 2% minimum width and zero offset when totalMs is 0', async () => {
    const { container } = render(<WaterfallBar latencyMs={10} cumulativeMs={10} totalMs={0} />);
    const bar = container.querySelector('.bg-accent') as HTMLElement;
    await waitFor(() => expect(bar.style.width).toBe('2%'), { timeout: 3000 });
    expect(bar.style.left).toBe('0%');
  });
});

describe('FlagBadge', () => {
  it('shows the description tooltip on hover for a known flag', () => {
    const { container } = render(<FlagBadge flag="AA" />);
    expect(screen.getByText('[AA]')).toBeTruthy();
    fireEvent.mouseEnter(container.firstElementChild as HTMLElement);
    expect(screen.getByText(/Authoritative Answer/)).toBeTruthy();
    fireEvent.mouseLeave(container.firstElementChild as HTMLElement);
    expect(screen.queryByText(/Authoritative Answer/)).toBeNull();
  });

  it('renders an unknown flag without any tooltip', () => {
    const { container } = render(<FlagBadge flag="XX" />);
    expect(screen.getByText('[XX]')).toBeTruthy();
    fireEvent.mouseEnter(container.firstElementChild as HTMLElement);
    expect(container.querySelector('.absolute')).toBeNull();
  });
});

describe('CountryFlag', () => {
  it('renders the flag-icons class for a valid two-letter code', () => {
    const { container } = render(<CountryFlag countryCode="US" />);
    expect(container.firstElementChild?.className).toContain('fi-us');
    expect(container.firstElementChild?.className).toContain('w-4');
  });

  it.each([['USA'], ['U'], [''], [null], [undefined], ['1A']])(
    'falls back for invalid code %j',
    (code) => {
      const { container } = render(<CountryFlag countryCode={code as string} fallbackFlag="FB" />);
      // '1A' is two chars: JS only checks length, so it renders fi-1a; assert actual pinned behavior per case below
      if (code === '1A') {
        expect(container.firstElementChild?.className).toContain('fi-1a');
      } else {
        expect(screen.getByText('FB')).toBeTruthy();
      }
    },
  );

  it('omits default size classes when width/height classes are supplied', () => {
    const { container } = render(<CountryFlag countryCode="de" className="w-6" />);
    const cls = container.firstElementChild?.className ?? '';
    expect(cls).toContain('fi-de');
    expect(cls).not.toContain('w-4');
    expect(cls).toContain('h-3');
  });
});

describe('ResolverIcon', () => {
  it.each([
    ['1.1.1.1', 'Cloudflare Resolver', '#F38020'],
    ['8.8.8.8', 'Google Resolver', null],
    ['203.0.113.9', 'Recursive Resolver', null],
    [null, 'Recursive Resolver', null],
    [undefined, 'Recursive Resolver', null],
  ])('picks the icon for ip %j', (ip, title, fill) => {
    const { container } = render(<ResolverIcon ip={ip as string} />);
    // The component sets a `title` ATTRIBUTE on <svg> (no <title> child).
    expect(container.querySelector('svg')?.getAttribute('title')).toBe(title);
    if (fill) {
      expect(container.querySelector('svg')?.getAttribute('fill')).toBe(fill);
    }
  });

  it('matches by hostname substring too (cloudflare/google)', () => {
    const a = render(<ResolverIcon ip="one.cloudflare-dns..." />);
    expect(a.container.querySelector('svg')?.getAttribute('title')).toBe('Cloudflare Resolver');
    cleanup();
    const b = render(<ResolverIcon ip="dns.google" />);
    expect(b.container.querySelector('svg')?.getAttribute('title')).toBe('Google Resolver');
  });
});

describe('CnameChain', () => {
  const chain = [{ from: 'www.example.com.', to: 'example.com.' }];

  it('shows the resolved chain only at COMPLETE (non-NXDOMAIN)', () => {
    render(
      <CnameChain domain="www.example.com" playbackState="COMPLETE" isNxDomain={false} cnameChain={chain} recordType="A" />,
    );
    expect(screen.getByText(/CNAME alias: example\.com/)).toBeTruthy();
    expect(screen.getByText(/A Resolved/)).toBeTruthy();
  });

  it('photographs #49: an arbitrary terminal playbackState (SERVFAIL) shows no chain line', () => {
    render(
      <CnameChain domain="www.example.com" playbackState="SERVFAIL" isNxDomain={false} cnameChain={chain} recordType="A" />,
    );
    expect(screen.queryByText(/CNAME alias/)).toBeNull();
    expect(screen.getByText('www.example.com')).toBeTruthy();
  });

  it('shows the NXDOMAIN break line regardless of playbackState', () => {
    render(
      <CnameChain domain="nope.example.com" playbackState="NXDOMAIN" isNxDomain cnameChain={[]} recordType="A" />,
    );
    expect(screen.getByText(/NXDOMAIN \(Break\)/)).toBeTruthy();
  });
});

describe('HexViewer', () => {
  it('renders nothing for missing hex', () => {
    const { container } = render(<HexViewer hexString={undefined} />);
    expect(container.firstElementChild).toBeNull();
  });

  it('groups 16 bytes per row with offsets and ASCII translation', () => {
    const hex = Array.from({ length: 18 }, (_, i) => i.toString(16).padStart(2, '0')).join(' ');
    render(<HexViewer hexString={hex} />);
    expect(screen.getByText(/Raw UDP Packet — 18 bytes/)).toBeTruthy();
    expect(screen.getByText('0000')).toBeTruthy();
    expect(screen.getByText('0010')).toBeTruthy();
    // byte 0x41 ('A') case: printable ASCII passes through, control bytes become '.'
    cleanup();
    render(<HexViewer hexString="41 42 00 ff" />);
    expect(screen.getByText(/Raw UDP Packet — 4 bytes/)).toBeTruthy();
    expect(screen.getByText('AB..')).toBeTruthy();
  });
});

describe('InteractiveGrid', () => {
  it('tracks the mouse into CSS custom properties', () => {
    const { container } = render(<InteractiveGrid />);
    const accent = container.querySelector('.brutalist-grid-accent') as HTMLElement;
    expect(accent).toBeTruthy();
    fireEvent.mouseMove(window, { clientX: 10, clientY: 20 });
    expect(accent.style.getPropertyValue('--mouse-x')).toBe('10px');
    expect(accent.style.getPropertyValue('--mouse-y')).toBe('20px');
  });
});

describe('PayloadLogo', () => {
  it.each([
    ['inspect', 'payload-logo-inspect'],
    ['idle', 'payload-logo-idle'],
    ['none', ''],
  ])('animate=%j applies the matching class', (animate, cls) => {
    const { container } = render(<PayloadLogo size={48} animate={animate as 'inspect'} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.width).toBe('48px');
    expect(root.style.height).toBe('48px');
    if (cls) expect(root.className).toContain(cls);
  });
});

describe('HistoryDropdown', () => {
  const queries = [
    { domain: 'google.com', type: 'A' as const },
    { domain: 'github.com', type: 'MX' as const },
  ];

  it('renders null when hidden or empty', () => {
    const hidden = render(
      <HistoryDropdown showHistory={false} recentQueries={queries} highlightedIndex={-1} setHighlightedIndex={vi.fn()} handleRecentQueryClick={vi.fn()} clearRecentQueries={vi.fn()} setShowHistory={vi.fn()} />,
    );
    expect(hidden.container.firstElementChild).toBeNull();
    cleanup();
    const empty = render(
      <HistoryDropdown showHistory recentQueries={[]} highlightedIndex={-1} setHighlightedIndex={vi.fn()} handleRecentQueryClick={vi.fn()} clearRecentQueries={vi.fn()} setShowHistory={vi.fn()} />,
    );
    expect(empty.container.firstElementChild).toBeNull();
  });

  it('selects on mousedown, highlights on hover, and clears via footer button', () => {
    const onSelect = vi.fn();
    const onHighlight = vi.fn();
    const onClear = vi.fn();
    const onShow = vi.fn();
    render(
      <HistoryDropdown showHistory recentQueries={queries} highlightedIndex={1} setHighlightedIndex={onHighlight} handleRecentQueryClick={onSelect} clearRecentQueries={onClear} setShowHistory={onShow} />,
    );
    expect(screen.getByText('Recent Lookups')).toBeTruthy();
    expect(screen.getByText('github.com')).toBeTruthy();
    expect(screen.getByText('← ENTER')).toBeTruthy();
    fireEvent.mouseDown(screen.getByText('google.com'));
    expect(onSelect).toHaveBeenCalledWith(queries[0]);
    fireEvent.mouseEnter(screen.getByText('google.com').closest('div') as HTMLElement);
    expect(onHighlight).toHaveBeenCalledWith(0);
    fireEvent.mouseDown(screen.getByText('[Clear History]'));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onShow).toHaveBeenCalledWith(false);
  });
});

describe('BrutalistSelect', () => {
  it('shows the selected label (object and string option forms) and opens the option list', () => {
    const onChange = vi.fn();
    render(
      <BrutalistSelect
        label="Record Type"
        value="ALL"
        options={[{ value: 'ALL', label: 'BATCH ALL', className: 'font-bold' }, 'A', 'AAAA']}
        onChange={onChange}
      />,
    );
    expect(screen.getByText('Record Type')).toBeTruthy();
    expect(screen.getByText('BATCH ALL')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /BATCH ALL/ }));
    expect(screen.getByRole('button', { name: 'AAAA' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'A' }));
    expect(onChange).toHaveBeenCalledWith('A');
  });

  it('falls back to the raw value when no option matches, and closes on outside mousedown', async () => {
    render(<BrutalistSelect value="SYS" options={['A']} onChange={vi.fn()} />);
    expect(screen.getByText('SYS')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /SYS/ }));
    expect(screen.getByRole('button', { name: 'A' })).toBeTruthy();
    fireEvent.mouseDown(document.body);
    // Exit animation (AnimatePresence) unmounts asynchronously; the
    // trigger chevron loses its open rotation synchronously.
    expect(screen.getByText('▼').className).not.toContain('rotate-180');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'A' })).toBeNull());
  });
});
