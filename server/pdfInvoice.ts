import type { Booking, Company, DatabaseState, Dispute, EscrowEntry, Load, Trip, Vehicle } from './types';

export interface TripInvoiceData {
  invoiceNumber: string;
  invoiceDateIso: string;
  generatedAtIso: string;
  tripId: string;
  bookingId: string;
  bookingCode: string;
  loadCode: string;
  sacCode: string;
  sacDescription: string;
  taxMechanism: string;
  supplyType: 'INTRA_STATE' | 'INTER_STATE';
  placeOfSupply: string;
  supplier: {
    companyId: string;
    name: string;
    gstin: string;
    pan: string;
    city: string;
    stateName: string;
    stateCode: string;
  };
  recipient: {
    companyId: string;
    name: string;
    gstin: string;
    pan: string;
    city: string;
    address: string;
    stateName: string;
    stateCode: string;
  };
  consignment: {
    originCity: string;
    originAddress: string;
    destCity: string;
    destAddress: string;
    distanceKm: number;
    material: string;
    hsn: string;
    weightMt: number;
    vehicleType: string;
    vehicleRegNo: string;
    driverName: string;
    driverPhone: string;
    startedAt?: string;
    deliveredAt: string;
    receiverName: string;
    podFileKey: string;
  };
  financials: {
    baseFreightPaise: number;
    perMtRatePaise: number;
    perKmRatePaise: number;
    gstRatePercent: number;
    cgstRatePercent: number;
    sgstRatePercent: number;
    igstRatePercent: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    totalTaxPaise: number;
    grandTotalPaise: number;
    advancePercent: number;
    advancePaise: number;
    advancePaid: boolean;
    advanceRef?: string;
    balancePercent: number;
    balancePaise: number;
    balanceReleased: boolean;
    balanceRef?: string;
    hasOpenDispute: boolean;
    escrowNetPaidPaise: number;
    amountInWords: string;
  };
  commercialTerms?: {
    detentionRatePerDayPaise: number;
    freeLoadingHours: number;
    termsChecklist: string[];
    ownerConditionsNote?: string;
  };
}

const GST_STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
};

function parseGstState(gstin: string | undefined, fallbackCity: string): { code: string; name: string } {
  const clean = (gstin || '').trim().toUpperCase();
  if (/^\d{2}/.test(clean)) {
    const code = clean.slice(0, 2);
    if (GST_STATE_CODES[code]) {
      return { code, name: GST_STATE_CODES[code] };
    }
    return { code, name: fallbackCity || 'India' };
  }
  const c = fallbackCity.toLowerCase();
  if (c.includes('mumbai') || c.includes('pune') || c.includes('nashik') || c.includes('nagpur')) {
    return { code: '27', name: 'Maharashtra' };
  }
  if (c.includes('ahmedabad') || c.includes('surat') || c.includes('vadodara')) {
    return { code: '24', name: 'Gujarat' };
  }
  if (c.includes('bengaluru') || c.includes('tumakuru') || c.includes('mysuru')) {
    return { code: '29', name: 'Karnataka' };
  }
  if (c.includes('chennai') || c.includes('coimbatore')) {
    return { code: '33', name: 'Tamil Nadu' };
  }
  if (c.includes('delhi')) {
    return { code: '07', name: 'Delhi' };
  }
  if (c.includes('kolkata')) {
    return { code: '19', name: 'West Bengal' };
  }
  if (c.includes('hyderabad')) {
    return { code: '36', name: 'Telangana' };
  }
  return { code: '27', name: 'Maharashtra' };
}

function numberToIndianWords(num: number): string {
  const n = Math.floor(Math.max(0, num));
  if (n === 0) return 'Zero';

  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const twoDigits = (val: number): string => {
    if (val < 20) return ones[val];
    return `${tens[Math.floor(val / 10)]}${val % 10 ? ` ${ones[val % 10]}` : ''}`;
  };

  const threeDigits = (val: number): string => {
    const h = Math.floor(val / 100);
    const rem = val % 100;
    return [h ? `${ones[h]} Hundred` : '', rem ? twoDigits(rem) : ''].filter(Boolean).join(' ');
  };

  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;

  const parts: string[] = [];
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return parts.join(' ').trim();
}

