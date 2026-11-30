import { CheckCircle2, FileDown, Printer, Receipt, ShieldCheck } from 'lucide-react';
import { BottomSheetModal } from './BottomSheetModal';
import { formatDateIN, type TripInvoiceData } from '../types';

function formatINRExact(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

interface TripInvoiceModalProps {
  open: boolean;
  onClose: () => void;
  invoice: TripInvoiceData | null;
  downloading: boolean;
  onDownloadPdf: () => void;
}

export function TripInvoiceModal({
  open,
  onClose,
  invoice,
  downloading,
  onDownloadPdf,
}: TripInvoiceModalProps) {
  if (!invoice) return null;

  return (
    <BottomSheetModal
      open={open}
      onClose={onClose}
      title={`GST Tax Invoice · ${invoice.invoiceNumber}`}
      subtitle={`SAC ${invoice.sacCode} · ${invoice.loadCode} · ${invoice.bookingCode}`}
      maxWidthClass="sm:max-w-3xl"
    >
      <div className="space-y-5">
        {/* Top Banner Summary */}
        <div className="rounded-lg bg-[#001633] text-white p-4 sm:p-5 flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#ffb77d]">
              <Receipt className="w-3.5 h-3.5" />
              <span>Goods Transport Agency Tax Invoice</span>
            </div>
            <div className="font-display text-lg font-extrabold">{invoice.invoiceNumber}</div>
            <div className="text-xs text-[#d5e3ff]">
              Invoice Date: {formatDateIN(invoice.invoiceDateIso)} · Place of Supply:{' '}
              {invoice.placeOfSupply}
            </div>
          </div>
          <div className="text-left sm:text-right space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#afc7f3]">
              Total Invoice Value (Incl. GST)
            </div>
            <div className="font-display text-2xl font-extrabold tabular-nums">
              {formatINRExact(invoice.financials.grandTotalPaise)}
            </div>
            <div className="text-[11px] text-[#afc7f3]">
              {invoice.supplyType === 'INTRA_STATE'
                ? 'Intra-State (CGST 2.5% + SGST 2.5%)'
                : 'Inter-State (IGST 5.0%)'}
            </div>
          </div>
        </div>

        {/* Supplier & Recipient Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="p-4 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
              Supplier / Carrier (Transporter)
            </div>
            <div className="font-semibold text-sm text-[#001633]">{invoice.supplier.name}</div>
            <div className="font-mono text-xs text-[#191c1e]">
              GSTIN: {invoice.supplier.gstin}
            </div>
            <div className="text-xs text-[#44474e]">
              PAN: <span className="font-mono">{invoice.supplier.pan}</span> · State:{' '}
              {invoice.supplier.stateName} ({invoice.supplier.stateCode})
            </div>
            <div className="text-xs text-[#44474e] pt-1 border-t border-[#e0e3e6]">
              Vehicle: <span className="font-mono font-semibold">{invoice.consignment.vehicleRegNo}</span> ·{' '}
              {invoice.consignment.driverName}
            </div>
          </div>

          <div className="p-4 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
              Billed To / Recipient (Consignor)
            </div>
            <div className="font-semibold text-sm text-[#001633]">{invoice.recipient.name}</div>
            <div className="font-mono text-xs text-[#191c1e]">
              GSTIN: {invoice.recipient.gstin}
            </div>
            <div className="text-xs text-[#44474e]">
              PAN: <span className="font-mono">{invoice.recipient.pan}</span> · State:{' '}
              {invoice.recipient.stateName} ({invoice.recipient.stateCode})
            </div>
            <div className="text-xs text-[#44474e] pt-1 border-t border-[#e0e3e6]">
              Billing Origin: {invoice.recipient.address}, {invoice.recipient.city}
            </div>
          </div>
        </div>

        {/* Consignment & POD Execution */}
        <div className="p-4 rounded-lg border border-[#e0e3e6] bg-white space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              Consignment & Verified POD Details
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#218653]">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Delivered {formatDateIN(invoice.consignment.deliveredAt)}</span>
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <div className="text-[#74777f]">Corridor Route</div>
              <div className="font-semibold text-[#001633]">
                {invoice.consignment.originCity} → {invoice.consignment.destCity} (
                {invoice.consignment.distanceKm} km)
              </div>
            </div>
            <div>
              <div className="text-[#74777f]">Cargo & HSN</div>
              <div className="font-semibold text-[#001633]">
                {invoice.consignment.material} · HSN {invoice.consignment.hsn} ({invoice.consignment.weightMt} MT)
              </div>
            </div>
            <div>
              <div className="text-[#74777f]">Signed POD & Receiver</div>
              <div className="font-semibold text-[#001633]">
                {invoice.consignment.receiverName} ({invoice.consignment.podFileKey})
              </div>
            </div>
          </div>
          {invoice.commercialTerms && (
            <div className="pt-2.5 border-t border-[#e0e3e6] text-xs text-[#44474e] space-y-1">
              <div className="tabular-nums">
                <strong className="text-[#001633]">Agreed Stand &amp; Detention:</strong>{' '}
                {invoice.commercialTerms.freeLoadingHours}h Free Loading/Unloading · Detention{' '}
                {formatINRExact(invoice.commercialTerms.detentionRatePerDayPaise)} / day
              </div>
              {invoice.commercialTerms.termsChecklist &&
                invoice.commercialTerms.termsChecklist.length > 0 && (
                  <div>
                    <strong className="text-[#001633]">Commercial Clauses:</strong>{' '}
                    {invoice.commercialTerms.termsChecklist.join(' · ')}
                  </div>
                )}
            </div>
          )}
        </div>

        {/* Freight & GST Breakdown Table */}
        <div className="border border-[#e0e3e6] rounded-lg overflow-hidden">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#f2f4f7] border-b border-[#e0e3e6] text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                <th className="py-2.5 px-3">Freight & Tax Description</th>
                <th className="py-2.5 px-3">SAC</th>
                <th className="py-2.5 px-3 text-right">Rate / Basis</th>
                <th className="py-2.5 px-3 text-right">Amount (INR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e0e3e6]">
              <tr>
                <td className="py-2.5 px-3">
                  <div className="font-semibold text-[#001633]">
                    Road Freight Transportation ({invoice.consignment.originCity} →{' '}
                    {invoice.consignment.destCity})
                  </div>
                  <div className="text-[11px] text-[#44474e]">
                    {invoice.consignment.vehicleType} · {invoice.consignment.weightMt} MT ·{' '}
                    {invoice.consignment.distanceKm} km
                  </div>
                </td>
                <td className="py-2.5 px-3 font-mono text-xs">{invoice.sacCode}</td>
                <td className="py-2.5 px-3 text-right tabular-nums text-xs text-[#44474e]">
                  {formatINRExact(invoice.financials.perMtRatePaise)} / MT
                </td>
                <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-[#001633]">
                  {formatINRExact(invoice.financials.baseFreightPaise)}
                </td>
              </tr>

              {invoice.supplyType === 'INTRA_STATE' ? (
                <>
                  <tr>
                    <td className="py-2 px-3 text-[#44474e]">
                      CGST @ {invoice.financials.cgstRatePercent.toFixed(1)}% (Intra-State GTA)
                    </td>
                    <td className="py-2 px-3 font-mono text-xs">{invoice.sacCode}</td>
                    <td className="py-2 px-3 text-right tabular-nums text-xs text-[#44474e]">
                      2.5%
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums">
                      {formatINRExact(invoice.financials.cgstPaise)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 text-[#44474e]">
                      SGST @ {invoice.financials.sgstRatePercent.toFixed(1)}% (Intra-State GTA)
                    </td>
                    <td className="py-2 px-3 font-mono text-xs">{invoice.sacCode}</td>
                    <td className="py-2 px-3 text-right tabular-nums text-xs text-[#44474e]">
                      2.5%
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums">
                      {formatINRExact(invoice.financials.sgstPaise)}
                    </td>
                  </tr>
                </>
              ) : (
                <tr>
                  <td className="py-2 px-3 text-[#44474e]">
                    IGST @ {invoice.financials.igstRatePercent.toFixed(1)}% (Inter-State GTA)
                  </td>
                  <td className="py-2 px-3 font-mono text-xs">{invoice.sacCode}</td>
                  <td className="py-2 px-3 text-right tabular-nums text-xs text-[#44474e]">
                    5.0%
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums">
                    {formatINRExact(invoice.financials.igstPaise)}
                  </td>
                </tr>
              )}

              <tr className="bg-[#d5e3ff]/40 font-bold text-[#001633]">
                <td className="py-3 px-3" colSpan={2}>
                  Grand Total Invoice Value
                </td>
                <td className="py-3 px-3 text-right text-xs font-semibold">
                  GST {invoice.financials.gstRatePercent}% ({formatINRExact(invoice.financials.totalTaxPaise)})
                </td>
                <td className="py-3 px-3 text-right tabular-nums text-base">
                  {formatINRExact(invoice.financials.grandTotalPaise)}
                </td>
              </tr>
            </tbody>
          </table>
          <div className="px-3 py-2.5 bg-[#f7f9fc] border-t border-[#e0e3e6] text-xs text-[#44474e]">
            <strong className="text-[#001633]">Amount in Words:</strong>{' '}
            {invoice.financials.amountInWords}
          </div>
        </div>

        {/* Escrow Settlement Reconciliation */}
        <div className="p-3.5 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-[#001633]">
            <ShieldCheck className="w-4 h-4 text-[#218653] shrink-0" />
            <span>
              Escrow Settlement: {invoice.financials.advancePercent ?? 15}% Advance{' '}
              <strong>
                {formatINRExact(invoice.financials.advancePaise)} (
                {invoice.financials.advancePaid ? 'Paid' : 'Due'})
              </strong>{' '}
              · {invoice.financials.balancePercent ?? (100 - (invoice.financials.advancePercent ?? 15))}% Balance{' '}
              <strong>
                {formatINRExact(invoice.financials.balancePaise)} (
                {invoice.financials.balanceReleased
                  ? 'Released'
                  : invoice.financials.hasOpenDispute
                  ? 'Disputed / Held'
                  : 'Held Pending Release'}
                )
              </strong>
            </span>
          </div>
          <span className="text-[#74777f]">{invoice.taxMechanism}</span>
        </div>

        {/* Actions */}
        <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold text-[#191c1e] cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 h-10 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-sm font-semibold text-[#001633] cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Print Summary</span>
          </button>
          <button
            type="button"
            disabled={downloading}
            onClick={onDownloadPdf}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 h-10 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            <FileDown className="w-4 h-4 text-[#ffb77d]" />
            <span>{downloading ? 'Generating PDF...' : 'Download PDF Invoice'}</span>
          </button>
        </div>
      </div>
    </BottomSheetModal>
  );
}
