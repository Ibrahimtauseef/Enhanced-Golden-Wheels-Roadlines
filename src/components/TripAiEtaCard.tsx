import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Compass,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { LiveEtaSummary } from './LiveTripGoogleMap';
import {
  formatDateTimeIN,
  type Load,
  type Trip,
  type TripAiEtaPrediction,
  type TripRouteSegmentEta,
} from '../types';

function formatMins(minutes?: number | null): string {
  if (minutes == null || !Number.isFinite(minutes)) return '—';
  const safe = Math.max(1, Math.round(minutes));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

function congestionTone(level: TripRouteSegmentEta['congestionLevel']): string {
  if (level === 'HEAVY') return 'text-[#ba1a1a] font-semibold';
  if (level === 'MODERATE') return 'text-[#b55f06] font-semibold';
  if (level === 'LOW') return 'text-[#218653] font-semibold';
  return 'text-[#74777f]';
}

function statusTone(status: TripRouteSegmentEta['status']): string {
  if (status === 'COMPLETED') return 'bg-[#e6f4ec] text-[#218653] border-[#a7dec0]';
  if (status === 'ACTIVE') return 'bg-[#d5e3ff] text-[#001633] border-[#afc7f3]';
  return 'bg-[#f2f4f7] text-[#44474e] border-[#e0e3e6]';
}

export function TripAiEtaCard({
  trip,
  load,
  liveEta,
  aiPrediction,
  telemetrySegments,
  historicalBaselineMinutes,
  historicalSamplesCount,
  loadingAi,
  aiError,
  onRefreshAi,
}: {
  trip: Trip;
  load: Load;
  liveEta: LiveEtaSummary | null;
  aiPrediction: TripAiEtaPrediction | null;
  telemetrySegments: TripRouteSegmentEta[];
  historicalBaselineMinutes: number | null;
  historicalSamplesCount: number;
  loadingAi: boolean;
  aiError: string | null;
  onRefreshAi: () => void;
}) {
  const isDelivered = Boolean(trip.deliveredAt || load.status === 'DELIVERED');
  const displaySegments = aiPrediction?.segments ?? telemetrySegments;

  const googleLiveMins =
    aiPrediction?.googleTrafficRemainingMinutes ??
    (liveEta ? Math.max(1, Math.round(liveEta.durationMillis / 60000)) : null);
  const googleDelayMins =
    aiPrediction != null
      ? aiPrediction.trafficDelayMinutes
      : liveEta?.trafficDelayMinutes ?? 0;

  const histMins =
    aiPrediction?.historicalBaselineRemainingMinutes ?? historicalBaselineMinutes;
  const samplesCount = aiPrediction?.historicalSamplesCount ?? historicalSamplesCount;

  return (
    <section
      aria-label="AI Route & Traffic ETA Predictor"
      className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4 no-print"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-[#001633] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#da7912]" />
            <span>AI Route &amp; Traffic ETA Predictor</span>
          </h2>
          <p className="text-xs text-[#44474e] mt-0.5">
            Synthesizes real-time Google Maps road traffic with historical freight transit times across active corridor segments.
          </p>
        </div>

        {!isDelivered && (
          <button
            type="button"
            disabled={loadingAi}
            onClick={onRefreshAi}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#3e608b] ${loadingAi ? 'animate-spin' : ''}`} />
            <span>{loadingAi ? 'Predicting ETA...' : 'Recalculate AI ETA'}</span>
          </button>
        )}
      </div>

      {isDelivered ? (
        <div className="p-3.5 rounded-lg bg-[#e6f4ec]/60 border border-[#a7dec0] flex items-center gap-2.5 text-xs text-[#001633]">
          <CheckCircle2 className="w-4 h-4 text-[#218653] shrink-0" />
          <span>
            Consignment delivered and POD completed
            {trip.deliveredAt ? ` on ${formatDateTimeIN(trip.deliveredAt)}` : ''}. Live ETA forecasting is closed for this trip.
          </span>
        </div>
      ) : (
        <>
          {/* KPI Comparison Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-lg bg-[#001633] text-white space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#afc7f3] flex items-center justify-between gap-1">
                <span>AI Predicted ETA</span>
                {aiPrediction && (
                  <span className="font-mono text-[#ffb77d] tabular-nums">
                    {aiPrediction.confidencePercent}% {aiPrediction.confidenceLabel}
                  </span>
                )}
              </div>
              {loadingAi && !aiPrediction ? (
                <div className="h-7 w-32 rounded bg-[#102b4e] animate-pulse mt-1" />
              ) : aiPrediction ? (
                <>
                  <div className="font-display text-lg font-bold tabular-nums text-white">
                    {aiPrediction.predictedRemainingLabel}
                  </div>
                  <div className="text-[11px] text-[#d5e3ff] tabular-nums">
                    Arrival: {aiPrediction.predictedArrivalIst}
                  </div>
                </>
              ) : (
                <div className="text-xs text-[#d5e3ff] pt-1">
                  {aiError ? 'Prediction unavailable' : 'Click Recalculate to predict'}
                </div>
              )}
            </div>

            <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f] flex items-center gap-1">
                <Compass className="w-3 h-3 text-[#3e608b]" />
                <span>Google Maps Traffic ETA</span>
              </div>
              <div className="font-display text-lg font-bold text-[#001633] tabular-nums">
                {googleLiveMins != null ? formatMins(googleLiveMins) : 'Syncing...'}
              </div>
              <div className="text-[11px] text-[#44474e] tabular-nums">
                {googleLiveMins != null
                  ? googleDelayMins > 0
                    ? `+${googleDelayMins}m live traffic delay`
                    : googleDelayMins < 0
                    ? `${Math.abs(googleDelayMins)}m faster than baseline`
                    : 'Clear traffic flow on route'
                  : 'Waiting on corridor traffic feed'}
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f] flex items-center gap-1">
                <TrendingUp className="w-3 h-3 text-[#218653]" />
                <span>Historical Segment Avg</span>
              </div>
              <div className="font-display text-lg font-bold text-[#001633] tabular-nums">
                {histMins != null ? formatMins(histMins) : '—'}
              </div>
              <div className="text-[11px] text-[#44474e] tabular-nums">
                Calibrated from {samplesCount} corridor run(s)
              </div>
            </div>
          </div>

          {aiError && (
            <div className="p-3.5 rounded-lg bg-[#fff3e6] border border-[#ffb77d] flex flex-wrap items-center justify-between gap-3 text-xs text-[#191c1e]">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#b55f06] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-[#001633]">AI ETA Prediction Unavailable</div>
                  <div className="text-[#44474e] mt-0.5">{aiError}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={onRefreshAi}
                disabled={loadingAi}
                className="px-3 py-1.5 rounded border border-[#b55f06] bg-white hover:bg-[#fff8f1] text-[#001633] font-semibold cursor-pointer whitespace-nowrap"
              >
                Retry
              </button>
            </div>
          )}

          {aiPrediction && (
            <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#44474e]">
                <span className="font-semibold text-[#001633] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#3e608b]" />
                  Route Transit Assessment
                </span>
                <span className="tabular-nums">
                  {aiPrediction.remainingDistanceKm} km remaining · Updated{' '}
                  {formatDateTimeIN(aiPrediction.generatedAt)}
                </span>
              </div>
              <p className="text-xs text-[#191c1e] leading-relaxed">{aiPrediction.aiSummary}</p>

              {(aiPrediction.riskFactors.length > 0 || aiPrediction.recommendations.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 border-t border-[#e0e3e6]">
                  {aiPrediction.riskFactors.length > 0 && (
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f] mb-1">
                        Corridor Risk Factors
                      </div>
                      <ul className="space-y-1 text-xs text-[#44474e] list-disc pl-4">
                        {aiPrediction.riskFactors.map((rf, i) => (
                          <li key={`rf-${i}`}>{rf}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {aiPrediction.recommendations.length > 0 && (
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f] mb-1">
                        Dispatch Recommendations
                      </div>
                      <ul className="space-y-1 text-xs text-[#44474e] list-disc pl-4">
                        {aiPrediction.recommendations.map((rec, i) => (
                          <li key={`rec-${i}`}>{rec}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Segment-by-Segment Route Breakdown */}
          {displaySegments.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                <span>Route Segment Breakdown ({displaySegments.length} segments)</span>
                <span className="font-normal normal-case text-[#74777f]">
                  Historical avg vs Google live traffic
                </span>
              </div>
              <div className="overflow-x-auto border border-[#e0e3e6] rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#f7f9fc] border-b border-[#e0e3e6] text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                      <th className="py-2 px-3">Segment</th>
                      <th className="py-2 px-2.5">Status</th>
                      <th className="py-2 px-2.5 text-right">Dist.</th>
                      <th className="py-2 px-2.5 text-right">Hist. Avg</th>
                      <th className="py-2 px-2.5 text-right">Live Traffic</th>
                      <th className="py-2 px-3 text-right">AI ETA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e0e3e6]">
                    {displaySegments.map((seg) => (
                      <tr key={`seg-${seg.segmentIndex}`} className="hover:bg-[#f7f9fc]/70">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#001633]">{seg.label}</div>
                          <div className="text-[11px] text-[#44474e]">
                            {seg.fromLabel} → {seg.toLabel}
                          </div>
                          {seg.notes && (
                            <div className="text-[11px] text-[#74777f] mt-0.5">{seg.notes}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-wider ${statusTone(
                              seg.status
                            )}`}
                          >
                            {seg.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 text-right tabular-nums whitespace-nowrap text-[#44474e]">
                          {seg.distanceKm} km
                        </td>
                        <td className="py-2.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                          <div className="font-medium text-[#001633]">
                            {formatMins(seg.historicalAvgMinutes)}
                          </div>
                          <div className="text-[10px] text-[#74777f]">
                            {seg.historicalSpeedKmph} km/h
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                          {seg.status === 'COMPLETED' ? (
                            <span className="text-[#74777f]">Passed</span>
                          ) : seg.googleTrafficMinutes != null ? (
                            <div>
                              <div className="font-medium text-[#001633]">
                                {formatMins(seg.googleTrafficMinutes)}
                              </div>
                              <div className={`text-[10px] ${congestionTone(seg.congestionLevel)}`}>
                                {seg.congestionLevel}
                                {seg.trafficDelayMinutes && seg.trafficDelayMinutes > 0
                                  ? ` (+${seg.trafficDelayMinutes}m)`
                                  : ''}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#74777f]">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-bold text-[#001633]">
                          {seg.status === 'COMPLETED'
                            ? `${formatMins(seg.aiPredictedMinutes)} actual`
                            : aiPrediction
                            ? formatMins(seg.aiPredictedMinutes)
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
