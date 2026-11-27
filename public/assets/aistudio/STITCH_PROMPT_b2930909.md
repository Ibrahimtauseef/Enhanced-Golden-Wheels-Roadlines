# MASTER PROMPT FOR GOOGLE STITCH — GOLDEN WHEELS ROADLINES

Design a complete, polished, production-minded multi-role freight and truck-booking marketplace called **Golden Wheels Roadlines**. This is a pan-India platform with desktop web, Android and iOS experiences. Individual customer goods transport is an optional additional service; the primary business is B2B freight connecting factories/load providers, transporters, truck owners and drivers.

## Brand
Use the exact name “Golden Wheels Roadlines”. Tagline: “Book • Transport • Deliver”. Brand statement: “Smarter Logistics. Stronger Connections.” Visual identity: premium navy `#102C50`, golden orange `#F7931E`, cream `#FFF8ED`, white `#FFFFFF`. Use Inter or Manrope. Create a clean, memorable vector-style GWR mark combining a road/highway curve and a goods truck. The logo must work in full lockup, compact icon, monochrome and transparent-background versions. Do not invent another brand name or change the palette.

## Product roles
1. Factory / Load Provider: posts freight loads, finds trucks, receives bids, negotiates, books, pays advance and tracks shipments.
2. Transporter: manages loads and transport operations; may also own trucks. One account may hold multiple authorised roles.
3. Truck Owner: registers one or multiple vehicles, verifies RC, posts availability, searches loads, bids, assigns drivers and manages bookings.
4. Driver: completes onboarding, verifies driving licence, sees assigned trips, updates trip milestones, shares location during active trips and submits proof of delivery.
5. Individual Customer: optional separate “Personal & Business Goods Transport” journey for household and small-business goods.
6. Admin/Operations: manages users, organisations, vehicles, drivers, verifications, loads, bids, bookings, payments, disputes, support and reports. Show separate permission levels for Super Admin, Verification Officer, Finance Officer and Support.

## Required design principles
- Design real workflows, not just attractive isolated dashboard mockups.
- Make desktop dashboards information-rich but calm and readable.
- Make mobile screens thumb-friendly with clear bottom navigation.
- Use reusable components, auto layout, variants and consistent spacing.
- Include loading, empty, error, offline, pending, success and rejected states.
- Use realistic but explicitly illustrative Indian names, routes and INR amounts. Do not present sample metrics as live operational data.
- Use Indian city/state fields, Indian phone formatting, INR currency and date formats.
- Avoid overcrowding and decorative gradients. Use navy for structure, orange for primary calls to action, cream for subtle warmth.
- Show accessible contrast, visible labels, clear validation and helpful error messages.
- Do not imply that government verification is live unless a real authorised integration exists.

## Public website pages
Create:
- Home landing page with hero, route search, “Find Loads” and “Find Trucks” tabs, role-based value propositions, how-it-works, safety/verification, features, FAQs and footer.
- About, Services, How It Works, Safety & Verification, Contact, Login and Registration.
- The homepage must explain the marketplace without confusing truck owners with load providers.
- Add an optional customer booking entry point, visually secondary to the core freight marketplace.

## Authentication and onboarding
Create phone/OTP sign-in, optional email, role selection, business/personal profile, organisation details, profile completion, terms/privacy consent and account status. Allow one account to have multiple approved roles. Do not ask for unnecessary sensitive information at the first step.

## Load provider / transporter screens
Create:
- Role dashboard with loads posted, bids received, active bookings, trucks found, pending payments and recent shipments.
- Four-step Post Load wizard: route and stops; goods/material and weight; truck/body/capacity requirements; freight, pickup date, loading/unloading and commercial terms.
- My Loads list, load detail, edit/cancel states and publish confirmation.
- Find Trucks with list/map toggle and filters for route, nearby radius, date, capacity, truck type, body type and availability.
- Truck detail, owner profile trust summary and document verification summary without exposing private documents.
- Bid inbox, compare bids, negotiation room with offer/counteroffer/accept/reject and immutable history.
- Booking summary, advance payment checkout, payment result, booking confirmation, invoice/receipt and tracking.

