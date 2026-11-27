import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck,
  Lock,
  Navigation,
  ShieldAlert,
  ShieldCheck,
  Truck,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../context/I18nContext';

type Variant =
  | 'OPEN'
  | 'NEGOTIATING'
  | 'BOOKED'
  | 'IN_TRANSIT'
  | 'DELIVERED'
  | 'DISPUTED'
  | 'DRAFT'
  | 'CANCELLED'
  | 'PENDING'
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'ACCEPTED'
  | 'COUNTERED'
  | 'WITHDRAWN'
  | 'VERIFIED'
  | 'RERUB_REQUESTED'
  | 'EXPIRING'
  | 'DEPOSIT'
  | 'RELEASE'
  | 'REFUND'
  | 'FEE'
  | 'RESOLVED'
  | 'UNDER_REVIEW'
  | 'MATCHED'
  | 'NAME_MISMATCH'
  | 'PENDING_CHECK'
  | 'NOT_STARTED'
  | 'CONSENT_REQUIRED'
  | 'MISMATCH'
  | 'EXPIRED'
  | 'MANUAL_REVIEW'
  | 'UNAVAILABLE'
  | 'LMV'
  | 'MGV'
  | 'HMV'
  | 'TRANS'
  | 'TRAILER'
  | 'NOT_LINKED'
  | 'PENDING_VALIDATION'
  | 'VALIDATED'
  | 'INVALID';

const STYLES: Record<string, { bg: string; text: string; border: string; label: string }> = {
  OPEN: { bg: 'bg-[#d5e3ff]/60', text: 'text-[#001633]', border: 'border-[#afc7f3]', label: 'Open' },
  NEGOTIATING: { bg: 'bg-[#fff3e6]', text: 'text-[#b55f06]', border: 'border-[#ffb77d]', label: 'Negotiating' },
  BOOKED: { bg: 'bg-[#e6eef8]', text: 'text-[#102b4e]', border: 'border-[#afc7f3]', label: 'Booked' },
  IN_TRANSIT: { bg: 'bg-[#e8f0fe]', text: 'text-[#1e4b85]', border: 'border-[#adceff]', label: 'In Transit' },
  DELIVERED: { bg: 'bg-[#e6f4ec]', text: 'text-[#218653]', border: 'border-[#a7dec0]', label: 'Delivered' },
  DISPUTED: { bg: 'bg-[#ffdad6]', text: 'text-[#ba1a1a]', border: 'border-[#f2b8b5]', label: 'Disputed' },
  DRAFT: { bg: 'bg-[#eceef1]', text: 'text-[#44474e]', border: 'border-[#c4c6cf]', label: 'Draft' },
  CANCELLED: { bg: 'bg-[#eceef1]', text: 'text-[#74777f]', border: 'border-[#c4c6cf]', label: 'Cancelled' },
  PENDING: { bg: 'bg-[#fff3e6]', text: 'text-[#b55f06]', border: 'border-[#ffb77d]', label: 'Pending' },
  IN_REVIEW: { bg: 'bg-[#e8f0fe]', text: 'text-[#3e608b]', border: 'border-[#afc7f3]', label: 'In Review' },
  APPROVED: { bg: 'bg-[#e6f4ec]', text: 'text-[#218653]', border: 'border-[#a7dec0]', label: 'Approved' },
  REJECTED: { bg: 'bg-[#ffdad6]', text: 'text-[#ba1a1a]', border: 'border-[#f2b8b5]', label: 'Rejected' },
  ACCEPTED: { bg: 'bg-[#e6f4ec]', text: 'text-[#218653]', border: 'border-[#a7dec0]', label: 'Accepted' },
  COUNTERED: { bg: 'bg-[#eceef1]', text: 'text-[#44474e]', border: 'border-[#c4c6cf]', label: 'Countered' },
  WITHDRAWN: { bg: 'bg-[#eceef1]', text: 'text-[#74777f]', border: 'border-[#c4c6cf]', label: 'Withdrawn' },
  VERIFIED: { bg: 'bg-[#e6f4ec]', text: 'text-[#218653]', border: 'border-[#a7dec0]', label: 'Verified' },
  RERUB_REQUESTED: { bg: 'bg-[#ffdad6]', text: 'text-[#ba1a1a]', border: 'border-[#f2b8b5]', label: 'Re-rub Requested' },
  EXPIRING: { bg: 'bg-[#fff3e6]', text: 'text-[#b55f06]', border: 'border-[#ffb77d]', label: 'Expiring Soon' },
  DEPOSIT: { bg: 'bg-[#e8f0fe]', text: 'text-[#001633]', border: 'border-[#afc7f3]', label: 'Escrow Deposit' },
  RELEASE: { bg: 'bg-[#e6f4ec]', text: 'text-[#218653]', border: 'border-[#a7dec0]', label: 'Released' },
  REFUND: { bg: 'bg-[#ffdad6]', text: 'text-[#ba1a1a]', border: 'border-[#f2b8b5]', label: 'Refunded' },
  FEE: { bg: 'bg-[#eceef1]', text: 'text-[#44474e]', border: 'border-[#c4c6cf]', label: 'Platform Fee' },
  RESOLVED: { bg: 'bg-[#e6f4ec]', text: 'text-[#218653]', border: 'border-[#a7dec0]', label: 'Resolved' },
  UNDER_REVIEW: { bg: 'bg-[#fff3e6]', text: 'text-[#b55f06]', border: 'border-[#ffb77d]', label: 'Under Review' },
  MATCHED: { bg: 'bg-[#e6f4ec]', text: 'text-[#218653]', border: 'border-[#a7dec0]', label: 'Vahan Matched' },
  NAME_MISMATCH: { bg: 'bg-[#fff3e6]', text: 'text-[#b55f06]', border: 'border-[#ffb77d]', label: 'Name Mismatch' },
  PENDING_CHECK: { bg: 'bg-[#eceef1]', text: 'text-[#44474e]', border: 'border-[#c4c6cf]', label: 'Pending Check' },
  NOT_STARTED: { bg: 'bg-[#eceef1]', text: 'text-[#44474e]', border: 'border-[#c4c6cf]', label: 'Not Started' },
  CONSENT_REQUIRED: { bg: 'bg-[#fff3e6]', text: 'text-[#b55f06]', border: 'border-[#ffb77d]', label: 'Consent Needed' },
  MISMATCH: { bg: 'bg-[#ffdad6]', text: 'text-[#ba1a1a]', border: 'border-[#f2b8b5]', label: 'Name Mismatch' },
  EXPIRED: { bg: 'bg-[#ffdad6]', text: 'text-[#ba1a1a]', border: 'border-[#f2b8b5]', label: 'Expired' },
  MANUAL_REVIEW: { bg: 'bg-[#e8f0fe]', text: 'text-[#3e608b]', border: 'border-[#afc7f3]', label: 'Manual Review' },
  UNAVAILABLE: { bg: 'bg-[#eceef1]', text: 'text-[#44474e]', border: 'border-[#c4c6cf]', label: 'RTO Unavailable' },
  LMV: { bg: 'bg-[#f2f4f7]', text: 'text-[#001633]', border: 'border-[#c4c6cf]', label: 'LMV' },
  MGV: { bg: 'bg-[#f2f4f7]', text: 'text-[#001633]', border: 'border-[#c4c6cf]', label: 'MGV' },
  HMV: { bg: 'bg-[#e6eef8]', text: 'text-[#001633]', border: 'border-[#afc7f3]', label: 'HMV' },
  TRANS: { bg: 'bg-[#e6eef8]', text: 'text-[#001633]', border: 'border-[#afc7f3]', label: 'TRANS' },
  TRAILER: { bg: 'bg-[#d5e3ff]/60', text: 'text-[#001633]', border: 'border-[#afc7f3]', label: 'TRAILER' },
  NOT_LINKED: { bg: 'bg-[#eceef1]', text: 'text-[#44474e]', border: 'border-[#c4c6cf]', label: 'Not Linked' },
  PENDING_VALIDATION: { bg: 'bg-[#fff3e6]', text: 'text-[#b55f06]', border: 'border-[#ffb77d]', label: 'Pending Validation' },
  VALIDATED: { bg: 'bg-[#e6f4ec]', text: 'text-[#218653]', border: 'border-[#a7dec0]', label: 'Validated' },
  INVALID: { bg: 'bg-[#ffdad6]', text: 'text-[#ba1a1a]', border: 'border-[#f2b8b5]', label: 'Invalid Format' },
};

