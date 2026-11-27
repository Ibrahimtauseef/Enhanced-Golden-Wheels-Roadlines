import { useState } from 'react';
import { Contrast, ZoomIn, ZoomOut } from 'lucide-react';
import type { ChassisStatus } from '../types';

export function ChassisRubViewer({
  chassisNo,
  regNo,
  status,
}: {
  chassisNo: string;
  regNo: string;
  status: ChassisStatus;
}) {
  const [zoom, setZoom] = useState(1);
  const [highContrast, setHighContrast] = useState(false);

  const obscured = status === 'RERUB_REQUESTED';

  return (
    <div className="border border-[#e0e3e6] rounded-lg bg-white overflow-hidden">
      <div className="px-4 py-2.5 bg-[#f2f4f7] border-b border-[#e0e3e6] flex items-center justify-between gap-3">
        <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
          Chassis Pencil-Rub Impression · {regNo}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
            className="p-1.5 rounded border border-[#c4c6cf] bg-white text-[#191c1e] hover:bg-[#eceef1] cursor-pointer"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-xs font-mono tabular-nums px-1.5 text-[#44474e]">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2, Number((z + 0.25).toFixed(2))))}
            className="p-1.5 rounded border border-[#c4c6cf] bg-white text-[#191c1e] hover:bg-[#eceef1] cursor-pointer"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setHighContrast((v) => !v)}
            className={`ml-1 inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${
              highContrast
                ? 'bg-[#001633] text-white border-[#001633]'
                : 'bg-white text-[#191c1e] border-[#c4c6cf]'
            }`}
          >
            <Contrast className="w-3.5 h-3.5" />
            <span>Enhance</span>
          </button>
        </div>
      </div>

      <div className="p-6 bg-[#eceef1] overflow-auto flex items-center justify-center min-h-[210px]">
        <div
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: 'center center',
            filter: highContrast ? 'contrast(1.6) grayscale(1)' : 'none',
          }}
          className="transition-transform duration-150 bg-[#fbfaf6] border border-[#c4c6cf] rounded px-8 py-6 shadow-sm max-w-full"
        >
          <div className="text-[10px] uppercase tracking-[0.12em] text-[#74777f] mb-2">
            Form 20 / Physical Frame Graphite Trace
          </div>
          <div className="relative font-mono text-2xl sm:text-3xl font-bold tracking-[0.22em] text-[#2a2d32] select-all py-3 px-4 border-y border-dashed border-[#c4c6cf]">
            {obscured ? (
              <>
                <span>{chassisNo.slice(0, 7)}</span>
                <span className="bg-[#74777f]/40 text-transparent rounded px-1 mx-0.5">
                  {chassisNo.slice(7, 9)}
                </span>
                <span>{chassisNo.slice(9)}</span>
              </>
            ) : (
              chassisNo
            )}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-[#44474e]">
            <span>Expected VIN/Chassis: <span className="font-mono font-semibold">{chassisNo}</span></span>
            <span>{obscured ? 'Glare / smudge detected on digits 8–9' : 'Clear impression'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
