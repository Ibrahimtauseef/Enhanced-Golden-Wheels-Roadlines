import type { BookingDispatchDossier } from '../types';

export function normalizeDigitsForWhatsApp(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = String(phone).replace(/[^\d]/g, '');
  if (!digits) return null;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

export function buildWhatsAppHref(phone: string | undefined | null, text: string): string | null {
  const waDigits = normalizeDigitsForWhatsApp(phone);
  if (!waDigits) return null;
  return `https://wa.me/${waDigits}?text=${encodeURIComponent(text)}`;
}

export function buildTelHref(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = String(phone).replace(/[^\d]/g, '');
  if (digits.length < 10) return null;
  const ten = digits.slice(-10);
  return `tel:+91${ten}`;
}

export function formatRupeesText(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
}

export function buildPartyWhatsAppMessage(
  dossier: BookingDispatchDossier,
  targetParty: 'ADMIN' | 'CONSIGNOR' | 'TRANSPORTER' | 'TRUCK_OWNER' | 'DRIVER'
): string {
  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://goldenwheels.in';
  const factoryLabel =
    dossier.route.factoryName || dossier.route.originAddress || dossier.route.originCity;
  const truckLabel = dossier.truck.regNo
    ? `${dossier.truck.regNo} (${dossier.truck.category || ''})`
    : 'Pending Truck Assignment';

  if (targetParty === 'DRIVER') {
    const passUrl = dossier.parties.driver.gatePassPath
      ? `${originUrl}${dossier.parties.driver.gatePassPath}`
      : `${originUrl}/trips/${dossier.tripId || ''}`;
    return [
      `*GOLDEN WHEELS DRIVER TRIP PASS* (${dossier.bookingCode})`,
      `Load: ${dossier.loadCode} · ${dossier.route.material} (${dossier.route.weightMt} MT)`,
      `Truck: ${truckLabel}`,
      `Factory Loading Point: ${factoryLabel}, ${dossier.route.originCity}`,
      `Destination: ${dossier.route.destAddress}, ${dossier.route.destCity}`,
      `Consignor: ${dossier.parties.consignor.name}${dossier.parties.consignor.mobile ? ` (${dossier.parties.consignor.mobile})` : ''}`,
      `Consignee: ${dossier.parties.consignee.name || 'Receiver'}${dossier.parties.consignee.mobile ? ` (${dossier.parties.consignee.mobile})` : ''}`,
      `Owner: ${dossier.parties.truckOwner.name || 'Fleet Owner'}${dossier.parties.truckOwner.mobile ? ` (${dossier.parties.truckOwner.mobile})` : ''}`,
      `Admin Support: ${dossier.parties.admin.mobile}`,
      `Open Driver Pass to check in & upload Factory Loading Challan:`,
      passUrl,
    ].join('\n');
  }

  if (targetParty === 'ADMIN') {
    const fin = dossier.financials;
    return [
      `*GOLDEN WHEELS ADMIN ESCROW & DISPATCH UPDATE*`,
      `Booking: ${dossier.bookingCode} (${dossier.loadCode})`,
      `Route: ${dossier.route.originCity} → ${dossier.route.destCity}`,
      `Factory Loading: ${factoryLabel}`,
      `Truck: ${truckLabel} · Driver: ${dossier.parties.driver.name || 'Pending'} (${dossier.parties.driver.mobile || 'N/A'})`,
      `Consignor: ${dossier.parties.consignor.name} (${dossier.parties.consignor.mobile || 'N/A'})`,
      `Transporter: ${dossier.parties.transporter.name || 'Fleet'} (${dossier.parties.transporter.mobile || 'N/A'})`,
      fin
        ? `Advance: ${formatRupeesText(fin.advancePaise)} (${fin.advancePercent}%) · Held: ${fin.advanceHeldByAdmin ? 'YES' : fin.advanceReleased ? 'RELEASED' : 'NO'} · Net Release: ${formatRupeesText(fin.netAdvancePayablePaise)}`
        : '',
      dossier.challan.uploaded
        ? `Factory Loading Challan: ${dossier.challan.challanNo || 'Uploaded'} by ${dossier.challan.uploadedByRole || ''}`
        : `Factory Loading Challan: Pending`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (targetParty === 'TRANSPORTER' || targetParty === 'TRUCK_OWNER') {
    const fin = dossier.financials;
    const passUrl = dossier.parties.driver.gatePassPath
      ? `${originUrl}${dossier.parties.driver.gatePassPath}`
      : '';
    return [
      `*GOLDEN WHEELS DISPATCH & PAYMENT RECEIPT* (${dossier.bookingCode})`,
      `Load: ${dossier.loadCode} · ${dossier.route.material} (${dossier.route.weightMt} MT)`,
      `Truck: ${truckLabel}`,
      `Factory Loading Point: ${factoryLabel}, ${dossier.route.originCity}`,
      `Destination: ${dossier.route.destAddress}, ${dossier.route.destCity}`,
      `Consignor: ${dossier.parties.consignor.name}${dossier.parties.consignor.mobile ? ` (${dossier.parties.consignor.mobile})` : ''}`,
      `Consignee: ${dossier.parties.consignee.name || 'Receiver'}${dossier.parties.consignee.mobile ? ` (${dossier.parties.consignee.mobile})` : ''}`,
      fin
        ? `Escrow Receipt: ${formatRupeesText(fin.advancePaise)} held by Admin · Commission (${fin.commissionRuleLabel}): ${formatRupeesText(fin.commissionPaise)} · Net Advance after Factory Challan: ${formatRupeesText(fin.netAdvancePayablePaise)}`
        : '',
      dossier.challan.uploaded
        ? `Factory Challan Uploaded: ${dossier.challan.challanNo || 'Verified'}`
        : `Next Step: Reach factory, load truck & upload Factory Loading Challan for advance release.`,
      passUrl ? `Driver Gate Pass: ${passUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  // CONSIGNOR
  const fin = dossier.financials;
  return [
    `*GOLDEN WHEELS BOOKING & ESCROW RECEIPT* (${dossier.bookingCode})`,
    `Route: ${dossier.route.originCity} → ${dossier.route.destCity}`,
    `Factory Loading: ${factoryLabel}`,
    `Destination: ${dossier.route.destAddress}`,
    `Truck: ${truckLabel}`,
    `Fleet Owner: ${dossier.parties.truckOwner.name || 'Owner'}${dossier.parties.truckOwner.mobile ? ` (${dossier.parties.truckOwner.mobile})` : ''}`,
    `Driver: ${dossier.parties.driver.name || 'Assigned'}${dossier.parties.driver.mobile ? ` (${dossier.parties.driver.mobile})` : ''}`,
    fin
      ? `Advance Held by Admin: ${formatRupeesText(fin.advancePaise)} (${fin.advancePercent}% of ${formatRupeesText(fin.agreedPaise)})`
      : '',
    dossier.challan.uploaded
      ? `Factory Loading Challan: ${dossier.challan.challanNo || 'Uploaded'}`
      : `Escrow Safeguard: Admin holds advance until truck loads & Factory Challan is uploaded.`,
    `Admin Helpline: ${dossier.parties.admin.whatsapp}`,
  ]
    .filter(Boolean)
    .join('\n');
}
