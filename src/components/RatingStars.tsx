import { Star } from 'lucide-react';

export function RatingStars({
  rating,
  reviewCount,
  size = 'sm',
  label,
}: {
  rating?: number;
  reviewCount?: number;
  size?: 'xs' | 'sm' | 'md';
  label?: string;
}) {
  const safeRating = typeof rating === 'number' && !Number.isNaN(rating) ? rating : 0;
  const filledStars = Math.round(safeRating);
  const iconCls = size === 'xs' ? 'w-3 h-3' : size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5';
  const textCls = size === 'xs' ? 'text-[11px]' : size === 'md' ? 'text-sm' : 'text-xs';

  return (
    <span className={`inline-flex items-center gap-1.5 tabular-nums ${textCls}`}>
      {label && <span className="text-[#44474e] font-medium">{label}</span>}
      <span className="inline-flex items-center gap-0.5" aria-label={`Rated ${safeRating.toFixed(1)} out of 5`}>
        {[1, 2, 3, 4, 5].map((star) => (
          <Star
            key={star}
            className={`${iconCls} ${
              star <= filledStars
                ? 'fill-[#da7912] text-[#da7912]'
                : 'fill-transparent text-[#c4c6cf]'
            }`}
          />
        ))}
      </span>
      <span className="font-bold text-[#001633]">{safeRating > 0 ? safeRating.toFixed(1) : 'New'}</span>
      {typeof reviewCount === 'number' && (
        <span className="text-[#74777f]">({reviewCount})</span>
      )}
    </span>
  );
}

export function StarRatingInput({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (next: number) => void;
  label: string;
}) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-semibold text-[#191c1e]">{label}</div>
      <div className="flex items-center gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => onChange(n)}
            aria-label={`${label}: ${n} star`}
            className="p-1 rounded hover:bg-[#f2f4f7] cursor-pointer"
          >
            <Star
              className={`w-5 h-5 ${
                n <= value ? 'fill-[#da7912] text-[#da7912]' : 'fill-transparent text-[#c4c6cf]'
              }`}
            />
          </button>
        ))}
        <span className="ml-2 text-xs font-mono font-bold text-[#001633] tabular-nums">
          {value}/5
        </span>
      </div>
    </div>
  );
}