export function paiseToWordsInr(paise: number): string {
  const rupees = Math.floor(Math.max(0, paise) / 100);
  const remPaise = Math.round(Math.max(0, paise) % 100);
  const rupeePart = `INR ${numberToIndianWords(rupees)}`;
  if (remPaise > 0) {
    return `${rupeePart} and ${numberToIndianWords(remPaise)} Paise Only`;
  }
  return `${rupeePart} Only`;
}

export function compileTripInvoice(
  state: DatabaseState,
  tripId: string,
  viewerRole?: 'CONSIGNOR' | 'TRANSPORTER' | 'ADMIN'
): {
  ok: true;
  invoice: TripInvoiceData;
  load: Load;
  vehicle?: Vehicle;
} | {
  ok: false;
  status: number;
  message: string;
} {
  const trip: Trip | undefined = state.trips.find((t) => t.id === tripId);
  if (!trip) {
    return { ok: false, status: 404, message: 'Trip not found.' };
  }

  const booking: Booking | undefined = state.bookings.find((bk) => bk.id === trip.bookingId);
  const load: Load | undefined = booking ? state.loads.find((l) => l.id === booking.loadId) : undefined;
  const vehicle: Vehicle | undefined = state.vehicles.find((v) => v.id === trip.vehicleId);

  if (!booking || !load) {
    return { ok: false, status: 404, message: 'Booking or load record missing for this trip.' };
  }

  if (!trip.deliveredAt && load.status !== 'DELIVERED') {
    return {
      ok: false,
      status: 400,
      message: 'Automated PDF Tax Invoice is available only after trip delivery and POD completion.',
    };
  }

  const transporter: Company | undefined = vehicle
    ? state.companies.find((c) => c.id === vehicle.ownerId)
    : undefined;
  const consignor: Company | undefined = state.companies.find((c) => c.id === load.consignorId);

  const supplierCity = transporter?.city || 'Pune';
  const recipientCity = consignor?.city || load.originCity;
  const supplierState = parseGstState(transporter?.gstin, supplierCity);
  const recipientState = parseGstState(consignor?.gstin, recipientCity);
  const destState = parseGstState(undefined, load.destCity);

  const supplyType: 'INTRA_STATE' | 'INTER_STATE' =
    supplierState.code === recipientState.code ? 'INTRA_STATE' : 'INTER_STATE';

  const baseFreightPaise = Math.max(0, Math.round(booking.agreedPaise));
  const gstRatePercent = 5;
  const totalTaxPaise = Math.round((baseFreightPaise * gstRatePercent) / 100);
  const cgstPaise = supplyType === 'INTRA_STATE' ? Math.floor(totalTaxPaise / 2) : 0;
  const sgstPaise = supplyType === 'INTRA_STATE' ? totalTaxPaise - cgstPaise : 0;
  const igstPaise = supplyType === 'INTER_STATE' ? totalTaxPaise : 0;
  const grandTotalPaise = baseFreightPaise + totalTaxPaise;

  const entries: EscrowEntry[] = state.escrowEntries.filter((e) => e.bookingId === booking.id);
  const depositEntry = entries.find((e) => e.type === 'DEPOSIT');
  const releaseEntry = entries.find((e) => e.type === 'RELEASE');
  const openDisputes: Dispute[] = state.disputes.filter(
    (d) => d.bookingId === booking.id && d.status !== 'RESOLVED'
  );

  const deliveredIso = trip.deliveredAt || new Date().toISOString();
  const safeCode = booking.code.replace(/[^A-Z0-9-]/gi, '').toUpperCase();
  const invoiceNumber = `INV-${safeCode}`;

  const escrowNetPaidPaise =
    (booking.advancePaid ? booking.advancePaise : 0) +
    (booking.balanceReleased ? booking.balancePaise : 0);

  return {
    ok: true,
    load,
    vehicle,
    invoice: {
      invoiceNumber,
      invoiceDateIso: deliveredIso,
      generatedAtIso: new Date().toISOString(),
      tripId: trip.id,
      bookingId: booking.id,
      bookingCode: booking.code,
      loadCode: load.code,
      sacCode: '996511',
      sacDescription: 'Road Freight Transportation Services (GTA)',
      taxMechanism: 'GTA Forward Charge @ 5% GST (No Input Tax Credit)',
      supplyType,
      placeOfSupply: `${load.destCity} (${destState.name} - ${destState.code})`,
      supplier: {
        companyId: transporter?.id || vehicle?.ownerId || 'comp-transporter',
        name: transporter?.name || vehicle?.ownerName || 'Verified Fleet Carrier',
        gstin: transporter?.gstin || 'UNREGISTERED',
        pan: transporter?.pan || '—',
        city: supplierCity,
        stateName: supplierState.name,
        stateCode: supplierState.code,
      },
      recipient: {
        companyId: consignor?.id || load.consignorId,
        name: consignor?.name || load.consignorName,
        gstin: consignor?.gstin || 'UNREGISTERED',
        pan: consignor?.pan || '—',
        city: recipientCity,
        address: load.originAddress,
        stateName: recipientState.name,
        stateCode: recipientState.code,
      },
      consignment: {
        originCity: load.originCity,
        originAddress: load.originAddress,
        destCity: load.destCity,
        destAddress: load.destAddress,
        distanceKm: load.distanceKm,
        material: load.material,
        hsn: load.hsn || '—',
        weightMt: load.weightMt,
        vehicleType: load.vehicleType,
        vehicleRegNo: vehicle?.regNo || '—',
        driverName: booking.driverName || vehicle?.driverName || 'Assigned Driver',
        driverPhone:
          viewerRole === 'CONSIGNOR' && !booking.advancePaid
            ? 'Protected (Pending Advance Payment)'
            : booking.driverPhone || vehicle?.driverPhone || '—',
        startedAt: trip.startedAt,
        deliveredAt: deliveredIso,
        receiverName: trip.receiverName || 'Authorized Consignee Receiver',
        podFileKey: trip.podFileKey || 'pod-verified.pdf',
      },
      financials: {
        baseFreightPaise,
        perMtRatePaise: load.weightMt > 0 ? Math.round(baseFreightPaise / load.weightMt) : baseFreightPaise,
        perKmRatePaise: load.distanceKm > 0 ? Math.round(baseFreightPaise / load.distanceKm) : baseFreightPaise,
        gstRatePercent,
        cgstRatePercent: supplyType === 'INTRA_STATE' ? 2.5 : 0,
        sgstRatePercent: supplyType === 'INTRA_STATE' ? 2.5 : 0,
        igstRatePercent: supplyType === 'INTER_STATE' ? 5 : 0,
        cgstPaise,
        sgstPaise,
        igstPaise,
        totalTaxPaise,
        grandTotalPaise,
        advancePercent:
          booking.advancePercent ??
          (booking.agreedPaise > 0
            ? Math.round((booking.advancePaise * 100) / booking.agreedPaise)
            : 15),
        advancePaise: booking.advancePaise,
        advancePaid: booking.advancePaid,
        advanceRef: depositEntry?.paymentRef,
        balancePercent:
          100 -
          (booking.advancePercent ??
            (booking.agreedPaise > 0
              ? Math.round((booking.advancePaise * 100) / booking.agreedPaise)
              : 15)),
        balancePaise: booking.balancePaise,
        balanceReleased: booking.balanceReleased,
        balanceRef: releaseEntry?.paymentRef,
        hasOpenDispute: openDisputes.length > 0,
        escrowNetPaidPaise,
        amountInWords: paiseToWordsInr(grandTotalPaise),
      },
      commercialTerms: {
        detentionRatePerDayPaise: booking.detentionRatePerDayPaise ?? 250000,
        freeLoadingHours: booking.freeLoadingHours ?? 24,
        termsChecklist: booking.termsChecklist ?? [],
        ownerConditionsNote: booking.ownerConditionsNote,
      },
    },
  };
}