function pickIcon(status: string) {
  switch (status) {
    case 'DELIVERED':
    case 'APPROVED':
    case 'ACCEPTED':
    case 'VERIFIED':
    case 'VALIDATED':
    case 'RELEASE':
    case 'RESOLVED':
    case 'MATCHED':
      return <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'DISPUTED':
    case 'REJECTED':
    case 'RERUB_REQUESTED':
    case 'REFUND':
    case 'EXPIRED':
    case 'MISMATCH':
    case 'INVALID':
      return <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'NEGOTIATING':
    case 'PENDING':
    case 'PENDING_VALIDATION':
    case 'EXPIRING':
    case 'UNDER_REVIEW':
    case 'NAME_MISMATCH':
    case 'CONSENT_REQUIRED':
      return <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'IN_TRANSIT':
      return <Navigation className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'BOOKED':
    case 'LMV':
    case 'MGV':
    case 'HMV':
    case 'TRANS':
    case 'TRAILER':
      return <Truck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'DEPOSIT':
      return <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'OPEN':
      return <FileCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'IN_REVIEW':
    case 'MANUAL_REVIEW':
      return <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    default:
      return <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
}

export function StatusBadge({ status, labelOverride }: { status: Variant | string; labelOverride?: string }) {
  const { t } = useI18n();
  const cfg = STYLES[status] ?? {
    bg: 'bg-[#eceef1]',
    text: 'text-[#44474e]',
    border: 'border-[#c4c6cf]',
    label: status.replace(/_/g, ' '),
  };
  const translatedLabel = labelOverride || t(`status.${status}`, cfg.label);

  return (
    <span
      className={`print-badge inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-bold tracking-[0.06em] uppercase border whitespace-nowrap shrink-0 ${cfg.bg} ${cfg.text} ${cfg.border}`}
    >
      {pickIcon(status)}
      <span>{translatedLabel}</span>
    </span>
  );
}

export function VerifiedStamp({ label = 'Vahan & Chassis Verified' }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#218653] whitespace-nowrap">
      <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

