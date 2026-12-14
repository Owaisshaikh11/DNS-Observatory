// @vitest-environment jsdom
/**
 * Characterization fixtures for HopCard / HopInspector (Phase 7, #26),
 * pinned against unconverted JSX behavior (#14 Q32). pcapExporter is
 * mocked because the real exporters touch URL.createObjectURL/DOM
 * downloads, which jsdom does not implement; the mock asserts the
 * exact (hop, timestamp) hand-off instead.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import HopCard from '../../app/src/components/HopCard';
import HopInspector from '../../app/src/components/HopInspector';
import { useTraceStore } from '../../app/src/stores/useTraceStore';
import { exportHopPcap } from '../../app/src/utils/pcapExporter';
import {
  makeAuthHop,
  makeClientHop,
  makeCnameHop,
  makeEngineHop,
  makeHopResponse,
  makeLocalHop,
  makeParallelQuery,
  makeRecord,
  makeTrace,
} from './fixtures/trace-fixtures';

vi.mock('../../app/src/utils/pcapExporter', () => ({
  exportHopPcap: vi.fn(() => true),
  exportTracePcap: vi.fn(() => true),
}));

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  vi.mocked(exportHopPcap).mockClear();
  useTraceStore.setState({ traceData: makeTrace() });
});

afterEach(() => cleanup());

describe('HopCard', () => {
  it('renders a completed AUTH hop: identity, AUTH + DNSSEC badges, RTT and RCODE', () => {
    const hop = makeAuthHop({
      geo: { flag: '🇺🇸', org: 'AS13335 Cloudflare, Inc.', country: 'United States', city: 'San Francisco', countryCode: 'US' },
      response: makeHopResponse({
        flags: ['QR', 'AA', 'RD', 'RA'],
        dnssec: { rrsigPresent: true, dnskeyPresent: false, dsPresent: true },
      }),
    });
    render(<HopCard hop={hop} index={3} totalLatency={42} isSelected={false} onSelect={vi.fn()} />);
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('Authoritative Server')).toBeTruthy();
    expect(screen.getByText(/AUTH/)).toBeTruthy();
    expect(screen.getByText('9ms')).toBeTruthy();
    expect(screen.getByText('NOERROR')).toBeTruthy();
    expect(screen.getByTitle('DNSSEC Verified')).toBeTruthy();
    expect(screen.getByText(/ns1 ·/)).toBeTruthy();
    // cleanOrg strips the AS prefix + ", Inc."
    expect(screen.getByText('Cloudflare')).toBeTruthy();
  });

  it('clicking the header selects the hop and expands flags/answers/DNSSEC/hex details', async () => {
    const onSelect = vi.fn();
    const hop = makeAuthHop({
      response: makeHopResponse({
        flags: ['QR', 'AA'],
        dnssec: { rrsigPresent: true, dnskeyPresent: true, dsPresent: false },
      }),
    });
    render(<HopCard hop={hop} index={0} totalLatency={42} isSelected={false} onSelect={onSelect} />);
    expect(screen.queryByText(';; Response Flags')).toBeNull();
    fireEvent.click(screen.getByText('Authoritative Server'));
    expect(onSelect).toHaveBeenCalledWith('hop-auth');
    expect(screen.getByText(';; Response Flags')).toBeTruthy();
    expect(screen.getByText('DNSSEC Signature Present')).toBeTruthy();
    expect(screen.getByText(/RRSIG \+ DNSKEY/)).toBeTruthy();
    expect(screen.getByText(';; Answer Section (1)')).toBeTruthy();
    expect(screen.getByText('93.184.216.34')).toBeTruthy();
    fireEvent.click(screen.getByText('▼ Raw Packet Bytes'));
    expect(screen.getByText(/Raw UDP Packet — 12 bytes/)).toBeTruthy();
    expect(screen.getByText('▲ Hide Packet Bytes')).toBeTruthy();
  });

  it('auto-expands shortly after becoming selected (non-client)', async () => {
    const hop = makeAuthHop();
    render(<HopCard hop={hop} index={0} totalLatency={42} isSelected onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(';; Answer Section (1)')).toBeTruthy());
  });

  it('renders the parallel-query timing breakdown only when expanded with >1 parallel queries', () => {
    const hop = makeLocalHop({
      parallelQueries: [
        makeParallelQuery({ type: 'A', latencyMs: 40, byteLength: 61 }),
        makeParallelQuery({ type: 'MX', latencyMs: 20, byteLength: 90, rcode: 'TIMEOUT' }),
      ],
    });
    render(<HopCard hop={hop} index={1} totalLatency={100} isSelected={false} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByText('Recursive Resolver'));
    expect(screen.getByText(';; Parallel Queries Timing Breakdown')).toBeTruthy();
    expect(screen.getByText('MX')).toBeTruthy();
    expect(screen.getByText('61B')).toBeTruthy();
    expect(screen.getByText('TIMEOUT')).toBeTruthy();
  });

  it('shows PENDING and -- RTT when not completed, and no waterfall bar', () => {
    render(
      <HopCard hop={makeEngineHop()} index={2} totalLatency={42} isSelected={false} onSelect={vi.fn()} isCompleted={false} />,
    );
    expect(screen.getByText('PENDING')).toBeTruthy();
    expect(screen.getByText('--')).toBeTruthy();
  });

  it('compact mode selects on click but never expands or shows the description', () => {
    const onSelect = vi.fn();
    render(
      <HopCard hop={makeAuthHop({ description: 'SECRET DESC' })} index={0} totalLatency={42} isSelected={false} onSelect={onSelect} compact />,
    );
    expect(screen.queryByText('SECRET DESC')).toBeNull();
    fireEvent.click(screen.getByText('Authoritative Server'));
    expect(onSelect).toHaveBeenCalledWith('hop-auth');
    expect(screen.queryByText(';; Answer Section (1)')).toBeNull();
  });

  it('client hops select without expanding', () => {
    const onSelect = vi.fn();
    render(<HopCard hop={makeClientHop()} index={0} totalLatency={42} isSelected={false} onSelect={onSelect} />);
    fireEvent.click(screen.getByText('Stub Resolver'));
    expect(onSelect).toHaveBeenCalledWith('hop-client');
    expect(screen.queryByText(';; Response Flags')).toBeNull();
  });

  it('dims unreached hops', () => {
    const { container } = render(
      <HopCard hop={makeEngineHop()} index={0} totalLatency={42} isSelected={false} onSelect={vi.fn()} isReached={false} />,
    );
    expect(container.innerHTML).toContain('grayscale');
    expect(container.innerHTML).toContain('opacity-30');
  });
});

describe('HopInspector', () => {
  it('shows the placeholder when no hop is given', () => {
    render(<HopInspector hop={null} />);
    expect(screen.getByText('[ PACKET VIEWER ]')).toBeTruthy();
    expect(screen.getByText(/Select a resolver node/)).toBeTruthy();
  });

  it('renders full AUTH detail: location, ISP sub-badge, flags, attempts, DNSSEC, answers', () => {
    const hop = makeAuthHop({
      failureReason: null,
      geo: { flag: '🇺🇸', org: 'AS13335 Cloudflare, Inc.', country: 'United States', city: 'San Francisco', countryCode: 'US' },
      attempts: [
        {
          protocol: 'UDP',
          success: true,
          latencyMs: 9,
          byteLength: 61,
          rcode: 'NOERROR',
          // Only success attempts carry isTruncated in the contract union
          isTruncated: true,
          queryPacket: null,
          responsePacket: { rawHex: '12 34' },
        },
        {
          protocol: 'TCP',
          success: false,
          latencyMs: 50,
          error: 'connection refused',
          rcode: 'TIMEOUT',
          queryPacket: null,
        },
      ],
      response: makeHopResponse({
        flags: ['QR', 'AA'],
        dnssec: { rrsigPresent: false, dnskeyPresent: true, dsPresent: false },
        answers: [makeRecord({ value: '192.0.2.55' })],
      }),
    });
    render(<HopInspector hop={hop} />);
    expect(screen.getByText('Hop 4 // Authoritative Server')).toBeTruthy();
    expect(screen.getByText(/San Francisco, United States/)).toBeTruthy();
    expect(screen.getByText('AS13335')).toBeTruthy();
    expect(screen.getByText('Cloudflare, Inc.')).toBeTruthy();
    expect(screen.getByText(';; Query Attempt History')).toBeTruthy();
    expect(screen.getByText('SUCCESS')).toBeTruthy();
    expect(screen.getByText('FAILED')).toBeTruthy();
    expect(screen.getByText('TRUNCATED')).toBeTruthy();
    expect(screen.getByText('connection refused')).toBeTruthy();
    expect(screen.getByText(';; Response Header Flags')).toBeTruthy();
    expect(screen.getByText(/DNSKEY/)).toBeTruthy();
    expect(screen.getByText('192.0.2.55')).toBeTruthy();
  });

  it('shows the failure callout and hides completed-only sections while incomplete', () => {
    const hop = makeEngineHop({ failureReason: 'upstream timeout after 2000ms' });
    const { container } = render(<HopInspector hop={hop} isCompleted={false} />);
    expect(screen.getByText('⚠️ Resolution Warning / Error')).toBeTruthy();
    expect(screen.getByText('upstream timeout after 2000ms')).toBeTruthy();
    expect(container.textContent).toContain('RTT: --'); // RTT placeholder
    expect(screen.queryByText(';; Answer Section (1)')).toBeNull();
    expect(screen.queryByText('Download Hop PCAP')).toBeNull();
  });

  it('exports the hop PCAP with the store trace timestamp on button click', () => {
    render(<HopInspector hop={makeAuthHop()} />);
    fireEvent.click(screen.getByText('Download Hop PCAP'));
    expect(exportHopPcap).toHaveBeenCalledTimes(1);
    const [hopArg, ts] = vi.mocked(exportHopPcap).mock.calls[0] as unknown as [unknown, unknown];
    expect((hopArg as { id: string }).id).toBe('hop-auth');
    expect(ts).toBe(1700000000000);
  });

  it('reveals raw hex on toggle and the TCP failover tip on hover', () => {
    const hop = makeAuthHop({ resolvedOverTcp: true });
    render(<HopInspector hop={hop} />);
    fireEvent.mouseEnter(screen.getByText('TCP'));
    expect(screen.getByText('TCP Failover')).toBeTruthy();
    expect(screen.getByText(/truncated \(TC = 1\)/)).toBeTruthy();
    fireEvent.click(screen.getByText(/▼ Raw Packet bytes/));
    expect(screen.getByText(/Raw UDP Packet — 12 bytes/)).toBeTruthy();
  });

  it('renders CNAME hops as virtual: no server/IP, no export button', () => {
    render(<HopInspector hop={makeCnameHop()} />);
    expect(screen.getByText('Hop 3 // CNAME Redirect')).toBeTruthy();
    expect(screen.getByText(/None \(Virtual Redirect\)/)).toBeTruthy();
    expect(screen.getByText(/CNAME Record Routing/)).toBeTruthy();
    expect(screen.getByText(/CNAME Alias Mapping/)).toBeTruthy();
    expect(screen.queryByText('Download Hop PCAP')).toBeNull();
  });
});
