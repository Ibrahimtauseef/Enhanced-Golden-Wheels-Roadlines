# Golden Wheels Roadlines: DESIGN.md

A design system and page-by-page brief for generating the complete web application in Stitch.

---

## 1. Brand and overview

**Product:** Golden Wheels Roadlines is a trusted freight marketplace for India. Factories (consignors) post loads, verified transporters bid, payment is held in escrow, and trips are tracked live to delivery.

**Personality:** Trustworthy, precise, industrial, calm. It should feel like a financial-grade logistics control room, not a playful consumer app. Dense but readable. Data first, decoration last.

**Users and roles:**
- **Consignor (factory):** posts loads, negotiates, pays advance, tracks trips.
- **Transporter:** browses live loads, bids, manages fleet and documents, delivers.
- **Admin:** verifies KYC and vehicles, resolves disputes, audits escrow.

**Platform:** Responsive web app. Desktop-first (1280px and up) with a fully usable mobile layout (360px and up).

**Language and locale:** English. Currency in Indian Rupees with Indian digit grouping (₹1,24,500). Dates as 14 Oct 2026. Distances in km, weights in MT (metric tonnes).

---

## 2. Color

Light theme. Deep navy primary, slate-blue secondary, amber accent for attention, green for success.

### Core palette
| Role | Token | Hex |
|---|---|---|
| Primary (brand navy) | `primary` | #001633 |
| Primary container | `primary-container` | #102b4e |
| On primary | `on-primary` | #ffffff |
| Primary soft (tints, highlights on dark) | `primary-fixed-dim` | #afc7f3 |
| Primary tint background | `primary-fixed` | #d5e3ff |
| Secondary (links, secondary actions) | `secondary` | #3e608b |
| Secondary container | `secondary-container` | #adceff |
| Accent (attention, pending, deadlines) | `tertiary-on-container` | #da7912 |
| Accent soft | `tertiary-fixed-dim` | #ffb77d |
| Success (verified, paid, delivered) | `success` | #218653 |
| Error (rejected, expired, overdue) | `error` | #ba1a1a |
| Error container | `error-container` | #ffdad6 |

### Surfaces and text
| Role | Hex |
|---|---|
| Page background / surface | #f7f9fc |
| Card (lowest) | #ffffff |
| Surface low | #f2f4f7 |
| Surface container | #eceef1 |
| Surface high | #e6e8eb |
| Divider / outline variant | #c4c6cf |
| Outline | #74777f |
| Primary text | #191c1e |
| Secondary text | #44474e |