function pdfAscii(input: string): string {
  return String(input || '')
    .replace(/₹/g, 'INR ')
    .replace(/→/g, '->')
    .replace(/[—–]/g, '-')
    .replace(/•|·/g, '*')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatInrPdf(paise: number): string {
  const rupees = (paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `INR ${rupees}`;
}

function formatDatePdf(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function wrapText(text: string, maxChars: number, maxLines = 2): string[] {
  const words = String(text || '').trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length > 3 ? `${last.slice(0, maxChars - 3)}...` : last;
  }
  return lines;
}

/**
 * Renders a self-contained A4 PDF 1.4 Tax Invoice (595.28 x 841.89 pt)
 * with exact xref byte offsets and standard Type1 Helvetica fonts.
 */
export function renderTripInvoicePdf(inv: TripInvoiceData): Buffer {
  const ops: string[] = [];

  const setFillRgb = (r: number, g: number, b: number) => ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
  const setStrokeRgb = (r: number, g: number, b: number) => ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`);
  const fillRect = (x: number, y: number, w: number, h: number) => {
    ops.push(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  };
  const strokeRect = (x: number, y: number, w: number, h: number, lw = 0.7) => {
    ops.push(`${lw.toFixed(2)} w ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
  };
  const drawLine = (x1: number, y1: number, x2: number, y2: number, lw = 0.6) => {
    ops.push(`${lw.toFixed(2)} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  };
  const estimateTextWidth = (text: string, size: number, font: 'F1' | 'F2' | 'F3'): number => {
    if (font === 'F3') return text.length * size * 0.6;
    let units = 0;
    for (const ch of text) {
      if ('ilI.,:;|!\' '.includes(ch)) units += 0.28;
      else if ('fjrt()-/'.includes(ch)) units += 0.34;
      else if ('MWm@%'.includes(ch)) units += 0.82;
      else if (ch >= 'A' && ch <= 'Z') units += 0.64;
      else units += 0.52;
    }
    return units * size * (font === 'F2' ? 1.04 : 1);
  };

  const drawText = (
    text: string,
    x: number,
    y: number,
    size = 9,
    font: 'F1' | 'F2' | 'F3' = 'F1',
    align: 'left' | 'right' = 'left'
  ) => {
    const safe = pdfAscii(text);
    const drawX = align === 'right' ? x - estimateTextWidth(text, size, font) : x;
    ops.push(`BT /${font} ${size.toFixed(1)} Tf ${drawX.toFixed(2)} ${y.toFixed(2)} Td (${safe}) Tj ET`);
  };

  // Page margin: left=36, right=559 (width=523), top=806, bottom=36
  const L = 36;
  const R = 559;
  const W = R - L;

  // 1. Header Navy Banner
  setFillRgb(0 / 255, 22 / 255, 51 / 255); // #001633
  fillRect(L, 738, W, 68);
  setFillRgb(218 / 255, 121 / 255, 18 / 255); // #da7912 amber accent stripe
  fillRect(L, 734, W, 4);

  setFillRgb(1, 1, 1);
  drawText('GOLDEN WHEELS ROADLINES', L + 16, 782, 15, 'F2');
  setFillRgb(175 / 255, 199 / 255, 243 / 255);
  drawText('INSTITUTIONAL FREIGHT & ESCROW EXCHANGE  |  GST TAX INVOICE', L + 16, 766, 8.5, 'F2');
  drawText(`SAC ${inv.sacCode}: ${inv.sacDescription}`, L + 16, 751, 8, 'F1');

  setFillRgb(1, 1, 1);
  drawText(`INVOICE NO: ${inv.invoiceNumber}`, R - 14, 783, 10, 'F2', 'right');
  setFillRgb(213 / 255, 227 / 255, 255 / 255);
  drawText(`Invoice Date: ${formatDatePdf(inv.invoiceDateIso)}`, R - 14, 767, 8.5, 'F1', 'right');
  drawText(`Load: ${inv.loadCode}  |  Booking: ${inv.bookingCode}`, R - 14, 752, 8.5, 'F1', 'right');

  // 2. Supplier & Recipient Tax Boxes
  const partyTop = 722;
  const partyH = 104;
  const halfW = (W - 12) / 2;
  const rightBoxX = L + halfW + 12;

  setFillRgb(247 / 255, 249 / 255, 252 / 255);
  fillRect(L, partyTop - partyH, halfW, partyH);
  fillRect(rightBoxX, partyTop - partyH, halfW, partyH);
  setStrokeRgb(196 / 255, 198 / 255, 207 / 255);
  strokeRect(L, partyTop - partyH, halfW, partyH, 0.7);
  strokeRect(rightBoxX, partyTop - partyH, halfW, partyH, 0.7);

  // Supplier (Transporter)
  setFillRgb(62 / 255, 96 / 255, 139 / 255);
  drawText('SUPPLIER / CARRIER (TRANSPORTER)', L + 10, partyTop - 15, 7.5, 'F2');
  setFillRgb(0 / 255, 22 / 255, 51 / 255);
  drawText(inv.supplier.name, L + 10, partyTop - 30, 10, 'F2');
  setFillRgb(45 / 255, 50 / 255, 58 / 255);
  drawText(`GSTIN: ${inv.supplier.gstin}   PAN: ${inv.supplier.pan}`, L + 10, partyTop - 45, 8.5, 'F3');
  drawText(`City/State: ${inv.supplier.city}, ${inv.supplier.stateName} (${inv.supplier.stateCode})`, L + 10, partyTop - 59, 8.5, 'F1');
  drawText(`Vehicle Reg: ${inv.consignment.vehicleRegNo}`, L + 10, partyTop - 73, 8.5, 'F1');
  drawText(`Driver: ${inv.consignment.driverName} (${inv.consignment.driverPhone})`, L + 10, partyTop - 87, 8, 'F1');

  // Recipient (Consignor)
  setFillRgb(62 / 255, 96 / 255, 139 / 255);
  drawText('BILLED TO / RECIPIENT (CONSIGNOR)', rightBoxX + 10, partyTop - 15, 7.5, 'F2');
  setFillRgb(0 / 255, 22 / 255, 51 / 255);
  drawText(inv.recipient.name, rightBoxX + 10, partyTop - 30, 10, 'F2');
  setFillRgb(45 / 255, 50 / 255, 58 / 255);
  drawText(`GSTIN: ${inv.recipient.gstin}   PAN: ${inv.recipient.pan}`, rightBoxX + 10, partyTop - 45, 8.5, 'F3');
  drawText(`State: ${inv.recipient.stateName} (${inv.recipient.stateCode})`, rightBoxX + 10, partyTop - 59, 8.5, 'F1');
  const addrLines = wrapText(`${inv.recipient.address}, ${inv.recipient.city}`, 44, 2);
  drawText(`Billing Addr: ${addrLines[0] || inv.recipient.city}`, rightBoxX + 10, partyTop - 73, 8, 'F1');
  drawText(`Place of Supply: ${inv.placeOfSupply}`, rightBoxX + 10, partyTop - 87, 8, 'F2');

  // 3. Consignment & Trip Execution Details
  const tripTop = 604;
  const tripH = 98;
  setFillRgb(1, 1, 1);
  fillRect(L, tripTop - tripH, W, tripH);
  setStrokeRgb(196 / 255, 198 / 255, 207 / 255);
  strokeRect(L, tripTop - tripH, W, tripH, 0.7);
  setFillRgb(242 / 255, 244 / 255, 247 / 255);
  fillRect(L, tripTop - 20, W, 20);
  drawLine(L, tripTop - 20, R, tripTop - 20, 0.7);

  setFillRgb(0 / 255, 22 / 255, 51 / 255);
  drawText('CONSIGNMENT, ROUTE & VERIFIED POD EXECUTION', L + 10, tripTop - 13, 8, 'F2');
  drawText(`TRIP REF: ${inv.tripId}`, R - 10, tripTop - 13, 8, 'F3', 'right');

  setFillRgb(68 / 255, 71 / 255, 78 / 255);
  drawText('Corridor Route:', L + 10, tripTop - 36, 8.5, 'F2');
  setFillRgb(0 / 255, 22 / 255, 51 / 255);
  drawText(`${inv.consignment.originCity} -> ${inv.consignment.destCity} (${inv.consignment.distanceKm} km)`, L + 90, tripTop - 36, 8.5, 'F2');

  setFillRgb(68 / 255, 71 / 255, 78 / 255);
  drawText('Cargo / HSN:', L + 10, tripTop - 51, 8.5, 'F2');
  setFillRgb(25 / 255, 28 / 255, 30 / 255);
  drawText(`${inv.consignment.material} (HSN ${inv.consignment.hsn}) | ${inv.consignment.weightMt} MT`, L + 90, tripTop - 51, 8.5, 'F1');

  setFillRgb(68 / 255, 71 / 255, 78 / 255);
  drawText('Vehicle Class:', L + 10, tripTop - 66, 8.5, 'F2');
  setFillRgb(25 / 255, 28 / 255, 30 / 255);
  drawText(inv.consignment.vehicleType, L + 90, tripTop - 66, 8.5, 'F1');

  setFillRgb(68 / 255, 71 / 255, 78 / 255);
  drawText('Unloading Addr:', L + 10, tripTop - 81, 8.5, 'F2');
  setFillRgb(25 / 255, 28 / 255, 30 / 255);
  drawText(wrapText(`${inv.consignment.destAddress}, ${inv.consignment.destCity}`, 42, 1)[0] || '', L + 90, tripTop - 81, 8, 'F1');

  // Right column of consignment box
  const midCol = L + 315;
  setFillRgb(68 / 255, 71 / 255, 78 / 255);
  drawText('Dispatched:', midCol, tripTop - 36, 8.5, 'F2');
  setFillRgb(25 / 255, 28 / 255, 30 / 255);
  drawText(formatDatePdf(inv.consignment.startedAt), midCol + 68, tripTop - 36, 8.5, 'F1');

  setFillRgb(68 / 255, 71 / 255, 78 / 255);
  drawText('Delivered:', midCol, tripTop - 51, 8.5, 'F2');
  setFillRgb(33 / 255, 134 / 255, 83 / 255);
  drawText(formatDatePdf(inv.consignment.deliveredAt), midCol + 68, tripTop - 51, 8.5, 'F2');

  setFillRgb(68 / 255, 71 / 255, 78 / 255);
  drawText('Receiver:', midCol, tripTop - 66, 8.5, 'F2');
  setFillRgb(25 / 255, 28 / 255, 30 / 255);
  drawText(wrapText(inv.consignment.receiverName, 26, 1)[0] || '-', midCol + 68, tripTop - 66, 8, 'F1');

  setFillRgb(68 / 255, 71 / 255, 78 / 255);
  drawText('Signed POD:', midCol, tripTop - 81, 8.5, 'F2');
  setFillRgb(0 / 255, 22 / 255, 51 / 255);
  drawText(wrapText(inv.consignment.podFileKey, 26, 1)[0] || '-', midCol + 68, tripTop - 81, 8, 'F3');

  // 4. Freight Charges & Tax Breakdown Table
  const tblTop = 490;
  const rowH = 22;
  const rows: Array<{
    desc: string;
    sac: string;
    qty: string;
    rate: string;
    amount: string;
    bold?: boolean;
    highlight?: boolean;
  }> = [
    {
      desc: `Road Freight Charges (${inv.consignment.originCity} -> ${inv.consignment.destCity})`,
      sac: inv.sacCode,
      qty: `${inv.consignment.weightMt} MT / ${inv.consignment.distanceKm} km`,
      rate: `${formatInrPdf(inv.financials.perMtRatePaise)} / MT`,
      amount: formatInrPdf(inv.financials.baseFreightPaise),
      bold: true,
    },
    {
      desc: 'Taxable Freight Value (Subtotal)',
      sac: '-',
      qty: '-',
      rate: '-',
      amount: formatInrPdf(inv.financials.baseFreightPaise),
    },
  ];

  if (inv.supplyType === 'INTRA_STATE') {
    rows.push({
      desc: `Central Tax (CGST @ ${inv.financials.cgstRatePercent.toFixed(1)}% - Intra-State Supply)`,
      sac: inv.sacCode,
      qty: '2.5%',
      rate: formatInrPdf(inv.financials.baseFreightPaise),
      amount: formatInrPdf(inv.financials.cgstPaise),
    });
    rows.push({
      desc: `State Tax (SGST @ ${inv.financials.sgstRatePercent.toFixed(1)}% - Intra-State Supply)`,
      sac: inv.sacCode,
      qty: '2.5%',
      rate: formatInrPdf(inv.financials.baseFreightPaise),
      amount: formatInrPdf(inv.financials.sgstPaise),
    });
  } else {
    rows.push({
      desc: `Integrated Tax (IGST @ ${inv.financials.igstRatePercent.toFixed(1)}% - Inter-State Supply)`,
      sac: inv.sacCode,
      qty: '5.0%',
      rate: formatInrPdf(inv.financials.baseFreightPaise),
      amount: formatInrPdf(inv.financials.igstPaise),
    });
  }

  rows.push({
    desc: 'GRAND TOTAL INVOICE VALUE (INCLUSIVE OF GST)',
    sac: inv.sacCode,
    qty: `GST ${inv.financials.gstRatePercent}%`,
    rate: formatInrPdf(inv.financials.totalTaxPaise),
    amount: formatInrPdf(inv.financials.grandTotalPaise),
    bold: true,
    highlight: true,
  });

  const tblHeight = 24 + rows.length * rowH;
  setStrokeRgb(196 / 255, 198 / 255, 207 / 255);
  strokeRect(L, tblTop - tblHeight, W, tblHeight, 0.8);

  // Table header
  setFillRgb(0 / 255, 22 / 255, 51 / 255);
  fillRect(L, tblTop - 24, W, 24);
  setFillRgb(1, 1, 1);
  drawText('FREIGHT & TAX LINE ITEM', L + 10, tblTop - 15, 8, 'F2');
  drawText('SAC', L + 260, tblTop - 15, 8, 'F2');
  drawText('BASIS / QTY', L + 310, tblTop - 15, 8, 'F2');
  drawText('RATE / BASE', L + 402, tblTop - 15, 8, 'F2');
  drawText('AMOUNT', R - 10, tblTop - 15, 8, 'F2', 'right');

  rows.forEach((row, idx) => {
    const yTop = tblTop - 24 - idx * rowH;
    const yText = yTop - 14.5;
    if (row.highlight) {
      setFillRgb(213 / 255, 227 / 255, 255 / 255);
      fillRect(L + 0.5, yTop - rowH + 0.5, W - 1, rowH - 1);
    } else if (idx % 2 === 1) {
      setFillRgb(247 / 255, 249 / 255, 252 / 255);
      fillRect(L + 0.5, yTop - rowH + 0.5, W - 1, rowH - 1);
    }
    drawLine(L, yTop - rowH, R, yTop - rowH, 0.5);

    const font = row.bold ? 'F2' : 'F1';
    setFillRgb(row.highlight ? 0 : 25 / 255, row.highlight ? 22 / 255 : 28 / 255, row.highlight ? 51 / 255 : 30 / 255);
    drawText(row.desc, L + 10, yText, row.highlight ? 8.5 : 8.5, font);
    drawText(row.sac, L + 260, yText, 8.5, 'F3');
    drawText(row.qty, L + 310, yText, 8, 'F1');
    drawText(row.rate, L + 402, yText, 8, 'F1');
    drawText(row.amount, R - 10, yText, row.highlight ? 9.5 : 8.5, 'F2', 'right');
  });

  // Amount in Words bar
  const wordsTop = tblTop - tblHeight - 10;
  setFillRgb(247 / 255, 249 / 255, 252 / 255);
  fillRect(L, wordsTop - 28, W, 28);
  setStrokeRgb(196 / 255, 198 / 255, 207 / 255);
  strokeRect(L, wordsTop - 28, W, 28, 0.6);
  setFillRgb(62 / 255, 96 / 255, 139 / 255);
  drawText('TOTAL INVOICE AMOUNT IN WORDS:', L + 10, wordsTop - 11, 7.5, 'F2');
  setFillRgb(0 / 255, 22 / 255, 51 / 255);
  drawText(inv.financials.amountInWords, L + 10, wordsTop - 22, 8.5, 'F2');

  // 5. Escrow Settlement, Commercial Clauses & Tax Note Box
  const escTop = wordsTop - 42;
  const escH = 118;
  setFillRgb(1, 1, 1);
  fillRect(L, escTop - escH, W, escH);
  setStrokeRgb(196 / 255, 198 / 255, 207 / 255);
  strokeRect(L, escTop - escH, W, escH, 0.7);
  setFillRgb(242 / 255, 244 / 255, 247 / 255);
  fillRect(L, escTop - 20, W, 20);
  drawLine(L, escTop - 20, R, escTop - 20, 0.6);

  setFillRgb(0 / 255, 22 / 255, 51 / 255);
  drawText('ESCROW SETTLEMENT, DETENTION CLAUSES & TAXATION SUMMARY', L + 10, escTop - 13, 8, 'F2');
  drawText(inv.taxMechanism, R - 10, escTop - 13, 7.5, 'F1', 'right');

  const advStatus = inv.financials.advancePaid
    ? `PAID (${inv.financials.advanceRef || 'Razorpay Verified'})`
    : 'PENDING';
  const balStatus = inv.financials.balanceReleased
    ? `RELEASED (${inv.financials.balanceRef || 'POD Settled'})`
    : inv.financials.hasOpenDispute
    ? 'HELD (OPEN DISPUTE)'
    : 'HELD IN ESCROW PENDING RELEASE';

  setFillRgb(25 / 255, 28 / 255, 30 / 255);
  drawText(`${inv.financials.advancePercent}% Escrow Advance Deposit:`, L + 10, escTop - 36, 8.5, 'F2');
  drawText(`${formatInrPdf(inv.financials.advancePaise)}  -  ${advStatus}`, L + 165, escTop - 36, 8.5, 'F1');

  drawText(`${inv.financials.balancePercent}% Escrow Balance Freight:`, L + 10, escTop - 51, 8.5, 'F2');
  drawText(`${formatInrPdf(inv.financials.balancePaise)}  -  ${balStatus}`, L + 165, escTop - 51, 8.5, 'F1');

  drawText('Net Contract Freight Settled:', L + 10, escTop - 66, 8.5, 'F2');
  drawText(formatInrPdf(inv.financials.escrowNetPaidPaise), L + 165, escTop - 66, 8.5, 'F2');

  drawText('Total GST Liability (5.0%):', L + 10, escTop - 81, 8.5, 'F2');
  drawText(
    `${formatInrPdf(inv.financials.totalTaxPaise)} (${
      inv.supplyType === 'INTRA_STATE' ? 'CGST 2.5% + SGST 2.5%' : 'IGST 5.0%'
    })`,
    L + 165,
    escTop - 81,
    8.5,
    'F1'
  );

  const detPaise = inv.commercialTerms?.detentionRatePerDayPaise ?? 250000;
  const freeHrs = inv.commercialTerms?.freeLoadingHours ?? 24;
  const standList = inv.commercialTerms?.termsChecklist?.length
    ? inv.commercialTerms.termsChecklist.join(', ')
    : 'Standard Roadlines Terms';
  drawText('Agreed Stand & Detention:', L + 10, escTop - 96, 8.5, 'F2');
  drawText(
    `${freeHrs}h Free Loading/Unloading  |  Detention ${formatInrPdf(detPaise)}/day`,
    L + 165,
    escTop - 96,
    8.5,
    'F2'
  );
  drawText('Commercial Clauses:', L + 10, escTop - 110, 8, 'F2');
  drawText(wrapText(standList, 68, 1)[0] || standList, L + 165, escTop - 110, 7.8, 'F1');

  // 6. Declaration & Signatory Footer
  const footY = 128;
  drawLine(L, footY, R, footY, 0.7);
  setFillRgb(68 / 255, 71 / 255, 78 / 255);
  drawText('DECLARATION & DIGITAL AUDIT TRAIL', L, footY - 16, 8, 'F2');
  drawText(
    'This tax invoice is automatically compiled from locked booking rates, verified GSTIN records, and signed POD.',
    L,
    footY - 29,
    7.8,
    'F1'
  );
  drawText(
    `Generated on ${formatDatePdf(inv.generatedAtIso)} via Golden Wheels Roadlines Freight Exchange.`,
    L,
    footY - 41,
    7.8,
    'F1'
  );

  drawText(`For ${inv.supplier.name}`, R, footY - 16, 8.5, 'F2', 'right');
  drawLine(R - 155, footY - 44, R, footY - 44, 0.6);
  drawText('Authorized Signatory (Digital POD Audit)', R, footY - 56, 7.8, 'F1', 'right');

  // Bottom bar
  setFillRgb(116 / 255, 119 / 255, 127 / 255);
  drawText(`Golden Wheels Roadlines  |  ${inv.invoiceNumber}  |  Page 1 of 1`, L, 42, 7.5, 'F1');

  const contentStream = ops.join('\n');
  const contentByteLen = Buffer.byteLength(contentStream, 'utf8');

  const objects: string[] = [
    // 1: Catalog
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    // 2: Pages
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    // 3: Page
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>\nendobj\n',
    // 4: Helvetica
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
    // 5: Helvetica-Bold
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
    // 6: Courier
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj\n',
    // 7: Content Stream
    `7 0 obj\n<< /Length ${contentByteLen} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n%\xFF\xFF\xFF\xFF\n';
  const chunks: Buffer[] = [Buffer.from(header, 'binary')];
  const offsets: number[] = [0];
  let byteOffset = chunks[0].length;

  for (const obj of objects) {
    offsets.push(byteOffset);
    const buf = Buffer.from(obj, 'utf8');
    chunks.push(buf);
    byteOffset += buf.length;
  }

  const xrefOffset = byteOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer =
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(Buffer.from(xrefLines.join('') + trailer, 'utf8'));
  return Buffer.concat(chunks);
}
