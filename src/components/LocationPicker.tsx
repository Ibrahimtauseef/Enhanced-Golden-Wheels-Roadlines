import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, MapPin, Search, X } from 'lucide-react';
import {
  ALL_INDIA_LOCATION_OPTIONS,
  INDIA_STATES_DIRECTORY,
  type IndiaLocationOption,
} from '../data/indiaLocations';

export function LocationPicker({
  id,
  label,
  value,
  onChange,
  placeholder = 'Type or select state, district, or city...',
  allowAll = false,
  allLabel = 'All Locations (Pan-India)',
  compact = false,
  required = false,
}: {
  id?: string;
  label?: string;
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  allowAll?: boolean;
  allLabel?: string;
  compact?: boolean;
  required?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [selectedState, setSelectedState] = useState<string>('ALL');
  const [query, setQuery] = useState<string>(value);
  const [isFiltering, setIsFiltering] = useState(false);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        if (isFiltering) {
          const trimmed = query.trim();
          if (trimmed !== value) {
            onChange(trimmed);
          }
        }
        setIsFiltering(false);
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [open, isFiltering, query, value, onChange]);

  const filteredOptions = useMemo(() => {
    const activeSearch = isFiltering ? query.trim().toLowerCase() : '';

    let list: IndiaLocationOption[] = ALL_INDIA_LOCATION_OPTIONS;
    if (selectedState !== 'ALL') {
      list = list.filter((opt) => opt.state === selectedState);
    }
    if (activeSearch) {
      list = list.filter((opt) => opt.searchTokens.includes(activeSearch));
    }
    return list.slice(0, 100);
  }, [query, isFiltering, selectedState]);

  const hasExactTypedMatch = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return ALL_INDIA_LOCATION_OPTIONS.some(
      (opt) => opt.value.toLowerCase() === q || opt.hq.toLowerCase() === q
    );
  }, [query]);

  const selectOption = (nextVal: string) => {
    setQuery(nextVal);
    setIsFiltering(false);
    onChange(nextVal);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative space-y-1.5">
      {label && (
        <label
          htmlFor={id}
          className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]"
        >
          {label}
        </label>
      )}

      <div className="relative flex items-center">
        <Search
          className="w-3.5 h-3.5 text-[#74777f] absolute left-3 pointer-events-none"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          id={id}
          type="text"
          value={query}
          required={required}
          autoComplete="off"
          placeholder={allowAll && !query ? allLabel : placeholder}
          onFocus={() => {
            setOpen(true);
            setIsFiltering(false);
          }}
          onClick={() => {
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setQuery(value);
              setIsFiltering(false);
              setOpen(false);
            } else if (e.key === 'Enter' && open && isFiltering) {
              e.preventDefault();
              if (filteredOptions.length === 1) {
                selectOption(filteredOptions[0].value);
              } else {
                selectOption(query.trim());
              }
            }
          }}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            setIsFiltering(true);
            if (next === '') {
              onChange('');
            }
            if (!open) setOpen(true);
          }}
          className={`w-full ${
            compact ? 'h-10' : 'h-11'
          } pl-8 pr-14 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]`}
        />

        <div className="absolute right-1.5 flex items-center gap-0.5">
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setIsFiltering(false);
                onChange('');
                setOpen(true);
                inputRef.current?.focus();
              }}
              aria-label="Clear location"
              className="p-1.5 text-[#74777f] hover:text-[#001633] rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setOpen((prev) => {
                const nextOpen = !prev;
                if (nextOpen) setIsFiltering(false);
                return nextOpen;
              });
            }}
            aria-label="Toggle state and district list"
            className="p-1.5 text-[#44474e] hover:text-[#001633] rounded cursor-pointer"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>

      {open && (
        <div className="z-50 absolute left-0 right-0 mt-1 bg-white border border-[#c4c6cf] rounded-lg shadow-lg overflow-hidden">
          <div className="p-2.5 bg-[#f7f9fc] border-b border-[#e0e3e6] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`${id || 'loc'}-state-filter`}
                className="text-[11px] font-semibold text-[#44474e] whitespace-nowrap"
              >
                State / UT:
              </label>
              <select
                id={`${id || 'loc'}-state-filter`}
                value={selectedState}
                onChange={(e) => {
                  setSelectedState(e.target.value);
                  setIsFiltering(false);
                }}
                className="flex-1 min-w-0 h-8 px-2 rounded border border-[#c4c6cf] bg-white text-xs text-[#001633] font-medium focus:outline-none focus:ring-1 focus:ring-[#3e608b]"
              >
                <option value="ALL">All 36 States &amp; UTs (Districts &amp; HQs)</option>
                {INDIA_STATES_DIRECTORY.map((st) => (
                  <option key={st.code} value={st.state}>
                    {st.state} ({st.districts.length} districts)
                  </option>
                ))}
              </select>
            </div>
            <div className="text-[10px] text-[#74777f]">
              Type any state, district, or headquarters above, or select below.
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-[#eef0f3]">
            {allowAll && (
              <button
                type="button"
                onClick={() => selectOption('')}
                className={`w-full px-3 py-2.5 text-left text-xs font-semibold hover:bg-[#f7f9fc] cursor-pointer flex items-center justify-between ${
                  value === '' ? 'bg-[#d5e3ff]/40 text-[#001633]' : 'text-[#3e608b]'
                }`}
              >
                <span>{allLabel}</span>
                <span className="text-[11px] text-[#74777f]">Any</span>
              </button>
            )}

            {isFiltering && query.trim() && !hasExactTypedMatch && (
              <button
                type="button"
                onClick={() => selectOption(query.trim())}
                className="w-full px-3 py-2.5 text-left text-xs bg-[#fff8ef] hover:bg-[#fff3e6] text-[#001633] cursor-pointer flex items-center justify-between gap-2"
              >
                <span className="font-semibold truncate">
                  Use &ldquo;{query.trim()}&rdquo;
                </span>
                <span className="text-[11px] text-[#9b5000] shrink-0">Custom Location</span>
              </button>
            )}

            {filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[#74777f]">
                No matching district or headquarters found. Tap &ldquo;Use {query.trim()}&rdquo; above or choose another state.
              </div>
            ) : (
              filteredOptions.map((opt) => {
                const isSelected = value.trim().toLowerCase() === opt.value.toLowerCase();
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => selectOption(opt.value)}
                    className={`w-full px-3 py-2.5 text-left hover:bg-[#f7f9fc] cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected ? 'bg-[#d5e3ff]/50' : ''
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5 text-[#3e608b] shrink-0" />
                      <span className="text-xs font-semibold text-[#001633] truncate">
                        {opt.label}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#44474e] shrink-0 truncate max-w-[52%] text-right">
                      {opt.district} · {opt.stateCode}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
