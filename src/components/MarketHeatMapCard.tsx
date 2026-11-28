import { useMemo, useState } from 'react';
import { ArrowRight, Flame, RefreshCw } from 'lucide-react';
import { useI18n } from '../context/I18nContext';
import { Link } from '../lib/router';
import {
  formatINR,
  type HeatSignal,
  type MarketHeatMapData,
  type RegionHeatCell,
} from '../types';
import { LiveLoadHeatmapOverlay } from './LiveLoadHeatmapOverlay';
import { SkeletonBlock } from './Skeleton';

interface MarketHeatMapCardProps {
  data: MarketHeatMapData | null;
  loading: boolean;
  error?: string | null;
  onRefresh: () => void;
}

function getHeatCellClasses(signal: HeatSignal, selected: boolean) {
  const ring = selected ? 'ring-2 ring-[#001633] border-[#001633]' : 'border-[#e0e3e6] hover:border-[#3e608b]';
  if (signal === 'HIGH_DEMAND') {
    return {
      surface: `bg-[#fff6ed] ${ring}`,
      signalText: 'text-[#b55f06]',
      swatch: 'bg-[#da7912]',
    };
  }
  if (signal === 'BALANCED') {
    return {
      surface: `bg-[#f4f8ff] ${ring}`,
      signalText: 'text-[#1c4b8f]',
      swatch: 'bg-[#3e608b]',
    };
  }
  return {
    surface: `bg-[#f2faf5] ${ring}`,
    signalText: 'text-[#218653]',
    swatch: 'bg-[#218653]',
  };
}

