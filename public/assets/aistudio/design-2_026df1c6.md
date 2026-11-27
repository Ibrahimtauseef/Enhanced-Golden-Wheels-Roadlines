# Golden Wheels Roadlines — Design System and Product UI Specification

> This file is the design source of truth for Stitch, Figma, Antigravity and developers. Keep it aligned with the actual approved Figma components.

## 1. Product
Golden Wheels Roadlines is a pan-India freight and truck-booking marketplace for desktop web, Android and iOS. It connects factories/load providers, transporters, truck owners, drivers and optional individual customers.

Primary promise: **Book • Transport • Deliver**  
Brand statement: **Smarter Logistics. Stronger Connections.**

## 2. Brand identity
- Primary navy: `#102C50`
- Golden orange: `#F7931E`
- Cream background: `#FFF8ED`
- White: `#FFFFFF`
- Primary text: `#172B45`
- Secondary text: `#64748B`
- Border: `#E5E7EB`
- Success: `#16834A`
- Warning: `#B7791F`
- Danger: `#C0392B`
- Info: `#2563EB`

Use navy for navigation, trust and structural elements; orange for primary actions and highlights; cream sparingly for warm surfaces. Do not use orange for long body text. Ensure accessible contrast.

## 3. Typography
- Preferred family: Inter; Manrope may be used for prominent headings if consistently applied.
- Desktop body: 14–16 px.
- Mobile body: 14–16 sp.
- Page headings: 28–36 px desktop; 24–30 sp mobile.
- Section headings: 18–24 px.
- Use tabular numerals for freight, weights, IDs and financial amounts.
- Use Indian currency formatting: ₹1,25,000.

## 4. Layout and responsive behaviour
- 8-point spacing system.
- Desktop content max width around 1440 px; dashboard sidebar 240–264 px.
- Desktop grids: 12 columns; tablet: 8; mobile: 4.
- Mobile touch targets at least 44 × 44 px.
- Desktop dashboards use left sidebar + top utility bar + content canvas.
- Mobile uses compact top bar and role-aware bottom navigation.
- Forms should be step-based for long workflows, with save-draft support.
- Never make critical status information colour-only; pair colour with text and icon.

## 5. Navigation
### Public website
Home, How It Works, For Load Providers, For Truck Owners, Customer Transport, Safety & Verification, About, Contact, Login, Register.

### Load provider / transporter
Overview, Post Load, My Loads, Find Trucks, Bids & Negotiations, Bookings, Shipments, Payments, Documents, Messages, Notifications, Profile, Support.

### Truck owner
Overview, My Vehicles, Add Vehicle, Find Loads, Available Trucks, Bids, Bookings, Drivers, Earnings/Payments, Documents, Messages, Notifications, Profile, Support.

### Driver mobile
Today’s Trip, Assigned Trips, Navigation, Pickup Checklist, Shipment Status, POD Upload, Trip History, Profile, Help.

### Customer
Book a Vehicle, My Bookings, Track Shipment, Payments, Support, Profile.

### Admin
Overview, Users, Organisations, Vehicles, Driver Licences, Verification Queue, Loads, Trucks, Bids, Bookings, Payments, Refunds, Disputes, Support, Reports, Audit Logs, Configuration.

## 6. Core reusable components
- Brand logo lockup and compact app icon.
- Desktop header, dashboard sidebar, mobile bottom navigation.
- Buttons: primary, secondary, tertiary, destructive, loading, disabled.
- Inputs: text, phone, OTP, number, date, time, currency, location autocomplete, select, multi-select, upload.
- Search/filter bar with saved filters.
- Load card, truck card, driver card, booking card, shipment timeline.
- Status badge with text + icon.
- Document row with uploaded/verified/expired/rejected states.
- Bid/offer panel and negotiation history.
- Payment summary and receipt.
- Map panel and route summary.
- Empty, loading, error, offline, permission-denied and success states.
- Confirmation modal and destructive-action confirmation.
- Toasts and notification centre.

## 7. Required design screens
### Public and authentication
1. Splash / brand introduction.
2. Public landing page.
3. How it works.
4. Services by role.
5. Safety and verification explanation.
6. Contact and support.
7. Login / OTP / password fallback as configured.
8. Role and organisation onboarding.
9. Profile completion and consent.

