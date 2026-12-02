import { Lock } from 'lucide-react';
import { formatINR, getAdvancePercent } from '../types';
import { StatusBadge } from './StatusBadge';

export function EscrowSummaryPanel({
  agreedPaise,
  advancePaise,
  balancePaise,
  advancePaid,
  balanceReleased,
  advancePercent,
  disputed = false,
  advanceHeldByAdmin,
  advanceReleased,
  challanUploaded,
  commissionPaise,
  refundStatus,
}: {
  agreedPaise: number;
  advancePaise: number;
  balancePaise: number;
  advancePaid: boolean;
  balanceReleased: boolean;
  advancePercent?: number;
  disputed?: boolean;
  advanceHeldByAdmin?: boolean;
  advanceReleased?: boolean;
  challanUploaded?: boolean;
  commissionPaise?: number;
  refundStatus?: 'NONE' | 'REFUND_PENDING' | 'REFUNDED';
}) {
  const advPct = getAdvancePercent({ advancePercent, agreedPaise, advancePaise });
  const balPct = Math.max(0, 100 - advPct);

  const statusLabel =
    refundStatus === 'REFUNDED'
      ? '100% Advance Refunded'
      : refundStatus === 'REFUND_PENDING'
      ? 'Cancelled · Refund Pending'
      : disputed
      ? 'Held — Dispute Paused'
      : balanceReleased
      ? 'Released (100% Settled)'
      : advanceReleased
      ? `${advPct}% Advance Released`
      : advancePaid && challanUploaded
      ? 'Challan Uploaded · Release Ready'
      : advancePaid
      ? `${advPct}% Held by Admin`
      : `Awaiting ${advPct}% Advance`;

  const badgeStatus =
    refundStatus === 'REFUNDED'
      ? 'REFUND'
      : refundStatus === 'REFUND_PENDING'
      ? 'CANCELLED'
      : disputed
      ? 'DISPUTED'
      : balanceReleased || advanceReleased
      ? 'RELEASE'
      : advancePaid
      ? 'DEPOSIT'
      : 'PENDING';

  return (
    <div className="bg-white border border-[#e0e3e6] rounded-lg p-5">
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#e0e3e6]">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#001633]">
          <Lock className="w-4 h-4 text-[#3e608b]" />
          <span>Escrow Protection Summary</span>
        </div>
        <StatusBadge status={badgeStatus} labelOverride={statusLabel} />
      </div>

      <dl className="mt-4 space-y-2.5 text-sm">
        <div className="flex items-center justify-between">
          <dt className="text-[#44474e]">Agreed Trip Freight</dt>
          <dd className="font-semibold text-[#001633] tabular-nums">{formatINR(agreedPaise)}</dd>
        </div>
        <div className="flex items-center justify-between">
          <dt className="text-[#44474e]">Advance to Admin ({advPct}%)</dt>
          <dd className="font-semibold text-[#001633] tabular-nums">
            {formatINR(advancePaise)}
            {advancePaid && (
              <span className="ml-1.5 text-xs text-[#218653]">
                {refundStatus === 'REFUNDED'
                  ? 'Refunded'
                  : advanceReleased
                  ? 'Released'
                  : advanceHeldByAdmin !== false
                  ? 'Held by Admin'
                  : 'Paid'}
              </span>
            )}
          </dd>
        </div>
        {typeof commissionPaise === 'number' && commissionPaise > 0 && (
          <div className="flex items-center justify-between text-xs">
            <dt className="text-[#74777f]">Golden Wheels Fee (Deducted on Release)</dt>
            <dd className="font-semibold text-[#44474e] tabular-nums">
              {formatINR(commissionPaise)}
            </dd>
          </div>
        )}
        <div className="flex items-center justify-between pt-2 border-t border-[#e0e3e6]">
          <dt className="text-[#44474e]">Balance on Delivery ({balPct}%)</dt>
          <dd className="font-semibold text-[#191c1e] tabular-nums">
            {formatINR(balancePaise)}
            {balanceReleased && <span className="ml-1.5 text-xs text-[#218653]">Released</span>}
          </dd>
        </div>
      </dl>

      <p className="mt-4 text-xs text-[#44474e] bg-[#f2f4f7] rounded p-3 leading-relaxed">
        Consignor pays the {advPct}% booking advance directly to Golden Wheels Admin Escrow. Admin
        releases the net advance (minus commission) only after the truck reaches the factory &amp; the
        Factory Loading Challan is uploaded, or refunds 100% if the truck cannot reach loading.
      </p>
    </div>
  );
}