export function MarketHeatMapCard({ data, loading, error, onRefresh }: MarketHeatMapCardProps) {
  const { lang, t } = useI18n();
  const [selectedRegion, setSelectedRegion] = useState<RegionHeatCell['id'] | 'ALL'>('ALL');
  const [viewMode, setViewMode] = useState<'map' | 'zones' | 'cities'>('map');
  const [citySearch, setCitySearch] = useState('');

  const signalLabel = (signal: HeatSignal) => {
    if (signal === 'HIGH_DEMAND') return t('heatmap.highDemand');
    if (signal === 'BALANCED') return t('heatmap.balanced');
    return t('heatmap.fleetSurplus');
  };

  const visibleCities = useMemo(() => {
    if (!data) return [];
    const q = citySearch.trim().toLowerCase();
    return data.cities.filter((c) => {
      if (selectedRegion !== 'ALL' && c.regionId !== selectedRegion) return false;
      if (q && !c.city.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, selectedRegion, citySearch]);

  const activeRegionObj = useMemo(
    () => (data && selectedRegion !== 'ALL' ? data.regions.find((r) => r.id === selectedRegion) : null),
    [data, selectedRegion]
  );

  return (
    <section
      aria-label={t('heatmap.title')}
      className="mb-6 bg-white border border-[#e0e3e6] rounded-lg overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-5 py-4 border-b border-[#e0e3e6] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-[#da7912] shrink-0" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-[#001633] truncate">
              {t('heatmap.title')}
            </h2>
          </div>
          <p className="text-xs text-[#44474e] mt-0.5">{t('heatmap.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-[#eceef1] rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('map')}
              className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'map'
                  ? 'bg-white text-[#001633] shadow-sm'
                  : 'text-[#44474e] hover:text-[#001633]'
              }`}
            >
              {lang === 'hi' ? 'लाइव हीटमैप' : 'Live Heat Map'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('zones')}
              className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'zones'
                  ? 'bg-white text-[#001633] shadow-sm'
                  : 'text-[#44474e] hover:text-[#001633]'
              }`}
            >
              {t('heatmap.zoneView')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cities')}
              className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'cities'
                  ? 'bg-white text-[#001633] shadow-sm'
                  : 'text-[#44474e] hover:text-[#001633]'
              }`}
            >
              {t('heatmap.cityView')}
            </button>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh regional market heat map"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#3e608b]" />
            <span>{lang === 'hi' ? 'रीफ्रेश' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Summary & Color Legend Strip (Hairline Divider, Zero Pills) */}
      {data && !loading && (
        <div className="px-5 py-2.5 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3 text-xs bg-white">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#44474e] tabular-nums">
            <span>
              <strong className="text-[#001633] font-mono">{data.totals.availableLoads}</strong>{' '}
              {t('heatmap.availableLoads')} ({data.totals.availableTonnageMt} MT)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-[#001633] font-mono">{data.totals.searchIntentCount}</strong>{' '}
              Consignor Searches
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-[#001633] font-mono">{data.totals.idleTrucks}</strong> Idle /{' '}
              <strong className="text-[#001633] font-mono">{data.totals.engagedTrucks}</strong> Engaged Trucks
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] font-medium text-[#44474e]">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#da7912] inline-block" aria-hidden="true" />
              {t('heatmap.highDemand')}
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#3e608b] inline-block" aria-hidden="true" />
              {t('heatmap.balanced')}
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#218653] inline-block" aria-hidden="true" />
              {t('heatmap.fleetSurplus')}
            </span>
          </div>
        </div>
      )}

      {/* Body */}
      {loading ? (
        <div className="p-5 space-y-4" aria-busy="true" aria-label="Loading market heat map">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="p-4 rounded border border-[#e0e3e6] space-y-3">
                <SkeletonBlock className="h-4 w-24" />
                <SkeletonBlock className="h-3 w-32" />
                <SkeletonBlock className="h-6 w-20" />
                <SkeletonBlock className="h-2.5 w-full" />
              </div>
            ))}
          </div>
        </div>
      ) : error ? (
        <div className="p-8 text-center space-y-3">
          <div className="text-sm text-[#ba1a1a] font-medium">{error}</div>
          <button
            type="button"
            onClick={onRefresh}
            className="px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : !data || data.regions.length === 0 ? (
        <div className="p-8 text-center space-y-3">
          <div className="text-sm text-[#44474e]">No regional freight metrics available yet.</div>
          <Link
            to="/transporter/loads"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold"
          >
            <span>{t('heatmap.browseLoads')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      ) : (
        <div>
          {/* Interactive Map Overlay */}
          {viewMode === 'map' && (
            <LiveLoadHeatmapOverlay data={data} selectedRegion={selectedRegion} />
          )}

          {/* 5-Region Visual Heat Grid */}
          {viewMode === 'zones' && (
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {data.regions.map((reg) => {
                const isSelected = selectedRegion === reg.id;
                const styles = getHeatCellClasses(reg.signal, isSelected);
                return (
                  <button
                    key={reg.id}
                    type="button"
                    onClick={() => setSelectedRegion(isSelected ? 'ALL' : reg.id)}
                    aria-pressed={isSelected}
                    className={`text-left p-3.5 rounded border transition-all cursor-pointer flex flex-col justify-between gap-3 ${styles.surface}`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-sm font-bold text-[#001633] truncate">
                          {lang === 'hi' ? reg.nameHi : reg.name}
                        </span>
                        <span
                          className={`w-2.5 h-2.5 rounded-xs shrink-0 ${styles.swatch}`}
                          aria-hidden="true"
                        />
                      </div>
                      <div className="text-[11px] text-[#44474e] truncate mt-0.5">
                        {reg.hubsLabel}
                      </div>
                    </div>

                    {/* Loads vs Active Transporters Dual Metric */}
                    <div className="grid grid-cols-2 gap-2 py-2 border-y border-black/10 tabular-nums">
                      <div>
                        <div className="text-[10px] font-semibold text-[#44474e]">
                          {t('heatmap.availableLoads')}
                        </div>
                        <div className="font-mono text-base font-bold text-[#001633]">
                          {reg.availableLoads}
                        </div>
                        <div className="text-[10px] text-[#44474e]">
                          {reg.availableTonnageMt} MT
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-semibold text-[#44474e]">
                          {t('heatmap.activeTransporters')}
                        </div>
                        <div className="font-mono text-base font-bold text-[#001633]">
                          {reg.activeTransporters}
                        </div>
                        <div className="text-[10px] text-[#44474e]">
                          {reg.activeTrucks} trucks
                        </div>
                      </div>
                    </div>

                    {/* Proportional Heat Bars: Demand vs Supply */}
                    <div className="space-y-1.5">
                      <div>
                        <div className="flex items-center justify-between text-[10px] text-[#44474e] tabular-nums mb-0.5">
                          <span>Loads</span>
                          <span className="font-mono font-semibold text-[#001633]">
                            {reg.demandIntensity}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-white/80 rounded-xs overflow-hidden border border-black/10">
                          <div
                            className="h-full bg-[#da7912]"
                            style={{ width: `${reg.demandIntensity}%` }}
                          />
                        </div>
                      </div>
                      <div>
                        <div className="flex items-center justify-between text-[10px] text-[#44474e] tabular-nums mb-0.5">
                          <span>Fleet</span>
                          <span className="font-mono font-semibold text-[#001633]">
                            {reg.supplyIntensity}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-white/80 rounded-xs overflow-hidden border border-black/10">
                          <div
                            className="h-full bg-[#001633]"
                            style={{ width: `${reg.supplyIntensity}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                      <span className={styles.signalText}>{signalLabel(reg.signal)}</span>
                      {reg.avgBudgetPaise > 0 && (
                        <span className="font-mono text-[#001633] tabular-nums">
                          ~{formatINR(reg.avgBudgetPaise)}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* City Corridor Drilldown Table (Hairline Separator, Tabular Alignment) */}
          <div className="border-t border-[#e0e3e6]">
            <div className="px-5 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-[#001633]">
                  {activeRegionObj
                    ? `${lang === 'hi' ? activeRegionObj.nameHi : activeRegionObj.name} · ${t('heatmap.cityView')}`
                    : t('heatmap.cityView')}
                </span>
                {activeRegionObj?.topCorridors.length ? (
                  <span className="text-[#44474e]">
                    · Top corridors: {activeRegionObj.topCorridors.join(', ')}
                  </span>
                ) : null}
                {selectedRegion !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setSelectedRegion('ALL')}
                    className="text-[#3e608b] font-semibold hover:underline cursor-pointer"
                  >
                    ({t('heatmap.allRegions')})
                  </button>
                )}
              </div>

              <input
                type="text"
                value={citySearch}
                onChange={(e) => setCitySearch(e.target.value)}
                placeholder={lang === 'hi' ? 'शहर खोजें...' : 'Filter hub city...'}
                aria-label="Filter market heat map cities"
                className="h-8 px-2.5 rounded border border-[#c4c6cf] bg-white text-xs text-[#001633] w-44"
              />
            </div>

            {visibleCities.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#44474e]">
                No cities match your selected filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#e0e3e6] text-[11px] font-bold text-[#44474e] bg-white">
                      <th className="py-2.5 px-5">Origin Hub</th>
                      <th className="py-2.5 px-3">Region</th>
                      <th className="py-2.5 px-3 text-right">{t('heatmap.availableLoads')}</th>
                      <th className="py-2.5 px-3 text-right">Search Intent</th>
                      <th className="py-2.5 px-3 text-right">Idle / Engaged</th>
                      <th className="py-2.5 px-3 text-right">Avg Load Budget</th>
                      <th className="py-2.5 px-3">Routing Signal</th>
                      <th className="py-2.5 px-5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e0e3e6]">
                    {(viewMode === 'cities' ? visibleCities : visibleCities.slice(0, 6)).map((row) => {
                      const signalCls =
                        row.signal === 'HIGH_DEMAND'
                          ? 'text-[#b55f06]'
                          : row.signal === 'BALANCED'
                          ? 'text-[#1c4b8f]'
                          : 'text-[#218653]';
                      return (
                        <tr key={row.city} className="hover:bg-[#f7f9fc] transition-colors">
                          <td className="py-2.5 px-5 font-semibold text-[#001633] whitespace-nowrap">
                            {row.city}
                          </td>
                          <td className="py-2.5 px-3 text-[#44474e] whitespace-nowrap">
                            {row.regionId}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-[#001633] tabular-nums">
                            {row.availableLoads} ({row.availableTonnageMt} MT)
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#b55f06] tabular-nums">
                            {row.searchIntentCount}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[#001633] tabular-nums">
                            {row.idleTrucks} / {row.engagedTrucks}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[#001633] tabular-nums">
                            {row.avgBudgetPaise > 0 ? formatINR(row.avgBudgetPaise) : '—'}
                          </td>
                          <td className={`py-2.5 px-3 font-semibold whitespace-nowrap ${signalCls}`}>
                            {signalLabel(row.signal)}
                          </td>
                          <td className="py-2.5 px-5 text-right whitespace-nowrap">
                            <Link
                              to={`/transporter/loads?origin=${encodeURIComponent(row.city)}`}
                              className="inline-flex items-center gap-1 font-semibold text-[#3e608b] hover:text-[#001633] hover:underline"
                            >
                              <span>{t('heatmap.browseLoads')}</span>
                              <ArrowRight className="w-3 h-3" />
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
