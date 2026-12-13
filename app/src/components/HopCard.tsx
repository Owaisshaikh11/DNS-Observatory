import { useState, useEffect, useRef, memo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import FlagBadge from './FlagBadge';
import WaterfallBar from './WaterfallBar';
import RecordTable from './RecordTable';
import HexViewer from './HexViewer';
import CountryFlag from './CountryFlag';
import ResolverIcon from './ResolverIcon';
import { cleanOrg } from '../utils/layoutMath';
import type {
  CacheHitLocalResponsePacket,
  HopResponsePacket,
  HopType,
} from '../../shared/contracts';

/**
 * Consumption-subset hop view (the pcapExporter.PcapHop pattern):
 * card/inspector rendering reads only the fields below, and the
 * engine vs cache-hit hop variants differ in which packet subsets
 * they carry. `response` keeps the exact contract union because the
 * inspector hands the hop to exportHopPcap unchanged.
 */
interface HopCardParallelQuery {
  type: string;
  latencyMs: number;
  byteLength: number;
  rcode: string;
}

interface HopCardHop {
  id: string;
  type: HopType;
  label: string;
  server?: string | null;
  ip?: string | null;
  latencyMs: number;
  cumulativeMs: number;
  description: string;
  resolvedOverTcp?: boolean;
  geo?: { countryCode?: string | null; flag?: string; org?: string } | null;
  response?: HopResponsePacket | CacheHitLocalResponsePacket | null;
  parallelQueries?: HopCardParallelQuery[] | null;
}

interface HopCardProps {
  hop: HopCardHop;
  index: number;
  totalLatency: number;
  isSelected: boolean;
  onSelect: (hopId: string) => void;
  isReached?: boolean;
  isCompleted?: boolean;
  compact?: boolean;
}

function HopCard({ hop, index, totalLatency, isSelected, onSelect, isReached = true, isCompleted = true, compact = false }: HopCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [showHex, setShowHex] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const parallelQueries = hop.parallelQueries;

  const isClient = hop.type === 'CLIENT';

  // Auto-scroll and auto-expand when selected via SVG Tree node click
  useEffect(() => {
    if (isSelected && cardRef.current) {
      cardRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (!isClient) {
        const timer = setTimeout(() => {
          setExpanded(true);
        }, 0);
        return () => clearTimeout(timer);
      }
    }
  }, [isSelected, isClient]);

  const handleToggle = () => {
    if (!isClient && !compact && isCompleted) {
      setExpanded(!expanded);
    }
    onSelect(hop.id);
  };

  const showDnssec = hop.response?.dnssec && isCompleted && (
    hop.response.dnssec.rrsigPresent ||
    hop.response.dnssec.dnskeyPresent ||
    hop.response.dnssec.dsPresent
  );

  const isCname = hop.type === 'CNAME_REDIRECT';

  return (
    <div ref={cardRef} className="flex flex-col select-none mb-2.5 last:mb-0">
      {/* Card Border Container */}
      <div
        className={`border transition-all duration-200 ${isSelected
          ? isCname
            ? 'border-accent bg-accent text-white shadow-[2px_2px_0_0_#0D0D0D]'
            : 'border-ink bg-ink text-base shadow-[2.5px_2.5px_0_0_#FF4D00]'
          : 'border-ink bg-white hover:border-ink/80 hover:translate-y-[-0.5px] hover:shadow-[1px_1px_0_0_rgba(13,13,13,1)]'
          } ${!isReached ? 'opacity-30 pointer-events-none filter grayscale select-none' : ''
          }`}
      >
        {/* Main Row / Header: Redesigned into 5-column layout aligning with telemetry scale */}
        <div
          onClick={handleToggle}
          className="interactive grid grid-cols-[28px_1.2fr_1.5fr_64px_68px] gap-3 p-2 items-center select-none cursor-pointer"
        >
          {/* Step Badge */}
          <div
            className={`w-6 h-6 flex items-center justify-center border font-mono text-[9.5px] font-bold select-none ${isSelected
              ? 'border-base bg-base text-ink'
              : isClient
                ? 'border-ink bg-ink/10 text-ink/60'
                : hop.type === 'AUTH' || hop.response?.flags?.includes('AA')
                  ? 'border-accent bg-accent text-white'
                  : 'border-ink bg-ink text-white'
              }`}
          >
            {index + 1}
          </div>

          {/* Server Details */}
          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] select-none flex items-center justify-center">
                {isClient ? '🖥️' : hop.type === 'LOCAL' ? (
                  <ResolverIcon ip={hop.ip} className="w-3.5 h-3.5" />
                ) : (
                  <CountryFlag countryCode={hop.geo?.countryCode} fallbackFlag={hop.geo?.flag} />
                )}
              </span>
              <span className={`font-display text-[9.5px] font-black uppercase tracking-tight truncate ${isSelected ? 'text-white' : 'text-ink'}`}>
                {hop.label}
              </span>
              {hop.response?.flags?.includes('AA') && isCompleted && (
                <span className={`font-mono text-[6.5px] px-0.5 font-bold select-none leading-none ${isSelected ? 'bg-base text-ink' : 'bg-accent text-white'}`}>
                  AUTH
                </span>
              )}
              {showDnssec && (
                <span
                  className="text-[9px] select-none cursor-help leading-none shrink-0"
                  title="DNSSEC Verified"
                >
                  🔒
                </span>
              )}
            </div>
            <div className={`font-mono text-[7.5px] truncate ${isSelected ? 'text-white/60' : 'opacity-40 text-ink'}`}>
              {hop.server && `${hop.server.split('.')[0]} · `}
              {hop.ip}
            </div>
            {hop.geo?.org && (
              <div className={`font-mono text-[6.5px] truncate ${isSelected ? 'text-white/40' : 'text-ink/30'} mt-0.5 font-medium`}>
                {cleanOrg(hop.geo.org)}
              </div>
            )}
          </div>

          {/* Proportional Latency Bar */}
          {hop.latencyMs > 0 && isCompleted ? (
            <WaterfallBar
              latencyMs={hop.latencyMs}
              cumulativeMs={hop.cumulativeMs}
              totalMs={totalLatency}
            />
          ) : (
            <div className={`h-2.5 border relative overflow-hidden ${isSelected ? 'bg-white/10 border-white/10' : 'bg-ink/5 border-ink/10'}`} />
          )}

          {/* RTT Display */}
          <div className="flex flex-col items-end gap-0.5 min-w-0">
            <div className={`font-mono text-[10px] font-bold text-right select-text ${isSelected ? 'text-white' : 'text-accent'}`}>
              {isCompleted ? `${hop.latencyMs}ms` : '--'}
            </div>
            {hop.resolvedOverTcp && isCompleted && (
              <span className={`font-mono text-[6.5px] px-1 py-px border border-dashed select-none font-bold leading-none ${isSelected ? 'border-white/50 bg-white/10 text-white' : 'border-orange-500 bg-orange-500/5 text-orange-600'}`}>
                TCP
              </span>
            )}
          </div>

          {/* Status + Expand Arrow */}
          <div className="text-right flex items-center justify-end select-none">
            {hop.response?.rcode && isCompleted ? (
              <span
                className={`font-mono text-[8px] font-bold px-1.5 py-0.5 border ${isSelected
                  ? 'border-white/30 bg-white/10 text-white'
                  : hop.response.rcode === 'NOERROR'
                    ? 'border-green-500/30 bg-green-500/5 text-green-600'
                    : 'border-red-500/30 bg-red-500/5 text-red-600'
                  }`}
              >
                {hop.response.rcode}
              </span>
            ) : (
              <span className="font-mono text-[8px] opacity-45 px-1.5 py-0.5 border border-dashed select-none text-ink/65">
                PENDING
              </span>
            )}
          </div>
        </div>

        {/* Action/Trace Step Description */}
        {!compact && (
          <div className="font-mono text-[9px] opacity-50 px-[48px] pb-3.5 leading-relaxed select-text">
            {hop.description}
          </div>
        )}

        {/* Detailed Dropdown Panel */}
        <AnimatePresence initial={false}>
          {!compact && expanded && hop.response && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              className="overflow-hidden border-t border-ink/10 bg-base/5"
            >
              <div className="p-4 flex flex-col gap-4">
                {/* Response Flags Row */}
                {hop.response.flags && hop.response.flags.length > 0 && (
                  <div>
                    <div className="font-mono text-[8px] text-ink/35 uppercase tracking-wider mb-1">
                      ;; Response Flags
                    </div>
                    <div className="flex flex-wrap gap-1 items-center">
                      {hop.response.flags.map((f) => (
                        <FlagBadge key={f} flag={f} />
                      ))}
                      <span className="font-mono text-[8.5px] text-ink/30 ml-2">
                        RCODE: {hop.response.rcode}
                      </span>
                    </div>
                  </div>
                )}

                {/* DNSSEC Sign Verification Box */}
                {showDnssec && (
                  <div className="flex items-center gap-2 border border-green-500/30 bg-green-500/5 px-3 py-2 sharp-border">
                    <span className="text-[14px]">🔒</span>
                    <div className="flex flex-col">
                      <span className="font-mono text-[9px] font-bold text-success uppercase tracking-wider leading-none">
                        DNSSEC Signature Present
                      </span>
                      <span className="font-mono text-[7.5px] opacity-50 mt-0.5">
                        Found records:{' '}
                        {[
                          hop.response.dnssec.rrsigPresent && 'RRSIG',
                          hop.response.dnssec.dnskeyPresent && 'DNSKEY',
                          hop.response.dnssec.dsPresent && 'DS',
                        ]
                          .filter(Boolean)
                          .join(' + ')}
                      </span>
                    </div>
                  </div>
                )}

                {/* Parallel Queries Timing Breakdown */}
                {parallelQueries && parallelQueries.length > 1 && (
                  <div className="border border-ink/20 p-2.5 bg-base/40 flex flex-col gap-2">
                    <div className="font-mono text-[8px] text-ink/40 uppercase tracking-widest font-bold select-none">
                      ;; Parallel Queries Timing Breakdown
                    </div>
                    <div className="flex flex-col gap-2.5">
                      {parallelQueries.map((sub, sidx) => {
                        const maxLat = Math.max(...parallelQueries.map(q => q.latencyMs), 1);
                        const pct = (sub.latencyMs / maxLat) * 100;
                        return (
                          <div key={sidx} className="grid grid-cols-[36px_1fr_40px_48px] gap-2 items-center font-mono text-[9px]">
                            <div className="font-bold text-accent">{sub.type}</div>
                            <div className="w-full h-2 bg-ink/5 border border-ink/10 relative overflow-hidden">
                              <div
                                className="absolute top-0 bottom-0 left-0 bg-accent transition-all duration-300"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <div className="text-right font-medium text-ink/80">{sub.latencyMs}ms</div>
                            <div className="text-right font-bold text-ink/45 text-[8.5px]">
                              {sub.rcode === 'TIMEOUT' ? 'TIMEOUT' : `${sub.byteLength}B`}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Section: Answers */}
                {hop.response.answers && hop.response.answers.length > 0 && (
                  <div>
                    <div className="font-mono text-[8px] text-ink/35 uppercase tracking-wider mb-1.5">
                      ;; Answer Section ({hop.response.answers.length})
                    </div>
                    <RecordTable
                      records={hop.response.answers}
                      accent={true}
                    />
                  </div>
                )}

                {/* Section: Authority */}
                {hop.response.authority && hop.response.authority.length > 0 && (
                  <div>
                    <div className="font-mono text-[8px] text-ink/35 uppercase tracking-wider mb-1.5">
                      ;; Authority Section ({hop.response.authority.length})
                    </div>
                    <RecordTable
                      records={hop.response.authority}
                      accent={false}
                    />
                  </div>
                )}

                {/* Section: Additional */}
                {hop.response.additional && hop.response.additional.length > 0 && (
                  <div>
                    <div className="font-mono text-[8px] text-ink/35 uppercase tracking-wider mb-1.5">
                      ;; Additional Section ({hop.response.additional.length})
                    </div>
                    <RecordTable
                      records={hop.response.additional}
                      accent={false}
                    />
                  </div>
                )}

                {/* Section: Raw Hex Bytes collapsible */}
                {hop.response.rawHex && (
                  <div className="mt-1">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowHex(!showHex);
                      }}
                      className="font-mono text-[8.5px] font-bold px-2 py-1 bg-ink text-base border border-ink tracking-wider uppercase hover:bg-accent hover:border-accent transition-colors duration-150 cursor-pointer"
                    >
                      {showHex ? '▲ Hide Packet Bytes' : '▼ Raw Packet Bytes'}
                    </button>
                    <AnimatePresence>
                      {showHex && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden mt-2"
                        >
                          <HexViewer hexString={hop.response.rawHex} />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export default memo(HopCard);
