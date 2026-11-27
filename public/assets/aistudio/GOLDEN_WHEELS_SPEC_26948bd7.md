# Golden Wheels Roadlines: Build Spec for AI Coding Agent

> Give this file to the coding agent (Antigravity, Claude Code, Codex, etc.) as the single source of truth.
> Place the Stitch export in `/design` inside the repo so the agent can read each screen's `code.html` and `screen.png`.

---

## 0. Instructions for the agent (read first)

1. Work **one phase at a time** (Section 9). Do not start a phase until the previous one runs and its tests pass.
2. After each phase: run the app, run tests, summarize what changed, then stop and wait for approval.
3. Money is always an **integer in paise**. Never use floats or decimals for money.
4. Never trust the browser for payment status. Only a **verified Razorpay webhook** may mark money as received.
5. Every API route needs authentication and a role check. Hiding a button in the UI is not security.
6. Validate all input with DTOs (`class-validator`) on the server and Zod on the client.
7. Never commit secrets. Read them from `.env`. Provide a `.env.example`.
8. Reuse components. The 29 Stitch screens collapse into about 15 real pages because many are states of the same page.
9. Use TypeScript strict mode everywhere. No `any` unless justified in a comment.
10. Ask before adding any dependency not listed here.

---

## 1. Product overview

Golden Wheels Roadlines is a two-sided **freight marketplace for India**.

| Role | Can do |
|---|---|
| CONSIGNOR (factory) | Post loads, receive bids, negotiate, pay 15% advance into escrow, track trips, raise disputes |
| TRANSPORTER | Browse live load board, bid and counter, manage vehicles and documents, deliver and upload proof of delivery (POD) |
| ADMIN | Review KYC and vehicle documents, bulk-approve fleets, resolve disputes, audit escrow ledger |

**Core loop (build this first):**
Post load → Bids → Negotiate → Accept → Pay 15% advance → Trip → Delivery + POD → Release remaining 85%.

---

## 2. Tech stack (fixed)

| Layer | Choice |
|---|---|
| Monorepo | npm workspaces or Turborepo: `web`, `api`, `packages/types` |
| Front-end | Next.js 14 (App Router), TypeScript, Tailwind CSS, TanStack Query, React Hook Form, Zod, socket.io-client |
| Back-end | NestJS, TypeScript, Socket.IO gateway, BullMQ |
| Database | PostgreSQL 16, Prisma ORM |
| Cache and queues | Redis 7 |
| Auth | Phone OTP, JWT, role guards |
| Payments | Razorpay (test mode only until told otherwise) |
| File storage | S3-compatible (Cloudflare R2 or AWS S3), pre-signed uploads |
| Maps | Mapbox GL JS |
| PDF / ZIP | Puppeteer, archiver |

---

## 3. Repository layout

```
golden-wheels/
├── design/                  # Stitch export (read-only reference)
├── web/                     # Next.js app
│   ├── app/
│   │   ├── (public)/        # landing, login
│   │   ├── consignor/
│   │   ├── transporter/
│   │   ├── admin/
│   │   └── layout.tsx
│   ├── components/          # Navbar, LoadCard, BidModal, StatusBadge, StatCard, Stepper, DataTable
│   └── lib/                 # api.ts, socket.ts, auth.ts
├── api/                     # NestJS app
│   ├── prisma/schema.prisma
│   └── src/
│       ├── auth/ loads/ bids/ bookings/ escrow/
│       ├── vehicles/ documents/ tracking/ disputes/ admin/
│       ├── common/          # guards, decorators, prisma.service.ts
│       └── main.ts
├── packages/types/          # shared TypeScript types
├── docker-compose.yml
└── GOLDEN_WHEELS_SPEC.md
```

---

## 4. Local environment

`docker-compose.yml`:

```yaml
services:
  db:
    image: postgres:16
    environment:
      POSTGRES_USER: gw
      POSTGRES_PASSWORD: gw
      POSTGRES_DB: goldenwheels
    ports: ['5432:5432']
  redis:
    image: redis:7
    ports: ['6379:6379']
```

`api/.env.example`:

```
DATABASE_URL=postgresql://gw:gw@localhost:5432/goldenwheels
REDIS_URL=redis://localhost:6379
JWT_SECRET=change-me
WEB_URL=http://localhost:3000
RAZORPAY_KEY_ID=rzp_test_xxx
RAZORPAY_KEY_SECRET=xxx
RAZORPAY_WEBHOOK_SECRET=xxx
S3_BUCKET=
S3_REGION=
S3_ACCESS_KEY=
S3_SECRET_KEY=
```