### Usage rules
- Page background is #f7f9fc; content sits on white cards with a thin #e0e3e6 border.
- Primary buttons and the top navigation use #001633. Large hero and summary panels may use #102b4e.
- Amber (#da7912) is only for things needing attention: expiring permits, pending actions, countdowns. Never for decoration.
- Green (#218653) is only for confirmed positive states. Red (#ba1a1a) is only for failures and blocking problems.
- Status is never shown by color alone. Always pair color with an icon and a text label.
- Maintain WCAG AA contrast (4.5:1 for body text).

---

## 3. Typography

**Font:** Inter for everything (weights 400, 500, 600, 700, 800). Numbers use tabular figures.

| Style | Size / line height | Weight | Letter spacing | Use |
|---|---|---|---|---|
| Display large | 40 / 48 | 800 | -0.03em | Hero headline, landing |
| Display large (mobile) | 30 / 38 | 800 | -0.02em | Hero on mobile |
| Headline large | 32 / 40 | 700 | -0.02em | Page titles |
| Headline large (mobile) | 24 / 32 | 700 | -0.01em | Page titles on mobile |
| Headline medium | 24 / 32 | 700 | -0.01em | Section titles |
| Headline small | 20 / 28 | 600 | -0.01em | Card titles |
| Title medium | 16 / 24 | 600 | 0 | List item titles |
| Body large | 16 / 24 | 400 | 0 | Main text |
| Body medium | 14 / 20 | 400 | 0 | Default UI text, tables |
| Body small | 12 / 16 | 400 | 0.01em | Captions, helper text |
| Label caps | 11 / 14 | 700 | 0.08em | UPPERCASE field labels, table headers, status chips |
| Label numeric | 15 / 20 | 600 | -0.01em | Prices, weights, counters |

**Icons:** Material Symbols Outlined, 20px in UI, 24px in navigation, weight 400.

---

## 4. Layout, spacing and shape

- **Grid:** 12 columns on desktop, 4 on mobile. Max content width 1280px.
- **Spacing scale:** 4px (xs), 8px (sm), 16px (md), 24px (lg, gutters), 40px (xl), page margin 32px desktop and 16px mobile.
- **Gutters:** 24px desktop, 12px mobile.
- **Corner radius:** 4px default (inputs, chips), 8px cards, 12px large panels and modals, fully round for avatars and pills.
- **Elevation:** Mostly flat. Cards use a 1px border (#e0e3e6) and at most a very soft shadow (0 1px 2px rgba(0,22,51,0.06)). Modals and dropdowns use a stronger shadow (0 12px 32px rgba(0,22,51,0.16)) with a dim backdrop.
- **Density:** Tables use 44px row height on desktop, 56px on mobile. Touch targets are at least 44px.

---

## 5. Components

### Navigation
- **Top bar:** navy (#001633), white text, logo left, role-aware links center, notifications bell and avatar right. Sticky.
- **Side navigation (admin and dashboards):** 240px, white, active item has a #d5e3ff background and navy text with a left navy bar.
- **Mobile:** top bar with a menu button, plus a bottom tab bar (4 to 5 items) for transporter and consignor.

### Buttons
- **Primary:** navy fill, white text, 8px radius, 44px height.
- **Secondary:** white fill, navy 1px border, navy text.
- **Tertiary:** text only in #3e608b.
- **Destructive:** #ba1a1a fill, white text.
- **Success action** (Approve, Release): #218653 fill, white text.
- Disabled uses #e0e3e6 fill and #74777f text. Loading state shows a spinner and keeps width.

### Form fields
- Label in Label caps above the field. 44px height, 1px #c4c6cf border, 4px radius, focus ring 2px #3e608b.
- Helper text in Body small. Error text in red with an icon below the field.
- Specialized inputs: rupee amount field (with ₹ prefix), weight in MT, city autocomplete, date-time picker, file upload with progress.

### Status chips
Pill shape, Label caps text, icon plus label. Examples: OPEN (blue), NEGOTIATING (amber), BOOKED (navy), IN TRANSIT (secondary blue), DELIVERED (green), DISPUTED (red), PENDING (amber), VERIFIED (green), REJECTED (red), EXPIRING (amber).

### Cards
- **Load card:** route (Origin → Destination with distance), material, weight, vehicle type, loading date, budget in ₹, bid count, primary action (Bid / View).
- **Stat card:** Label caps title, large Label numeric value, trend arrow and delta.
- **Vehicle card:** registration number, category, capacity, KYC status chip, permit expiry with amber warning.
- **Bid row:** transporter name and rating, amount, note, timestamp, Accept / Counter / Reject actions.

### Data table
Sticky header in Label caps on #f2f4f7, sortable columns, row hover #f7f9fc, checkbox column for bulk actions, pagination and a bulk action bar that appears when rows are selected.

### Stepper
Horizontal numbered steps with the current step in navy, done steps green with a check, upcoming steps grey.

### Timeline (trip milestones)
Vertical line with dots: Loaded, In transit, Crossed state border, Reached destination, Delivered. Done dots green, current dot navy with a pulse, upcoming grey. Each shows timestamp and location.

### Modals and drawers
Centered modal (max 560px) on desktop, bottom sheet on mobile. Always has a clear title, a close button, and the primary action on the right.

### Feedback
Toasts top-right (success, error, info), inline banners for page-level warnings, skeleton loaders for lists, and friendly empty states with an icon, one sentence, and a primary action.

### Escrow summary panel
Shows Agreed amount, Advance 15%, Balance 85%, a lock icon, and the status (Awaiting payment, Held in escrow, Released). A clear note that funds are held until delivery is confirmed.

---

## 6. Pages to generate

Generate these pages in order. Reuse the same navigation, components and tokens on every page. Where a page has multiple states, create the default state and include the other states as variants.

### A. Public

**A1. Landing and quick search (`/`)**
- Hero: headline "Move freight with confidence", short subtext, and a quick search card: Origin city, Destination city, Material, Weight (MT), button "Get market rate".
- Result area: indicative rate range per MT and per trip, shown as a clean card with a small trend chart.
- Sections: How it works (3 steps), Why Golden Wheels (verified fleets, escrow protection, live tracking), live stats strip, footer.
- CTAs: "Post a load" and "Join as transporter".

**A2. Login and OTP (`/login`)**
- Phone number field with +91 prefix, "Send OTP", then a 6-box OTP entry with resend timer, then role selection for first-time users (Consignor or Transporter).

### B. Consignor (factory)

**B1. Dashboard (`/consignor/dashboard`)**
- Stat cards: Active loads, Bids waiting, Trips in transit, Escrow held.
- Table of my loads with status chips and bid counts.
- Right column: Needs attention list (bids to review, advance due).

**B2. Post a load, 3 steps (`/consignor/post-load`)**
- Step 1 Route and schedule: origin and destination (city, address), loading date and time.
- Step 2 Cargo and vehicle: material, HSN code, weight, vehicle type, special handling notes.
- Step 3 Budget and review: budget in ₹, summary of everything, Publish button and Save draft.
- Persistent summary panel on the right showing what has been entered.

**B3. Load bids (`/consignor/loads/[id]`)**
- Load summary header, list of bids with Accept / Counter / Reject, bid history, sort by price or rating.

**B4. Negotiation centre (`/loads/[id]/negotiate`)**
- Chat-like thread of offers and counteroffers with amounts, timestamps and who proposed.
- Fixed panel showing current offer, budget, market rate, and buttons Accept, Counter (with amount field), Reject.
- Live indicator showing the other party is online.

**B5. Locked quote and escrow checkout (`/bookings/[id]/checkout`)**
- Locked quote card with agreed price, assigned vehicle and driver, route.
- Escrow summary panel (15% advance now, 85% on delivery).
- Payment method selector (UPI, card, net banking), Pay ₹ amount button, security assurance text, and cancellation terms.
- Success state with a confirmation and next steps.

**B6. Live trip tracking (`/trips/[id]`)**
- Large map with route, moving truck marker and ETA.
- Side panel: vehicle and driver, milestone timeline, documents (e-way bill, POD when available), Raise a dispute button.

**B7. Raise dispute (modal)**
- Reason dropdown, description, photo attachments, submit. Confirmation explains that release of balance payment is paused.

### C. Transporter

**C1. Live load board (`/transporter/loads`)**
- Left filter panel (origin, destination, weight range, vehicle type), main grid or list of load cards, sort (Newest, Highest price, Closest), live "new load" indicator.
- Bid modal: amount, note, shows budget and market rate for reference.

**C2. Operations dashboard (`/transporter/dashboard`)**
- Stat cards: Active trips, Open bids, Fleet available, Payouts pending.
- Tabs: My bids, Active trips, Completed.
- Fleet availability list.

**C3. Dispatch and sync (`/transporter/dispatch`)**
- Assign vehicle and driver to a booked load, with a checklist: documents valid, permit valid, driver details, start trip button disabled until advance is paid.

**C4. Fleet (`/transporter/vehicles`)**
- Vehicle cards or table with KYC and permit chips, Add vehicle button.

**C5. Vehicle detail and document verification (`/transporter/vehicles/[id]`)**
- Document checklist (RC, permit, insurance, PUC, driver licence) with upload, status and rejection reasons.
- Chassis pencil-rub verification step with photo upload and states: Pending, Verified, Re-rub requested (with admin note).
- Permit renewal card with expiry countdown in amber when under 30 days.

**C6. Deliver and upload POD (modal or page)**
- Upload proof of delivery photo or document, enter receiver name, confirm delivery.

### D. Admin

**D1. Command and governance desk (`/admin`)**
- Stat cards: KYC queue, Disputes open, Escrow held, Fleet approved today.
- Activity feed and quick links.

**D2. KYC and vehicle verification hub (`/admin/kyc`)**
- Queue table with filters (Pending, In review), side-by-side document viewer with Approve and Reject (reason required).
- Variants: active queue, vehicle compliance adjudication (entity name mismatch resolution), permit adjudication (approve with 30-day extension), permit renewal audit.

**D3. Vehicle audit (`/admin/vehicles/[id]`)**
- Chassis pencil-rub review with large image, Verified and Request re-rub actions.
- Variants: verified, re-rub requested.

**D4. Bulk fleet approval (`/admin/fleet`)**
- Table with checkboxes, "Approve selected" bar, confirmation modal summarizing vehicles being approved, Vahan check status per row.
- Variants: matrix updated, modal open, "41 of 42 approved", "42 of 42 approved, batch finalized".

**D5. Dispute resolution desk (`/admin/disputes`)**
- Dispute list, detail view with both parties' claims, evidence, trip data, escrow status, decision buttons: Release to transporter, Refund to consignor, Split (amount fields), plus a mandatory resolution note.

**D6. Escrow ledger and bid audit (`/admin/escrow`)**
- Ledger table (Deposit, Release, Refund, Fee) with booking reference, amounts, timestamps; bid audit tab showing the bid history of each load; export CSV.

**D7. Convoy archive export (`/admin/archive`)**
- Batch selector, summary of documents included, "Export ZIP" with progress, completed state showing file size and download button.

**D8. Fleet clearance certificate (`/admin/certificates/[batch]`)**
- Print-ready certificate view with batch ID, vehicle list, approval date, authorized signature area, QR code, and a Download PDF button.

---

## 7. Key flows to connect

1. **Post to pay:** B2 Post a load → C1 Load board → C1 Bid → B3/B4 Negotiate → B5 Checkout.
2. **Delivery:** C3 Dispatch → B6 Tracking → C6 Deliver and POD → Admin release.
3. **Onboarding:** A2 Login → C4 Add vehicle → C5 Documents → D2 Admin approves → vehicle usable.
4. **Dispute:** B7 Raise dispute → D5 Resolve → D6 Ledger updated.

Show clear back links, breadcrumbs, and a persistent role-aware navigation across pages.

---

## 8. Responsive behavior

- **Desktop (1280px+):** side navigation for admin, multi-column dashboards, tables with all columns.
- **Tablet (768px to 1279px):** side navigation collapses to icons, two-column grids.
- **Mobile (below 768px):** single column, bottom tab bar, tables become stacked cards, filters in a bottom sheet, sticky primary action bar on checkout, bid and dispatch screens.

---

## 9. Accessibility

- WCAG AA contrast, visible focus rings (2px #3e608b), all icons paired with text or aria labels.
- Never rely on color alone for status.
- Forms have visible labels, inline errors, and keyboard-friendly order.
- Minimum touch target 44px.
- Respect reduced motion; animations limited to 150 to 250ms transitions and the live-tracking pulse.

---

## 10. Do and don't

**Do**
- Keep screens clean, data-dense and consistent across roles.
- Show money, weight and distance with clear units and Indian number formatting.
- Make the escrow protection visible wherever payment is discussed.
- Show real-looking Indian sample data: cities (Mumbai, Pune, Delhi, Chennai, Ahmedabad), vehicle numbers like MH 12 PQ 2101, materials like steel coils and cement.

**Don't**
- Don't use bright gradients, heavy shadows, or decorative illustrations in data screens.
- Don't use amber or red for anything other than warnings and errors.
- Don't hide key actions behind icons without labels.
- Don't mix fonts or invent new colors outside this palette.
