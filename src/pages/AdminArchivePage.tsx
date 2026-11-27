import { useCallback, useEffect, useState } from 'react';
import { Archive, CheckCircle2, Download, FileCheck } from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { SkeletonBlock } from '../components/Skeleton';
import { useToast } from '../components/ToastContext';
import { api, downloadFile } from '../lib/api';
import type { FleetBatch } from '../types';

export function AdminArchivePage() {
  const { pushToast } = useToast();
  const [batches, setBatches] = useState<FleetBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedBatch, setSelectedBatch] = useState('GW-BATCH-2026-11');
  const [exportState, setExportState] = useState<'IDLE' | 'PACKAGING' | 'READY'>('IDLE');
  const [progress, setProgress] = useState(0);

  const loadBatches = useCallback(async () => {
    try {
      const res = await api<{ batches: FleetBatch[] }>('/admin/fleet');
      setBatches(res.batches);
      if (res.batches[0]) setSelectedBatch(res.batches[0].code);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  const startExport = () => {
    setExportState('PACKAGING');
    setProgress(15);
    const t1 = setTimeout(() => setProgress(55), 250);
    const t2 = setTimeout(() => setProgress(90), 500);
    const t3 = setTimeout(() => {
      setProgress(100);
      setExportState('READY');
    }, 750);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  };

  const triggerDownload = async () => {
    try {
      await downloadFile(
        `/admin/archive/${selectedBatch}/download`,
        `${selectedBatch}-convoy-archive.zip`
      );
      pushToast(`Downloaded ${selectedBatch}-convoy-archive.zip`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const active = batches.find((b) => b.code === selectedBatch);

  return (
    <DashboardShell
      title="Convoy Archive Export"
      subtitle="Bundle verified RC records, Vahan manifests, and governance audit logs as a signed ZIP archive."
    >
      <div className="max-w-3xl bg-white border border-[#e0e3e6] rounded-xl p-6 space-y-6">
        {loading ? (
          <div className="space-y-6" aria-busy="true" aria-label="Loading convoy batches">
            <div className="space-y-2">
              <SkeletonBlock className="h-3.5 w-32" />
              <SkeletonBlock className="h-11 w-full rounded" />
            </div>
            <SkeletonBlock className="h-32 w-full rounded-lg" />
            <SkeletonBlock className="h-11 w-44 rounded-lg" />
          </div>
        ) : (
        <>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
            Select Convoy Batch
          </label>
          <select
            value={selectedBatch}
            onChange={(e) => {
              setSelectedBatch(e.target.value);
              setExportState('IDLE');
            }}
            className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-medium bg-white"
          >
            {batches.map((b) => (
              <option key={b.id} value={b.code}>
                {b.code} — {b.title} ({b.approvedCount}/{b.totalCount} approved)
              </option>
            ))}
          </select>
        </div>

        <div className="p-4 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2 text-sm">
          <div className="font-semibold text-[#001633]">Archive Contents Included</div>
          <ul className="space-y-1.5 text-xs text-[#44474e]">
            <li className="flex items-center gap-2">
              <FileCheck className="w-4 h-4 text-[#218653]" />
              <span>
                <code>manifest.json</code> — Full vehicle roster ({active?.totalCount ?? 42} units)
                & Vahan match metadata
              </span>
            </li>
            <li className="flex items-center gap-2">
              <FileCheck className="w-4 h-4 text-[#218653]" />
              <span>
                <code>fleet-compliance-summary.csv</code> — Permit dates, chassis numbers, and KYC
                statuses
              </span>
            </li>
            <li className="flex items-center gap-2">
              <FileCheck className="w-4 h-4 text-[#218653]" />
              <span>
                <code>governance-audit-log.txt</code> — Timestamped officer approvals & rulings
              </span>
            </li>
          </ul>
        </div>

        {exportState === 'IDLE' && (
          <button
            type="button"
            onClick={startExport}
            className="inline-flex items-center gap-2 px-5 h-11 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold cursor-pointer"
          >
            <Archive className="w-4 h-4" />
            <span>Export Convoy ZIP</span>
          </button>
        )}

        {exportState === 'PACKAGING' && (
          <div className="space-y-2">
            <div className="flex justify-between text-xs font-semibold text-[#001633]">
              <span>Packaging archive manifest and compliance records...</span>
              <span className="tabular-nums">{progress}%</span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-[#eceef1] overflow-hidden">
              <div
                className="h-full bg-[#001633] transition-all duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {exportState === 'READY' && (
          <div className="p-4 rounded-lg bg-[#e6f4ec] border border-[#a7dec0] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 text-sm">
              <CheckCircle2 className="w-5 h-5 text-[#218653]" />
              <div>
                <div className="font-bold text-[#001633]">
                  {selectedBatch}-convoy-archive.zip Ready
                </div>
                <div className="text-xs text-[#44474e]">
                  Verified bundle · Ready for regulator or consignor dispatch audit
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void triggerDownload()}
              className="inline-flex items-center gap-2 px-4 h-10 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download ZIP</span>
            </button>
          </div>
        )}
        </>
        )}
      </div>
    </DashboardShell>
  );
}
