import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, Package, Route, Search, X } from 'lucide-react';
import { api } from '../lib/api';
import { useRouter } from '../lib/router';
import { formatINR } from '../types';
import { ListRowsSkeleton } from './Skeleton';
import { StatusBadge } from './StatusBadge';

interface SearchLoadItem {
  id: string;
  code: string;
  route: string;
  material: string;
  weightMt: number;
  status: string;
  budgetPaise: number;
  targetUrl: string;
}

interface SearchTripItem {
  id: string;
  bookingCode: string;
  loadCode: string;
  route: string;
  vehicleRegNo: string;
  etaText: string;
  status: string;
  targetUrl: string;
}

interface SearchTransporterItem {
  id: string;
  name: string;
  city: string;
  rating: number;
  kyc: string;
  vehicleCount: number;
  targetUrl: string;
}

interface SearchResponse {
  loads: SearchLoadItem[];
  trips: SearchTripItem[];
  transporters: SearchTransporterItem[];
}

interface FlatResult {
  key: string;
  targetUrl: string;
}

export function GlobalSearch() {
  const { navigate } = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<SearchResponse>({
    loads: [],
    trips: [],
    transporters: [],
  });
  const [activeIndex, setActiveIndex] = useState(-1);

  const flatItems = useMemo<FlatResult[]>(() => {
    return [
      ...results.loads.map((l) => ({ key: `load-${l.id}`, targetUrl: l.targetUrl })),
      ...results.trips.map((t) => ({ key: `trip-${t.id}`, targetUrl: t.targetUrl })),
      ...results.transporters.map((tr) => ({ key: `tr-${tr.id}`, targetUrl: tr.targetUrl })),
    ];
  }, [results]);

  // Cmd/Ctrl + K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setMobileOpen(true);
        setOpen(true);
        setTimeout(() => inputRef.current?.focus(), 20);
      } else if (e.key === 'Escape') {
        setOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Outside click dismiss
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  // Debounced search query
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults({ loads: [], trips: [], transporters: [] });
      setLoading(false);
      setError(null);
      setActiveIndex(-1);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    const timer = setTimeout(async () => {
      try {
        const res = await api<SearchResponse>(`/search?q=${encodeURIComponent(trimmed)}`);
        if (!cancelled) {
          setResults(res);
          setActiveIndex(0);
        }
      } catch (err) {
        if (!cancelled) {
          setError((err as Error).message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const handleSelect = (url: string) => {
    setOpen(false);
    setMobileOpen(false);
    setQuery('');
    navigate(url);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || flatItems.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? flatItems.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0 && flatItems[activeIndex]) {
      e.preventDefault();
      handleSelect(flatItems[activeIndex].targetUrl);
    }
  };

  const totalCount =
    results.loads.length + results.trips.length + results.transporters.length;

  const renderDropdown = () => {
    if (!open || !query.trim()) return null;

    let runningIndex = -1;

    return (
      <div
        role="listbox"
        aria-label="Global search results"
        className="absolute left-0 right-0 top-full mt-2 bg-white text-[#191c1e] border border-[#e0e3e6] rounded-xl shadow-xl overflow-hidden z-50 max-h-[70vh] overflow-y-auto"
      >
        {loading ? (
          <ListRowsSkeleton rows={3} />
        ) : error ? (
          <div className="p-4 text-xs text-[#ba1a1a]">{error}</div>
        ) : totalCount === 0 ? (
          <div className="p-5 text-center space-y-1">
            <div className="text-sm font-semibold text-[#001633]">No matching records</div>
            <div className="text-xs text-[#74777f]">
              Try a load ID (GW-2026-00418), trip ID (trip-1), booking ref (BK-2026-0188), or
              transporter name.
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#e0e3e6]">
            {results.loads.length > 0 && (
              <div>
                <div className="px-3.5 py-2 bg-[#f2f4f7] text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                  Loads ({results.loads.length})
                </div>
                {results.loads.map((l) => {
                  runningIndex += 1;
                  const idx = runningIndex;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => handleSelect(l.targetUrl)}
                      className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        active ? 'bg-[#d5e3ff]/40' : 'hover:bg-[#f7f9fc]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Package className="w-4 h-4 text-[#3e608b] mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-[#001633]">{l.code}</span>
                            <span className="text-[#44474e] truncate">{l.route}</span>
                          </div>
                          <div className="text-[11px] text-[#74777f] truncate tabular-nums">
                            {l.material} · {l.weightMt} MT · {formatINR(l.budgetPaise)}
                          </div>
                        </div>
                      </div>
                      <StatusBadge status={l.status} />
                    </button>
                  );
                })}
              </div>
            )}

            {results.trips.length > 0 && (
              <div>
                <div className="px-3.5 py-2 bg-[#f2f4f7] text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                  Trips ({results.trips.length})
                </div>
                {results.trips.map((t) => {
                  runningIndex += 1;
                  const idx = runningIndex;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleSelect(t.targetUrl)}
                      className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        active ? 'bg-[#d5e3ff]/40' : 'hover:bg-[#f7f9fc]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Route className="w-4 h-4 text-[#da7912] mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-[#001633]">{t.id}</span>
                            <span className="text-[#74777f]">·</span>
                            <span className="font-mono text-[#3e608b]">{t.bookingCode}</span>
                            <span className="text-[#44474e] truncate">{t.route}</span>
                          </div>
                          <div className="text-[11px] text-[#74777f] truncate">
                            {t.vehicleRegNo} · {t.etaText}
                          </div>
                        </div>
                      </div>
                      <StatusBadge status={t.status} />
                    </button>
                  );
                })}
              </div>
            )}

            {results.transporters.length > 0 && (
              <div>
                <div className="px-3.5 py-2 bg-[#f2f4f7] text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                  Transporters ({results.transporters.length})
                </div>
                {results.transporters.map((tr) => {
                  runningIndex += 1;
                  const idx = runningIndex;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => handleSelect(tr.targetUrl)}
                      className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        active ? 'bg-[#d5e3ff]/40' : 'hover:bg-[#f7f9fc]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Building2 className="w-4 h-4 text-[#218653] mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#001633] truncate">
                            {tr.name}
                          </div>
                          <div className="text-[11px] text-[#74777f] tabular-nums">
                            {tr.city} · ★ {tr.rating.toFixed(1)} · {tr.vehicleCount} vehicle(s)
                          </div>
                        </div>
                      </div>
                      <StatusBadge status={tr.kyc} />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Desktop / Tablet Inline Search */}
      <div ref={containerRef} className="hidden md:block relative flex-1 max-w-md">
        <div className="relative flex items-center">
          <Search
            className="w-4 h-4 text-[#afc7f3] pointer-events-none absolute left-3"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Search load ID, trip ID, or transporter..."
            aria-label="Global search for load IDs, trip IDs, or transporters"
            className="w-full h-9 pl-9 pr-16 rounded-lg bg-[#102b4e] border border-[#3e608b]/80 text-xs text-white placeholder-[#afc7f3] focus:bg-white focus:text-[#191c1e] focus:placeholder-[#74777f] focus:outline-none focus:ring-2 focus:ring-[#afc7f3] transition-colors"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="absolute right-2.5 p-0.5 text-[#afc7f3] hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd className="hidden xl:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-[#afc7f3] bg-[#001633]/60 border border-[#3e608b]/60 rounded absolute right-2.5 pointer-events-none">
              ⌘K
            </kbd>
          )}
        </div>
        {renderDropdown()}
      </div>

      {/* Mobile Compact Search Trigger */}
      <button
        type="button"
        onClick={() => {
          setMobileOpen(true);
          setOpen(true);
        }}
        aria-label="Open global search"
        className="md:hidden p-1.5 sm:p-2 rounded-lg text-[#d5e3ff] hover:bg-[#102b4e] cursor-pointer shrink-0"
      >
        <Search className="w-4 h-4" />
      </button>

      {/* Mobile Search Overlay */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 bg-[#001633]/60 p-4 flex flex-col">
          <div className="bg-white rounded-xl border border-[#e0e3e6] p-3 shadow-xl space-y-2">
            <div className="flex items-center gap-2">
              <Search className="w-4 h-4 text-[#3e608b] shrink-0" />
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOpen(true);
                }}
                onKeyDown={handleInputKeyDown}
                placeholder="Search load ID, trip ID, or transporter..."
                className="flex-1 h-10 text-sm text-[#191c1e] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setOpen(false);
                }}
                aria-label="Close search"
                className="p-1.5 text-[#44474e]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {query.trim() && (
              <div className="relative">
                <div className="border-t border-[#e0e3e6] max-h-[60vh] overflow-y-auto">
                  {loading ? (
                    <ListRowsSkeleton rows={3} />
                  ) : totalCount === 0 ? (
                    <div className="p-4 text-xs text-[#74777f] text-center">
                      No matching loads, trips, or transporters.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#e0e3e6]">
                      {results.loads.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => handleSelect(l.targetUrl)}
                          className="w-full py-2.5 px-2 text-left flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-mono text-xs font-bold text-[#001633]">{l.code}</div>
                            <div className="text-xs text-[#44474e] truncate">{l.route}</div>
                          </div>
                          <StatusBadge status={l.status} />
                        </button>
                      ))}
                      {results.trips.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleSelect(t.targetUrl)}
                          className="w-full py-2.5 px-2 text-left flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-mono text-xs font-bold text-[#001633]">{t.id}</div>
                            <div className="text-xs text-[#44474e] truncate">
                              {t.vehicleRegNo} · {t.route}
                            </div>
                          </div>
                          <StatusBadge status={t.status} />
                        </button>
                      ))}
                      {results.transporters.map((tr) => (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() => handleSelect(tr.targetUrl)}
                          className="w-full py-2.5 px-2 text-left flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#001633] truncate">
                              {tr.name}
                            </div>
                            <div className="text-xs text-[#44474e]">{tr.city}</div>
                          </div>
                          <StatusBadge status={tr.kyc} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