`web/.env.example`:

```
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_MAPBOX_TOKEN=
```

Dependencies for `api`: `@nestjs/config @nestjs/jwt @nestjs/websockets @nestjs/platform-socket.io socket.io prisma @prisma/client razorpay bullmq ioredis class-validator class-transformer archiver puppeteer @aws-sdk/client-s3 @aws-sdk/s3-request-presigner`.

---

## 5. Database schema

Put this in `api/prisma/schema.prisma`, then run `npx prisma migrate dev --name init`.
(Vehicle and driver on `Booking` are optional because the transporter assigns them after the bid is accepted.)

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum Role { CONSIGNOR TRANSPORTER ADMIN }
enum KycStatus { PENDING IN_REVIEW APPROVED REJECTED }
enum LoadStatus { DRAFT OPEN NEGOTIATING BOOKED IN_TRANSIT DELIVERED CANCELLED DISPUTED }
enum BidStatus { PENDING COUNTERED ACCEPTED REJECTED WITHDRAWN }
enum EscrowType { DEPOSIT FEE RELEASE REFUND }
enum DocType { RC PERMIT INSURANCE PUC DL GST PAN POD CHASSIS_RUB }
enum DisputeStatus { OPEN UNDER_REVIEW RESOLVED }

model User {
  id        String   @id @default(uuid())
  phone     String   @unique
  name      String?
  role      Role
  companyId String?
  company   Company? @relation(fields: [companyId], references: [id])
  bids      Bid[]
  createdAt DateTime @default(now())
}

model Company {
  id        String    @id @default(uuid())
  name      String
  gstin     String?   @unique
  pan       String?
  kyc       KycStatus @default(PENDING)
  rating    Float     @default(0)
  users     User[]
  vehicles  Vehicle[]
  loads     Load[]
  createdAt DateTime  @default(now())
}

model Vehicle {
  id          String     @id @default(uuid())
  regNo       String     @unique
  category    String
  capacityMt  Float
  ownerId     String
  owner       Company    @relation(fields: [ownerId], references: [id])
  kyc         KycStatus  @default(PENDING)
  permitUntil DateTime?
  documents   Document[]
  bookings    Booking[]
  trips       Trip[]
}

model Document {
  id         String    @id @default(uuid())
  type       DocType
  fileKey    String
  vehicleId  String?
  vehicle    Vehicle?  @relation(fields: [vehicleId], references: [id])
  tripId     String?
  status     KycStatus @default(PENDING)
  reviewNote String?
  createdAt  DateTime  @default(now())
}

model Load {
  id            String     @id @default(uuid())
  code          String     @unique
  consignorId   String
  consignor     Company    @relation(fields: [consignorId], references: [id])
  originCity    String
  originAddress String
  destCity      String
  destAddress   String
  distanceKm    Int
  material      String
  hsn           String?
  weightMt      Float
  vehicleType   String
  budgetPaise   Int
  loadingAt     DateTime
  status        LoadStatus @default(DRAFT)
  bids          Bid[]
  booking       Booking?
  createdAt     DateTime   @default(now())

  @@index([status, originCity, destCity])
}

model Bid {
  id            String    @id @default(uuid())
  loadId        String
  load          Load      @relation(fields: [loadId], references: [id])
  transporterId String
  transporter   User      @relation(fields: [transporterId], references: [id])
  amountPaise   Int
  status        BidStatus @default(PENDING)
  parentBidId   String?
  note          String?
  createdAt     DateTime  @default(now())
}

model Booking {
  id              String        @id @default(uuid())
  loadId          String        @unique
  load            Load          @relation(fields: [loadId], references: [id])
  vehicleId       String?
  vehicle         Vehicle?      @relation(fields: [vehicleId], references: [id])
  driverName      String?
  agreedPaise     Int
  advancePaise    Int
  balancePaise    Int
  razorpayOrderId String?       @unique
  advancePaid     Boolean       @default(false)
  ledger          EscrowEntry[]
  trip            Trip?
  disputes        Dispute[]
  createdAt       DateTime      @default(now())
}

