// @vitest-environment jsdom
/**
 * Characterization fixtures for RecordTable / RecordSection
 * (Phase 7, #26), pinned against unconverted JSX behavior (#14 Q32).
 * TTL expectations rely on the store's completedAt being null, which
 * pins useCountdownTtl's elapsed-seconds read at 0.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import RecordTable from '../../app/src/components/RecordTable';
import RecordSection from '../../app/src/components/RecordSection';
import { useTraceStore } from '../../app/src/stores/useTraceStore';
import { makeRecord } from './fixtures/trace-fixtures';

beforeEach(() => {
  useTraceStore.setState({ completedAt: null });
});

afterEach(() => cleanup());

describe('RecordTable', () => {
  it('renders the empty placeholder for missing/empty records', () => {
    const empty = render(<RecordTable records={[]} />);
    expect(screen.getByText(';; [ Empty ]')).toBeTruthy();
    cleanup();
    render(<RecordTable records={undefined} />);
    expect(screen.getByText(';; [ Empty ]')).toBeTruthy();
  });

  it('renders name/type/TTL/value rows with a copy affordance', () => {
    render(
      <RecordTable
        records={[
          makeRecord({ value: '93.184.216.34', ttl: 300 }),
          makeRecord({
            name: 'example.com.',
            typeNum: 15,
            typeName: 'MX',
            value: { preference: 10, exchange: 'mail.example.com.' },
            ttl: 600,
          }),
        ]}
      />,
    );
    expect(screen.getAllByText('example.com.').length).toBeGreaterThan(0);
    expect(screen.getByText('TTL 300')).toBeTruthy();
    expect(screen.getByText('TTL 600')).toBeTruthy();
    expect(screen.getByText('10 mail.example.com.')).toBeTruthy();
    expect(screen.getAllByText('[COPY]').length).toBe(2);
  });

  it('marks a zero-TTL row EXPIRED and drops its copy button', () => {
    render(<RecordTable records={[makeRecord({ ttl: 0 })]} />);
    expect(screen.getByText('TTL 0')).toBeTruthy();
    expect(screen.getByText('EXPIRED')).toBeTruthy();
    expect(screen.queryByText('[COPY]')).toBeNull();
  });

  it('accents the type column only when accent is set', () => {
    const plain = render(<RecordTable records={[makeRecord()]} accent={false} />);
    expect(plain.container.querySelector('.text-ink\\/80')).toBeTruthy();
    cleanup();
    const accented = render(<RecordTable records={[makeRecord()]} accent />);
    expect(accented.container.querySelector('.text-accent')).toBeTruthy();
  });
});

describe('RecordSection', () => {
  const a1 = makeRecord({ value: '93.184.216.34' });
  const a2 = makeRecord({ value: '93.184.216.35' });
  const mx = makeRecord({
    typeNum: 15,
    typeName: 'MX',
    value: { preference: 10, exchange: 'mail.example.com.' },
  });

  it('shows the three section headers with empty placeholders', () => {
    render(
      <RecordSection
        domain="example.com"
        recordType="A"
        answers={[]}
        authorityRecords={[]}
        additionalRecords={[]}
        isNxDomain={false}
        onAppendQuery={vi.fn()}
      />,
    );
    expect(screen.getByText(':: Answer Section')).toBeTruthy();
    expect(screen.getByText(':: Authority Section')).toBeTruthy();
    expect(screen.getByText(':: Additional Section')).toBeTruthy();
    expect(screen.getAllByText('No records found.').length).toBe(3);
  });

  it('groups by type, always shows the first record, and expands the rest on demand', async () => {
    render(
      <RecordSection
        domain="example.com"
        recordType="ALL"
        answers={[a1, a2, mx]}
        authorityRecords={[]}
        additionalRecords={[]}
        isNxDomain={false}
        onAppendQuery={vi.fn()}
      />,
    );
    expect(screen.getByText(':: A records')).toBeTruthy();
    expect(screen.getByText('(2)')).toBeTruthy();
    expect(screen.getByText('93.184.216.34')).toBeTruthy();
    expect(screen.queryByText('93.184.216.35')).toBeNull();
    fireEvent.click(screen.getByText('[+] EXPAND +1 MORE RECORDS'));
    expect(screen.getByText('93.184.216.35')).toBeTruthy();
    expect(screen.getByText('[-] COLLAPSE 1 RECORDS')).toBeTruthy();
    fireEvent.click(screen.getByText('[-] COLLAPSE 1 RECORDS'));
    // Label flips synchronously; AnimatePresence unmounts after the exit animation.
    expect(screen.getByText('[+] EXPAND +1 MORE RECORDS')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('93.184.216.35')).toBeNull());
  });

  it('shows the RFC 8482 synthetic-batch banner only for recordType ALL', () => {
    render(
      <RecordSection
        domain="example.com"
        recordType="ALL"
        answers={[a1]}
        authorityRecords={[]}
        additionalRecords={[]}
        isNxDomain={false}
        onAppendQuery={vi.fn()}
      />,
    );
    expect(screen.getByText('SYNTHETIC BATCH INFO')).toBeTruthy();
    expect(screen.getByText(/RFC 8482/)).toBeTruthy();
    cleanup();
    render(
      <RecordSection
        domain="example.com"
        recordType="A"
        answers={[a1]}
        authorityRecords={[]}
        additionalRecords={[]}
        isNxDomain={false}
        onAppendQuery={vi.fn()}
      />,
    );
    expect(screen.queryByText('SYNTHETIC BATCH INFO')).toBeNull();
  });

  it('offers alternate-type queries excluding the current type, and hides them on NXDOMAIN', () => {
    const onAppendQuery = vi.fn();
    render(
      <RecordSection
        domain="example.com"
        recordType="A"
        answers={[a1]}
        authorityRecords={[]}
        additionalRecords={[]}
        isNxDomain={false}
        onAppendQuery={onAppendQuery}
      />,
    );
    expect(screen.queryByRole('button', { name: '+ A' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ MX' }));
    expect(onAppendQuery).toHaveBeenCalledWith('MX');
    fireEvent.click(screen.getByRole('button', { name: 'BATCH ALL' }));
    expect(onAppendQuery).toHaveBeenCalledWith('ALL');
    cleanup();
    render(
      <RecordSection
        domain="nope.example.com"
        recordType="A"
        answers={[]}
        authorityRecords={[]}
        additionalRecords={[]}
        isNxDomain
        onAppendQuery={onAppendQuery}
      />,
    );
    expect(screen.queryByText('Query Alternate Type')).toBeNull();
  });

  it('toggles object values between formatted text and raw JSON', () => {
    render(
      <RecordSection
        domain="example.com"
        recordType="MX"
        answers={[mx]}
        authorityRecords={[]}
        additionalRecords={[]}
        isNxDomain={false}
        onAppendQuery={vi.fn()}
      />,
    );
    expect(screen.getByText('JSON')).toBeTruthy();
    fireEvent.click(screen.getByText('JSON'));
    expect(screen.getByText('TEXT')).toBeTruthy();
    expect(screen.getByText(JSON.stringify(mx.value))).toBeTruthy();
  });
});
