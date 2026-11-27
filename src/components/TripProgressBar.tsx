import { CheckCircle2, Circle, Clock, Navigation } from 'lucide-react';
import { formatDateTimeIN, type Load, type Trip } from '../types';

export function computeTripProgress(trip: Trip): {
  completedCount: number;
  totalCount: number;
  percent: number;
  currentStageLabel: string;
  currentStageLocation: string;
  isDelivered: boolean;
} {
  const milestones = trip.milestones || [];
  const totalCount = milestones.length || 5;
  const completedCount = milestones.filter((m) => Boolean(m.completedAt)).length;
  const isDelivered = Boolean(trip.deliveredAt) || (totalCount > 0 && completedCount === totalCount);

  if (totalCount === 0) {
    return {
      completedCount: 0,
      totalCount: 5,
      percent: isDelivered ? 100 : 0,
      currentStageLabel: isDelivered ? 'Delivered' : 'Scheduled',
      currentStageLocation: '',
      isDelivered,
    };
  }

  const percent = isDelivered ? 100 : Math.round((completedCount / totalCount) * 100);
  const nextPending = milestones.find((m) => !m.completedAt);
  const lastCompleted = [...milestones].reverse().find((m) => Boolean(m.completedAt));
  const activeStage = nextPending || lastCompleted || milestones[0];

  return {
    completedCount,
    totalCount,
    percent,
    currentStageLabel: isDelivered ? 'Delivered & POD Verified' : activeStage.label,
    currentStageLocation: activeStage.location,
    isDelivered,
  };
}

export function TripProgressBar({
  trip,
  load,
  variant = 'compact',
}: {
  trip: Trip;
  load?: Load;
  variant?: 'full' | 'compact';
}) {
  const milestones = trip.milestones || [];
  const stats = computeTripProgress(trip);

  if (variant === 'compact') {
    return (
      <div className="space-y-1.5 w-full">
        <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#001633] truncate">
            {stats.isDelivered ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#218653] shrink-0" aria-hidden="true" />
            ) : (
              <Navigation className="w-3.5 h-3.5 text-[#3e608b] shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{stats.currentStageLabel}</span>
          </span>
          <span className="font-mono font-bold text-[#3e608b] shrink-0">
            {stats.completedCount}/{stats.totalCount} · {stats.percent}%
          </span>
        </div>

        <div
          className="h-2 w-full rounded-full bg-[#e0e3e6] overflow-hidden"
          role="progressbar"
          aria-valuenow={stats.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Trip progress: ${stats.percent}%`}
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              stats.isDelivered ? 'bg-[#218653]' : 'bg-[#001633]'
            }`}
            style={{ width: `${Math.max(stats.percent, stats.completedCount > 0 ? 8 : 4)}%` }}
          />
        </div>

        <div className="flex items-center justify-between gap-1 pt-0.5">
          {milestones.map((m, idx) => {
            const done = Boolean(m.completedAt);
            const isCurrent = !done && (idx === 0 || Boolean(milestones[idx - 1]?.completedAt));
            return (
              <div
                key={m.key}
                title={`${m.label}${m.location ? ` · ${m.location}` : ''}`}
                className="flex-1 flex items-center gap-1 min-w-0"
              >
                <span
                  className={`h-1 w-full rounded-full ${
                    done ? 'bg-[#218653]' : isCurrent ? 'bg-[#da7912]' : 'bg-[#eceef1]'
                  }`}
                />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <section
      className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4 print-avoid-break"
      aria-label="Trip milestone progress"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
            Live Corridor Progress
            {load ? ` · ${load.originCity} to ${load.destCity}` : ''}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-bold text-[#001633]">
              {stats.currentStageLabel}
            </h2>
            {stats.currentStageLocation && (
              <span className="text-xs text-[#44474e]">· {stats.currentStageLocation}</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0 tabular-nums">
          <div className="text-right">
            <div className="text-[11px] text-[#74777f]">
              {stats.isDelivered ? 'Completed' : 'ETA'}
            </div>
            <div className="text-xs font-semibold text-[#001633] inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-[#3e608b]" aria-hidden="true" />
              <span>
                {stats.isDelivered && trip.deliveredAt
                  ? formatDateTimeIN(trip.deliveredAt)
                  : trip.etaText}
              </span>
            </div>
          </div>
          <div
            className={`px-3 py-1.5 rounded-lg border font-mono text-xs font-bold ${
              stats.isDelivered
                ? 'bg-[#e6f4ec] border-[#a7dec0] text-[#218653]'
                : 'bg-[#f2f4f7] border-[#c4c6cf] text-[#001633]'
            }`}
          >
            {stats.completedCount}/{stats.totalCount} · {stats.percent}%
          </div>
        </div>
      </div>

      {/* Continuous Linear Progress Track */}
      <div
        className="h-2.5 w-full rounded-full bg-[#e0e3e6] overflow-hidden"
        role="progressbar"
        aria-valuenow={stats.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Trip completion ${stats.percent}%`}
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            stats.isDelivered ? 'bg-[#218653]' : 'bg-[#001633]'
          }`}
          style={{ width: `${Math.max(stats.percent, stats.completedCount > 0 ? 6 : 3)}%` }}
        />
      </div>

      {/* 5-Stage Milestone Nodes */}
      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
        {milestones.map((ms, idx) => {
          const done = Boolean(ms.completedAt);
          const isCurrent = !done && (idx === 0 || Boolean(milestones[idx - 1]?.completedAt));
          return (
            <div
              key={ms.key}
              className={`rounded-lg border p-3 space-y-1 transition-colors ${
                done
                  ? 'bg-[#e6f4ec]/55 border-[#a7dec0]'
                  : isCurrent
                  ? 'bg-[#fff3e6]/65 border-[#ffb77d]'
                  : 'bg-[#f7f9fc] border-[#e0e3e6]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-bold text-[#74777f] tabular-nums">
                  0{idx + 1}
                </span>
                {done ? (
                  <CheckCircle2 className="w-4 h-4 text-[#218653] shrink-0" aria-hidden="true" />
                ) : isCurrent ? (
                  <Clock className="w-4 h-4 text-[#da7912] shrink-0" aria-hidden="true" />
                ) : (
                  <Circle className="w-4 h-4 text-[#c4c6cf] shrink-0" aria-hidden="true" />
                )}
              </div>
              <div
                className={`text-xs font-bold leading-snug ${
                  done || isCurrent ? 'text-[#001633]' : 'text-[#74777f]'
                }`}
              >
                {ms.label}
              </div>
              <div className="text-[11px] text-[#44474e] truncate" title={ms.location}>
                {ms.location}
              </div>
              <div className="text-[10px] font-mono tabular-nums text-[#74777f]">
                {ms.completedAt
                  ? formatDateTimeIN(ms.completedAt)
                  : isCurrent
                  ? 'In progress'
                  : 'Pending'}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