model EscrowEntry {
  id          String     @id @default(uuid())
  bookingId   String
  booking     Booking    @relation(fields: [bookingId], references: [id])
  type        EscrowType
  amountPaise Int
  paymentRef  String?    @unique
  createdAt   DateTime   @default(now())
}

model Trip {
  id          String    @id @default(uuid())
  bookingId   String    @unique
  booking     Booking   @relation(fields: [bookingId], references: [id])
  vehicleId   String
  vehicle     Vehicle   @relation(fields: [vehicleId], references: [id])
  startedAt   DateTime?
  deliveredAt DateTime?
  pings       GpsPing[]
}

model GpsPing {
  id     BigInt   @id @default(autoincrement())
  tripId String
  trip   Trip     @relation(fields: [tripId], references: [id])
  lat    Float
  lng    Float
  at     DateTime @default(now())

  @@index([tripId, at])
}

model Dispute {
  id         String        @id @default(uuid())
  bookingId  String
  booking    Booking       @relation(fields: [bookingId], references: [id])
  raisedById String
  reason     String
  status     DisputeStatus @default(OPEN)
  resolution String?
  createdAt  DateTime      @default(now())
}

model AuditLog {
  id        String   @id @default(uuid())
  actorId   String
  action    String
  entity    String
  entityId  String
  meta      Json?
  createdAt DateTime @default(now())
}
```

---

## 6. API specification

All routes are JSON. Protected routes need `Authorization: Bearer <jwt>`. JWT payload: `{ sub, role }`.

### Auth
| Method | Route | Role | Notes |
|---|---|---|---|
| POST | `/auth/otp/request` | public | Body `{ phone }`. Store 6-digit code in Redis for 5 min. In dev, log it. Rate-limit per phone. |
| POST | `/auth/otp/verify` | public | Body `{ phone, code, role? }`. Create user if new. Return `{ token, user }`. |

### Loads
| Method | Route | Role | Notes |
|---|---|---|---|
| POST | `/loads` | CONSIGNOR | Creates DRAFT. Generate human-readable `code` like `GW-2026-00042`. |
| POST | `/loads/:id/publish` | CONSIGNOR | DRAFT → OPEN. Owner only. |
| GET | `/loads` | TRANSPORTER | Query: `origin, dest, minWeight, vehicleType, sort=newest\|highest\|closest, page, pageSize`. Only OPEN or NEGOTIATING. |
| GET | `/loads/:id` | any authed | Consignor sees own; transporter sees open loads. |
| GET | `/loads/mine` | CONSIGNOR | Own loads with bid counts. |

### Bids and negotiation
| Method | Route | Role | Notes |
|---|---|---|---|
| POST | `/loads/:id/bids` | TRANSPORTER | Body `{ amountPaise, note? }`. Requires approved company KYC. Emits `bid:new`. |
| POST | `/bids/:id/counter` | CONSIGNOR or TRANSPORTER | Creates new Bid with `parentBidId`; parent status COUNTERED. Emits `bid:new`. |
| POST | `/bids/:id/accept` | CONSIGNOR | **Single DB transaction**: bid ACCEPTED, other bids REJECTED, load BOOKED, create Booking with 15% advance and 85% balance. |
| POST | `/bids/:id/reject` | CONSIGNOR | |
| GET | `/loads/:id/bids` | CONSIGNOR owner | Full thread with history. |

Advance math: `advance = Math.round(agreed * 0.15)`, `balance = agreed - advance`. Add a unit test that they always sum to the total.

### Bookings, payments, escrow
| Method | Route | Role | Notes |
|---|---|---|---|
| PATCH | `/bookings/:id/assign` | TRANSPORTER | Set `vehicleId` (must be KYC approved) and `driverName`. |
| POST | `/bookings/:id/pay` | CONSIGNOR | Create Razorpay order for `advancePaise`, save `razorpayOrderId`, return `{ orderId, amount, key }`. |
| POST | `/webhooks/razorpay` | public (signature) | Verify HMAC SHA256 of the **raw body**. On `payment.captured`: in a transaction insert EscrowEntry DEPOSIT with `paymentRef = payment id` (unique, makes webhook idempotent) and set `advancePaid = true`. |
| POST | `/bookings/:id/release` | ADMIN | Creates RELEASE entry for balance after POD approved. Blocked if an open dispute exists. |
| GET | `/admin/escrow` | ADMIN | Ledger with filters. |

Webhook verification:

```ts
import { createHmac, timingSafeEqual } from 'crypto';

