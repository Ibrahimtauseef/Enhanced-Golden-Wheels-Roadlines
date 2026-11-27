import type { GpsPing } from '../types';

const CITY_XY: Record<string, { x: number; y: number }> = {
  Delhi: { x: 255, y: 112 },
  Jaipur: { x: 215, y: 155 },
  Ahmedabad: { x: 145, y: 218 },
  Vadodara: { x: 158, y: 235 },
  Surat: { x: 155, y: 258 },
  Mumbai: { x: 158, y: 298 },
  Pune: { x: 185, y: 318 },
  Jamshedpur: { x: 405, y: 235 },
  Kolkata: { x: 448, y: 245 },
  Hyderabad: { x: 265, y: 345 },
  Bengaluru: { x: 245, y: 418 },
  Chennai: { x: 305, y: 420 },
};

export function IndiaCorridorMap({
  originCity,
  destCity,
  pings,
}: {
  originCity: string;
  destCity: string;
  pings: GpsPing[];
}) {
  const start = CITY_XY[originCity] ?? { x: 185, y: 318 };
  const end = CITY_XY[destCity] ?? { x: 245, y: 418 };

  // Compute truck progress along route based on pings count (0.15 to 0.95)
  const progress = pings.length === 0 ? 0.08 : Math.min(0.92, 0.25 + pings.length * 0.16);
  const truckX = start.x + (end.x - start.x) * progress;
  const truckY = start.y + (end.y - start.y) * progress;
  const latest = pings[pings.length - 1];

  return (
    <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-[#e0e3e6] bg-[#f2f4f7] flex items-center justify-between text-xs">
        <span className="font-bold uppercase tracking-[0.08em] text-[#44474e]">
          Live Freight Corridor Map
        </span>
        {latest ? (
          <span className="font-mono text-[#001633] tabular-nums">
            {latest.lat.toFixed(4)}° N, {latest.lng.toFixed(4)}° E · {latest.speedKmph} km/h
          </span>
        ) : (
          <span className="text-[#74777f]">Awaiting first GPS ping</span>
        )}
      </div>

      <div className="relative bg-[#f7f9fc] p-4">
        <svg
          viewBox="0 0 560 520"
          className="w-full max-h-[380px] mx-auto"
          role="img"
          aria-label={`Route map from ${originCity} to ${destCity}`}
        >
          {/* Subtle grid lines */}
          <defs>
            <pattern id="gw-grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#e6e8eb" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="560" height="520" fill="url(#gw-grid)" rx="8" />

          {/* Stylized India peninsula silhouette */}
          <path
            d="M245 35 L295 55 L325 95 L385 130 L470 165 L495 215 L455 255 L405 295 L345 360 L308 425 L265 492 L225 468 L188 385 L155 315 L125 250 L95 215 L135 165 L195 110 L215 65 Z"
            fill="#ffffff"
            stroke="#c4c6cf"
            strokeWidth="2"
          />

          {/* Major highway network backdrop */}
          <path
            d="M255 112 L145 218 L158 298 L185 318 L245 418 L305 420 M158 298 L265 345 L305 420 M255 112 L448 245"
            fill="none"
            stroke="#eceef1"
            strokeWidth="2"
            strokeDasharray="4 4"
          />

          {/* Active route path */}
          <line
            x1={start.x}
            y1={start.y}
            x2={end.x}
            y2={end.y}
            stroke="#c4c6cf"
            strokeWidth="3"
            strokeDasharray="6 4"
          />
          <line
            x1={start.x}
            y1={start.y}
            x2={truckX}
            y2={truckY}
            stroke="#001633"
            strokeWidth="3.5"
          />

          {/* Reference hub cities */}
          {Object.entries(CITY_XY).map(([city, pos]) => {
            const isEndpoint = city === originCity || city === destCity;
            if (isEndpoint) return null;
            return (
              <g key={city}>
                <circle cx={pos.x} cy={pos.y} r="3" fill="#c4c6cf" />
                <text x={pos.x + 6} y={pos.y + 3} fontSize="10" fill="#74777f">
                  {city}
                </text>
              </g>
            );
          })}

          {/* Origin Marker */}
          <circle cx={start.x} cy={start.y} r="7" fill="#001633" stroke="#ffffff" strokeWidth="2" />
          <text x={start.x + 11} y={start.y + 4} fontSize="12" fontWeight="700" fill="#001633">
            {originCity}
          </text>

          {/* Destination Marker */}
          <circle cx={end.x} cy={end.y} r="7" fill="#218653" stroke="#ffffff" strokeWidth="2" />
          <text x={end.x + 11} y={end.y + 4} fontSize="12" fontWeight="700" fill="#218653">
            {destCity}
          </text>

          {/* Live Moving Truck Pin */}
          <g transform={`translate(${truckX}, ${truckY})`}>
            <circle r="15" fill="#3e608b" fillOpacity="0.18">
              <animate attributeName="r" values="10;18;10" dur="2.2s" repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.35;0.05;0.35" dur="2.2s" repeatCount="indefinite" />
            </circle>
            <circle r="9" fill="#da7912" stroke="#ffffff" strokeWidth="2.5" />
          </g>
        </svg>

        {latest && (
          <div className="mt-3 px-3 py-2 bg-white border border-[#e0e3e6] rounded text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#001633]">
              Latest Checkpoint: {latest.locationLabel}
            </span>
            <span className="text-[#44474e] tabular-nums">
              Pinged at {new Date(latest.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