### Load provider / transporter
10. Dashboard.
11. Post load wizard.
12. Load preview and publish confirmation.
13. My loads list and detail.
14. Find trucks list/map.
15. Truck detail and documents summary.
16. Bid inbox.
17. Negotiation room.
18. Booking summary.
19. Advance payment checkout.
20. Booking confirmation.
21. Shipment tracking.
22. Payment history and invoices.

### Truck owner
23. Dashboard.
24. Add vehicle wizard.
25. RC verification result.
26. Vehicle documents and validity.
27. Vehicle availability calendar.
28. Find loads list/map.
29. Load details.
30. Submit bid and counteroffer.
31. Booking management.
32. Driver management and assignment.
33. Earnings and settlement history.

### Driver
34. Driver onboarding.
35. Driving licence details and consent.
36. Licence verification result with returned class-of-vehicle records.
37. Assigned trip.
38. Pickup checklist.
39. Trip tracking / status updates.
40. Delivery proof capture and submission.

### Customer
41. Customer home.
42. Goods transport request wizard.
43. Vehicle/quote selection.
44. Booking/payment.
45. Tracking and history.

### Admin and operations
46. Admin overview.
47. User and organisation review.
48. Vehicle verification queue.
49. Driver licence verification queue.
50. Verification detail / manual review.
51. Loads, trucks and bookings management.
52. Payment, refund and dispute management.
53. Reports and audit logs.

## 8. Verification UX rules
- Separate vehicle RC verification (VAHAN/authorised source) from driver DL verification (SARATHI/authorised source).
- Collect explicit, purpose-specific consent before each verification request.
- Vehicle number is entered and normalised before the server-side request.
- Driver DL number and any additional identity attributes must be collected only when required by the authorised provider and legal basis.
- Show source, checked-at time, fields actually returned, and a plain-language outcome.
- Statuses: Not started, Consent required, Pending, Verified, Mismatch, Expired, Manual review, Unavailable, Rejected.
- Never display mock/sample data as a live government result.
- An API timeout or provider outage is `Unavailable` or `Pending`, never `Verified` or `Mismatch`.
- Do not display full sensitive identifiers in list views; mask them.
- A verified record does not by itself prove ownership/authority to operate a vehicle.
- Driver-to-vehicle eligibility must evaluate returned class-of-vehicle, vehicle category/weight, validity and current legal rules. Do not hard-code a simplistic “commercial licence” label.
- Admin manual review must record reviewer, reason, timestamp and decision.

## 9. Marketplace and booking UX rules
- Search by pickup, destination, nearby radius, pickup date, truck type, payload, body type and material compatibility.
- Matching must explain why a load/truck is recommended.
- Bids have status, amount, currency, expiry, sender, receiver and immutable negotiation history.
- Accepted freight and commercial terms are snapshotted into the booking.
- Booking state transitions are server-controlled, not client-controlled.
- Payment UI must clearly show agreed freight, fees, taxes if applicable, advance, balance and cancellation/refund terms.
- Do not call a payment “escrow” unless the legal/payment-provider arrangement genuinely supports it.
- Shipment statuses: booking confirmed, driver assigned, at pickup, loading, in transit, at destination, unloading, POD submitted, completed, exception/delayed/cancelled.
- GPS sharing only during an authorised active trip, with consent and role-scoped access.

## 10. Accessibility and quality
- Keyboard-accessible desktop controls.
- Labels and helper text for every input.
- Inline validation and clear error recovery.
- Avoid dense data tables on mobile; use cards.
- Localise dates, times, distances and INR.
- Support English first; architect for Hindi, Bengali and additional Indian languages.
- Provide loading, empty, offline and retry states for all network-dependent features.

## 11. Design deliverables
- Desktop frames at 1440 px and 1280 px.
- Mobile frames at 390 px and 360 px.
- Tablet adaptations for key dashboards.
- Component library with variants and auto layout.
- Clickable prototypes for: provider booking a truck, truck owner bidding on a load, driver completing a trip, customer booking, admin verification.
- Exportable SVG logo, app icon, illustrations and design tokens.
- Developer handoff with responsive behaviour, validation, status definitions and interaction notes.