## Truck owner screens
Create:
- Dashboard with registered vehicles, available trucks, matching loads, active bids, bookings, driver assignments and earnings.
- Add Vehicle wizard: registration number, vehicle specifications, payload, body type, dimensions, owner/authorised operator details, document upload and verification consent.
- Vehicle RC verification progress and result. Show source, checked time and only permitted returned data.
- Vehicle document validity page for RC, fitness, insurance, permit and PUC.
- Post Available Truck wizard with current city, preferred route/destination, available date, payload, type and expected freight.
- Find Loads, load details, submit bid, counteroffer, negotiation, booking and trip history.
- Driver management, licence verification summary and vehicle-driver assignment eligibility.

## Driver mobile experience
Create:
- Driver onboarding and profile.
- Driving licence details entry and explicit consent.
- Licence verification result with class-of-vehicle labels exactly as returned by the authorised source, transport validity and endorsements when available.
- Assigned trips, trip detail, pickup checklist, navigation handoff, arrival at pickup, loading complete, start trip, in-transit updates, destination arrival, unloading and proof-of-delivery upload.
- Location-sharing indicator and stop-sharing state. Location is only shared during an authorised active trip.
- Never imply a driver is eligible merely because a licence document was uploaded.

## Customer journey
Create an optional customer transport journey: pickup/destination, goods description, dimensions/weight, vehicle category, date/time, quotation/offer, booking, payment, tracking, booking history and support. Label it “Personal & Business Goods Transport”.

## Admin dashboard
Create a desktop admin shell with:
- Overview KPIs using illustrative data labels.
- User and organisation review.
- Vehicle verification queue.
- Driver licence verification queue.
- Verification detail with submitted data, permitted provider response, match indicators, consent record, timestamps and manual review action.
- Load, truck, bid, booking, payment, refund, dispute and support management.
- Reports, configuration, role permissions and audit logs.
- Admin must not be able to alter a government response; manual decisions must be recorded separately with reviewer and reason.

## Government verification UX
Design separate VAHAN/authorised vehicle RC and SARATHI/authorised driving licence flows.
Vehicle: enter vehicle registration number → consent → server-side verification pending → compare submitted vehicle data with permitted official response → verified/mismatch/expired/manual review/unavailable.
Driver: enter DL number and only the additional attributes required by the authorised service → consent → server-side verification → show licence status and returned class-of-vehicle categories → evaluate eligibility for selected vehicle using approved rules.
Use these states: Not Started, Consent Required, Pending, Verified, Mismatch, Expired, Manual Review, Unavailable, Rejected.
A timeout is Unavailable/Pending, never Verified or Mismatch. Show masked identifiers. Include a clear disclaimer: actual live government verification is activated only after official authorisation and credentials; prototype data is illustrative.
Never draw a fake “government verified” badge on a sample record without an “Illustrative prototype” label.

## Design system and components
Create a design-system page containing:
- Colour tokens, typography, spacing, radii, shadows and icon rules.
- Buttons, text fields, phone/OTP, date picker, location autocomplete, selects, upload controls, tables, cards, tabs, badges, alerts, modals, drawers, pagination, empty states, skeletons, toasts, map pins, timeline, payment summary and chat/offer cards.
- Variants for hover, focus, active, selected, disabled, loading, error, pending, verified, expired and rejected.
- Responsive rules for desktop 1440/1280, tablet and mobile 390/360.

## Prototype flows
Create clickable end-to-end prototypes:
1. Factory posts load → finds truck → negotiates → pays advance → booking confirmed → tracks delivery.
2. Truck owner registers vehicle → RC verification → posts availability → finds load → bids → accepts booking.
3. Owner assigns driver → driver licence verification → compatibility check → trip → POD.
4. Customer requests goods transport → receives option → books → pays → tracks.
5. Admin reviews vehicle and driver verification cases → approves/rejects/manual review with audit reason.

## Output requirements
Organise the Stitch project into clearly named sections/pages:
00 Cover & Brand
01 Design System
02 Public Website
03 Authentication & Onboarding
04 Load Provider
05 Transporter
06 Truck Owner
07 Driver Mobile
08 Customer Booking
09 Admin & Operations
10 Government Verification
11 Booking & Payments
12 Shipment Tracking
13 Mobile App
14 Prototype Flows
15 Developer Handoff

Use consistent frame naming such as `WEB-001 Home`, `MOB-020 Shipment Tracking`, `ADM-004 Vehicle Review`. Make every screen editable. Do not flatten the UI into a single image. Provide desktop and mobile variants and link the prototype flows.
