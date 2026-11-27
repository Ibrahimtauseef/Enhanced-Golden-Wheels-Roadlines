import React, { useEffect, useState } from 'react';
import {
  VEHICLE_DEFAULT_PASSING_MT,
  VEHICLE_TYPE_GROUPS,
  VEHICLE_TYPES,
} from '../types';

const CUSTOM_SENTINEL = '__CUSTOM_VEHICLE__';

export function getDefaultPassingMt(category: string): number | null {
  return VEHICLE_DEFAULT_PASSING_MT[category] ?? null;
}

export function VehicleCategorySelect({
  value,
  onChange,
  label,
  allowAll = false,
  allLabel = 'All Vehicle Types',
  allowCustom = false,
  customPlaceholder = 'e.g. 24-Wheeler Hydraulic Axle (65 Ton Passing)',
  compact = false,
  id,
}: {
  value: string;
  onChange: (category: string) => void;
  label?: string;
  allowAll?: boolean;
  allLabel?: string;
  allowCustom?: boolean;
  customPlaceholder?: string;
  compact?: boolean;
  id?: string;
}) {
  const isKnownOrEmpty =
    value === '' || (allowAll && value === 'all') || VEHICLE_TYPES.includes(value);
  const [customMode, setCustomMode] = useState<boolean>(allowCustom && !isKnownOrEmpty);

  useEffect(() => {
    if (!allowCustom) {
      setCustomMode(false);
      return;
    }
    if (value !== '' && !(allowAll && value === 'all') && !VEHICLE_TYPES.includes(value)) {
      setCustomMode(true);
    }
  }, [value, allowAll, allowCustom]);

  const selectValue = customMode ? CUSTOM_SENTINEL : value;

  const handleSelectChange = (next: string) => {
    if (next === CUSTOM_SENTINEL) {
      setCustomMode(true);
      if (VEHICLE_TYPES.includes(value)) {
        onChange('');
      }
    } else {
      setCustomMode(false);
      onChange(next);
    }
  };

  return (
    <div className="space-y-2">
      {label && (
        <label
          htmlFor={id}
          className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]"
        >
          {label}
        </label>
      )}
      <select
        id={id}
        value={selectValue}
        onChange={(e) => handleSelectChange(e.target.value)}
        className={`w-full ${
          compact ? 'h-10 px-2.5' : 'h-11 px-3'
        } rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]`}
      >
        {allowAll && <option value="all">{allLabel}</option>}
        {VEHICLE_TYPE_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.options.map((opt) => (
              <option key={opt.label} value={opt.label}>
                {opt.label}
              </option>
            ))}
          </optgroup>
        ))}
        {allowCustom && (
          <optgroup label="Other / Specialized Variant">
            <option value={CUSTOM_SENTINEL}>Other / Custom Truck & Tire Spec...</option>
          </optgroup>
        )}
      </select>

      {allowCustom && customMode && (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={customPlaceholder}
          className={`w-full ${
            compact ? 'h-10 px-2.5' : 'h-11 px-3'
          } rounded border border-[#001633] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]`}
        />
      )}
    </div>
  );
}
