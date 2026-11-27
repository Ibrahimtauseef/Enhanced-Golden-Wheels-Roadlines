import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, RotateCcw } from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { ChassisRubViewer } from '../components/ChassisRubViewer';
import { SplitDetailSkeleton } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { api } from '../lib/api';
import { Link } from '../lib/router';
import { evaluateVehicleEligibility, formatDateTimeIN, type Vehicle } from '../types';

export function AdminVehicleAuditPage({ vehicleId }: { vehicleId: string }) {
  const { pushToast } = useToast();

  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const loadVehicle = useCallback(async () => {
    try {
      const res = await api<{ vehicle: Vehicle }>(`/vehicles/${vehicleId}`);
      setVehicle(res.vehicle);
      setNote(res.vehicle.chassisNote || '');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [vehicleId, pushToast]);

  useEffect(() => {
    void loadVehicle();
  }, [loadVehicle]);

  const handleDecision = async (decision: 'VERIFIED' | 'RERUB_REQUESTED') => {
    if (!vehicle) return;
    setBusy(true);
    try {
      await api(`/admin/vehicles/${vehicle.id}/chassis-review`, {
        method: 'POST',
        body: JSON.stringify({ decision, note }),
      });
      pushToast(
        decision === 'VERIFIED'
          ? `Chassis impression verified for ${vehicle.regNo}.`
          : `Re-rub requested for ${vehicle.regNo}.`,
        decision === 'VERIFIED' ? 'success' : 'info'
      );
      void loadVehicle();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <DashboardShell
      title={vehicle ? `Vehicle Chassis Audit · ${vehicle.regNo}` : 'Vehicle Chassis Audit'}
      subtitle="Inspect physical chassis pencil-rub impression against Vahan registration."
      actions={
        <Link
          to="/admin/kyc"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#191c1e]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to KYC Hub</span>
        </Link>
      }
    >
      {loading ? (
        <SplitDetailSkeleton />
      ) : vehicle ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-4">
            <ChassisRubViewer
              chassisNo={vehicle.chassisNo}
              regNo={vehicle.regNo}
              status={vehicle.chassisStatus}
            />
          </div>

          <aside className="lg:col-span-4 bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#e0e3e6]">
              <span className="font-display text-base font-bold text-[#001633]">
                Audit Decision
              </span>
              <StatusBadge status={vehicle.chassisStatus} />
            </div>

            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-[#44474e]">Registration</dt>
                <dd className="font-mono font-bold text-[#001633]">{vehicle.regNo}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#44474e]">Chassis No.</dt>
                <dd className="font-mono font-semibold">{vehicle.chassisNo}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#44474e]">Vahan Status</dt>
                <dd>
                  <StatusBadge status={vehicle.vahanStatus} />
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#44474e]">Vahan Consent</dt>
                <dd className="text-xs text-right tabular-nums font-medium text-[#001633]">
                  {vehicle.vahanConsentAt
                    ? formatDateTimeIN(vehicle.vahanConsentAt)
                    : 'Not recorded'}
                </dd>
              </div>
              <div className="flex justify-between items-center gap-2">
                <dt className="text-[#44474e]">Dispatch Gate</dt>
                <dd>
                  <StatusBadge
                    status={evaluateVehicleEligibility(vehicle).eligible ? 'APPROVED' : 'PENDING'}
                    labelOverride={
                      evaluateVehicleEligibility(vehicle).eligible ? 'Eligible' : 'Blocked'
                    }
                  />
                </dd>
              </div>
            </dl>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                Audit Note (Required for Re-rub)
              </label>
              <textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Specify digit clarity or re-rub instructions..."
                className="w-full p-3 rounded border border-[#c4c6cf] text-sm"
              />
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDecision('VERIFIED')}
                className="w-full h-11 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Mark Chassis Verified</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDecision('RERUB_REQUESTED')}
                className="w-full h-11 rounded-lg bg-[#ba1a1a] hover:bg-[#9c1515] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Request Re-Rub</span>
              </button>
            </div>
          </aside>
        </div>
      ) : (
        <div className="bg-white border border-[#e0e3e6] rounded-lg p-8 text-sm text-[#44474e]">
          Vehicle audit record not found.
        </div>
      )}
    </DashboardShell>
  );
}