verify(rawBody: Buffer, signature: string) {
  const expected = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
    .update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
```

The app must be created with `rawBody: true` so the webhook controller can access the raw bytes.

### Vehicles, documents, KYC
| Method | Route | Role | Notes |
|---|---|---|---|
| POST | `/vehicles` | TRANSPORTER | |
| GET | `/vehicles` | TRANSPORTER | Own fleet. |
| POST | `/documents/upload-url` | TRANSPORTER | Returns pre-signed PUT URL and `fileKey`. |
| POST | `/documents` | TRANSPORTER | Registers an uploaded file against a vehicle. |
| GET | `/admin/kyc/queue` | ADMIN | Pending and in-review items. |
| POST | `/documents/:id/approve` | ADMIN | Writes AuditLog. |
| POST | `/documents/:id/reject` | ADMIN | Body `{ reason }`. Writes AuditLog. |
| POST | `/admin/vehicles/bulk-approve` | ADMIN | Body `{ vehicleIds: string[] }`. One transaction. |

Daily BullMQ job: flag vehicles with `permitUntil` within 30 days. Put RC verification behind a `VehicleVerifier` interface; start with a manual-review implementation.

### Tracking
| Method | Route | Role | Notes |
|---|---|---|---|
| POST | `/trips/:id/start` | TRANSPORTER | Requires `advancePaid`. Load → IN_TRANSIT. |
| POST | `/trips/:id/ping` | TRANSPORTER | Body `{ lat, lng }`. Save GpsPing, emit `trip:ping` to room `trip:<id>`. |
| POST | `/trips/:id/deliver` | TRANSPORTER | Requires POD document. Load → DELIVERED. |
| GET | `/trips/:id` | owner or ADMIN | Trip with latest pings. |

### Disputes and exports
| Method | Route | Role | Notes |
|---|---|---|---|
| POST | `/bookings/:id/disputes` | CONSIGNOR or TRANSPORTER | Load → DISPUTED. Blocks release. |
| POST | `/disputes/:id/resolve` | ADMIN | Decision `RELEASE`, `REFUND` or `SPLIT`. Creates matching EscrowEntry rows and AuditLog. |
| POST | `/admin/exports/certificate` | ADMIN | Queue job: render certificate PDF with Puppeteer, upload, return link. |
| POST | `/admin/exports/archive` | ADMIN | Queue job: ZIP of selected trip documents with archiver. |

### Real-time (Socket.IO)
- Client emits `load:join` with load id to join room `load:<id>`; server emits `bid:new`.
- Client emits `trip:join` with trip id; server emits `trip:ping`.
- Authenticate the socket with the JWT during the handshake and check the user may access that room.

---

## 7. Screen to route map (from `/design`)

Many Stitch folders are **states** of one page. Build one page and drive the state from data.

| Stitch folder | Route | Role |
|---|---|---|
| gateway_quick_search_market_rates | `/` | public |
| marketplace_live_loads_bidding | `/transporter/loads` | TRANSPORTER |
| transporter_operations_fleet_command_load_board | `/transporter/dashboard` | TRANSPORTER |
| transporter_portal_dispatch_sync | `/transporter/dispatch` | TRANSPORTER |
| factory_consignor_logistics_command_center | `/consignor/dashboard` | CONSIGNOR |
| post_a_load_consignor_specification | `/consignor/post-load` (3-step form) | CONSIGNOR |
| negotiation_centre_real_time_counteroffer | `/loads/[id]/negotiate` | CONSIGNOR, TRANSPORTER |
| locked_quote_escrow_deposit_checkout | `/bookings/[id]/checkout` | CONSIGNOR |
| live_gps_trip_tracking_milestones | `/trips/[id]` | CONSIGNOR, ADMIN |
| vehicle_rc_document_verification_hub, vehicle_audit_* , vehicle_permit_*, vehicle_compliance_adjudication | `/transporter/vehicles/[id]`, `/admin/vehicles/[id]` | TRANSPORTER, ADMIN |
| admin_governance_* (KYC hub, bulk approval, fleet approval states) | `/admin/kyc`, `/admin/fleet` | ADMIN |
| admin_operations_* (command desk, dispute resolution, escrow ledger) | `/admin/disputes`, `/admin/escrow` | ADMIN |
| convoy_archive, master_batch_fleet_clearance_certificate | `/admin/archive`, `/admin/certificates/[batch]` | ADMIN |

If a folder name above does not exactly match what is in `/design`, match by screen content and tell me which you chose.

### Front-end conversion rules
1. Copy the `tailwind-config` colors, fonts and radii from the Stitch HTML into `web/tailwind.config.ts`. Do not use the Tailwind CDN script.
2. Load Inter and Material Symbols in `app/layout.tsx`.
3. Convert each `code.html` into React: `class` → `className`, self-close tags, camelCase attributes, inline styles to objects or Tailwind.
4. Extract repeated UI into `web/components`. Do not copy-paste the same markup across pages.
5. Replace hard-coded numbers and lists with API data using TanStack Query.
6. Match the design visually: compare against `screen.png` for each screen.
7. All pages must work on mobile widths.

`web/lib/api.ts`:

```ts
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(process.env.NEXT_PUBLIC_API_URL + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + getToken(),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) throw new Error((await res.json()).message || 'Request failed');
  return res.json();
}
```

---

## 8. Security and quality checklist

- Role guard on every route; owners can only touch their own loads, bookings and vehicles.
- Rate-limit OTP requests and login attempts.
- CORS restricted to `WEB_URL`.
- Webhook endpoint verifies signature and is idempotent.
- All money fields are integer paise; amounts validated as positive integers.
- Admin actions write to `AuditLog`.
- Uploaded files only via pre-signed URLs with size and type limits.
- Tests required for: accept-bid transaction, advance and balance math, webhook signature and duplicate delivery, role access (403 cases).
- Real escrow of customer funds in India needs a regulated partner. Build the ledger and test with Razorpay test mode only. Do not enable live keys.

---

## 9. Phased build plan

Complete each phase, run it, test it, then stop for review.

**Phase 1: Foundation**
- Monorepo, Docker Postgres and Redis, Prisma schema and first migration, `PrismaService`.
- Tailwind theme from Stitch, layout, shared components.
- Done when: `docker compose up`, `prisma migrate dev`, API and web both start; Prisma Studio shows all tables.

**Phase 2: Auth and roles**
- OTP request and verify, JWT, `RolesGuard`, `@Roles()` decorator, login page, role-based redirects.
- Done when: three test users (one per role) can log in and are blocked from other roles' routes.

**Phase 3: Loads**
- Loads endpoints, Post a Load 3-step form, Live Spot Board with filters and pagination, consignor dashboard list.
- Done when: a consignor posts and publishes a load and a transporter sees it on the board.

**Phase 4: Bids and negotiation**
- Bid, counter, accept, reject, Socket.IO gateway, negotiation screen with live updates.
- Done when: two browser windows see bids appear live and accepting creates a Booking in one transaction.

**Phase 5: Payments and escrow**
- Assign vehicle, Razorpay order, checkout screen, webhook, EscrowEntry ledger, admin escrow view.
- Done when: a test payment marks the advance paid, and replaying the same webhook creates no second DEPOSIT.

**Phase 6: Vehicles, documents and KYC**
- Vehicle CRUD, pre-signed uploads, admin review queue, approve and reject, bulk approve, audit log, permit-expiry job.
- Done when: an admin approves a vehicle and the transporter can use it for a booking.

**Phase 7: Tracking**
- Trip start, ping, deliver, Mapbox tracking screen with live marker and milestones.
- Done when: simulated pings move the marker live on the consignor's screen.

**Phase 8: Disputes and exports**
- Raise and resolve disputes, release balance, certificate PDF, archive ZIP.
- Done when: an open dispute blocks release and resolving it creates the right ledger entries.

**Phase 9: Hardening and deploy**
- Tests, error handling, loading and empty states, logging, deployment config (web on Vercel, API on Railway/Render/AWS, managed Postgres and Redis), `prisma migrate deploy` in release.

---

## 10. First prompt to give the agent

> Read `GOLDEN_WHEELS_SPEC.md` fully. Then complete **Phase 1 only**. Create the monorepo, Docker services, Prisma schema and migration, NestJS and Next.js skeletons, and the Tailwind theme extracted from `/design`. Run everything to confirm it works, summarize what you did and any assumptions, and stop. Do not start Phase 2 until I approve.

For every later phase, use:

> Complete **Phase N** from `GOLDEN_WHEELS_SPEC.md`, following Section 0 rules. Include tests, run them, summarize the result, and stop.
