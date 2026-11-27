import React from 'react';
import { LocationPicker } from './LocationPicker';

export function CitySelect({
  value,
  onChange,
  label,
  allowAll = false,
  allLabel = 'All Cities & Districts',
  allowCustom: _allowCustom = true,
  customPlaceholder = 'Type or select state, district, HQ, or city...',
  placeholder,
  compact = false,
  id,
}: {
  value: string;
  onChange: (city: string) => void;
  label?: string;
  allowAll?: boolean;
  allLabel?: string;
  allowCustom?: boolean;
  customPlaceholder?: string;
  placeholder?: string;
  compact?: boolean;
  id?: string;
}) {
  return (
    <LocationPicker
      id={id}
      label={label}
      value={value}
      onChange={onChange}
      allowAll={allowAll}
      allLabel={allLabel}
      placeholder={placeholder || customPlaceholder}
      compact={compact}
    />
  );
}
