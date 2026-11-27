# Golden Wheels Roadlines: Step-by-Step Build Guide

Front-end, back-end, database and payments, based on your 29 Stitch screens.

## 1. What you are building

Golden Wheels is a freight marketplace with three roles:

- **Consignor (factory):** posts a load, receives bids, negotiates, pays a 15% advance into escrow, tracks the trip.
- **Transporter:** browses the live load board, bids, manages vehicles and documents, delivers and uploads proof of delivery (POD).
- **Admin:** verifies KYC and vehicle documents, approves fleets in bulk, mediates disputes, audits the escrow ledger.

**The core loop** (build this first): Post load → Bids arrive → Negotiate → Accept → Pay 15% advance → Trip → Delivery and POD → Release the remaining 85%.

## 2. Final stack

| Layer | Choice |
| --- | --- |
| Front-end | Next.js 14 (App Router), TypeScript, Tailwind CSS, TanStack Query, React Hook Form + Zod |
| Back-end | NestJS (TypeScript), Socket.IO for real-time |
| Database | PostgreSQL + Prisma ORM, Redis for cache and queues |
| Auth | Phone OTP + JWT, role-based guards |
| Payments | Razorpay (test mode first) |
| Files | S3 or Cloudflare R2 |
| Maps | Mapbox GL or Google Maps |
| Tools | Claude Code, Figma MCP, Postgres MCP, GitHub MCP |

## 3. Step 1: Set up your computer

Install Node.js 20+, Git, Docker Desktop and VS Code. Then create the project:

```bash
mkdir golden-wheels && cd golden-wheels
npx create-next-app@latest web --typescript --tailwind --app
npm i -g @nestjs/cli
nest new api
cd api && npm i prisma @prisma/client razorpay socket.io @nestjs/websockets @nestjs/platform-socket.io @nestjs/jwt @nestjs/config bullmq class-validator class-transformer
npx prisma init
```

Run PostgreSQL and Redis locally with Docker. Create `docker-compose.yml` in the project root:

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

Start them with `docker compose up -d`. In `api/.env` set:

```
DATABASE_URL=postgresql://gw:gw@localhost:5432/goldenwheels
JWT_SECRET=change-me
RAZORPAY_KEY_ID=rzp_test_xxx
RAZORPAY_KEY_SECRET=xxx
RAZORPAY_WEBHOOK_SECRET=xxx
```

Never commit `.env` to Git.

## 4. Step 2: Database schema

Money is always stored in **paise** (integer), never decimals, to avoid rounding errors. Replace `api/prisma/schema.prisma` with:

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
  id           String    @id @default(uuid())
  loadId       String
  load         Load      @relation(fields: [loadId], references: [id])
  transporterId String
  transporter  User      @relation(fields: [transporterId], references: [id])
  amountPaise  Int
  status       BidStatus @default(PENDING)
  parentBidId  String?
  note         String?
  createdAt    DateTime  @default(now())
}

model Booking {
  id               String        @id @default(uuid())
  loadId           String        @unique
  load             Load          @relation(fields: [loadId], references: [id])
  vehicleId        String
  driverName       String
  agreedPaise      Int
  advancePaise     Int
  balancePaise     Int
  razorpayOrderId  String?       @unique
  advancePaid      Boolean       @default(false)
  ledger           EscrowEntry[]
  trip             Trip?
  disputes         Dispute[]
  createdAt        DateTime      @default(now())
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
  id         String    @id @default(uuid())
  bookingId  String    @unique
  booking    Booking   @relation(fields: [bookingId], references: [id])
  vehicleId  String
  vehicle    Vehicle   @relation(fields: [vehicleId], references: [id])
  startedAt  DateTime?
  deliveredAt DateTime?
  pings      GpsPing[]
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

Then create the tables:

```bash
npx prisma migrate dev --name init
npx prisma studio
```

Prisma Studio opens a browser view where you can see and edit your data. This is how the database gets connected: Prisma reads `DATABASE_URL` and talks to PostgreSQL for you.

## 5. Step 3: Back-end modules

Generate one NestJS module per domain:

```bash
nest g resource auth
nest g resource loads
nest g resource bids
nest g resource bookings
nest g resource escrow
nest g resource vehicles
nest g resource tracking
nest g resource disputes
nest g resource admin
```

Create a shared `PrismaService`:

```ts
import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  async onModuleInit() { await this.$connect(); }
}
```

Inject it into any service with `constructor(private db: PrismaService) {}`.

### 5.1 Auth (build first)

1. `POST /auth/otp/request` takes a phone number, generates a 6-digit code, stores it in Redis for 5 minutes and sends it by SMS (MSG91). In development, just log the code.
2. `POST /auth/otp/verify` checks the code, creates the user if new, and returns a JWT containing `sub` and `role`.
3. A `RolesGuard` with a `@Roles('ADMIN')` decorator protects routes.

### 5.2 Loads

- `POST /loads` (consignor) creates a load; the 3-step Post a Load form saves as DRAFT, then `POST /loads/:id/publish` sets OPEN.
- `GET /loads` (transporter) supports filters: `origin`, `dest`, `minWeight`, `vehicleType`, `sort=highest|closest|newest`, with pagination. This feeds the Live Spot Board.

### 5.3 Bids and negotiation

- `POST /loads/:id/bids` places a bid. A transporter can only bid once per load unless countering.
- `POST /bids/:id/counter` creates a new bid with `parentBidId`, so the full counteroffer history is kept.
- `POST /bids/:id/accept` is the important one. Do it inside a transaction so two accepts cannot happen at once:

```ts
async accept(bidId: string, consignorCompanyId: string) {
  return this.db.$transaction(async (tx) => {
    const bid = await tx.bid.findUniqueOrThrow({ where: { id: bidId }, include: { load: true } });
    if (bid.load.consignorId !== consignorCompanyId) throw new ForbiddenException();
    if (bid.load.status !== 'OPEN' && bid.load.status !== 'NEGOTIATING') throw new ConflictException('Load not available');

    await tx.bid.update({ where: { id: bidId }, data: { status: 'ACCEPTED' } });
    await tx.bid.updateMany({ where: { loadId: bid.loadId, id: { not: bidId } }, data: { status: 'REJECTED' } });
    await tx.load.update({ where: { id: bid.loadId }, data: { status: 'BOOKED' } });

    const advance = Math.round(bid.amountPaise * 0.15);
    return tx.booking.create({
      data: {
        loadId: bid.loadId, vehicleId: 'TO_BE_ASSIGNED', driverName: 'TBD',
        agreedPaise: bid.amountPaise, advancePaise: advance, balancePaise: bid.amountPaise - advance,
      },
    });
  });
}
```

In your real code, the transporter picks the vehicle and driver after acceptance, so make those fields optional or assign them in a separate step.

### 5.4 Real-time with Socket.IO

Create a gateway so every bid and counteroffer appears instantly:

```ts
@WebSocketGateway({ cors: true })
export class BidsGateway {
  @WebSocketServer() server: Server;
  notifyBid(loadId: string, bid: unknown) {
    this.server.to('load:' + loadId).emit('bid:new', bid);
  }
  @SubscribeMessage('load:join')
  join(@MessageBody() loadId: string, @ConnectedSocket() c: Socket) { c.join('load:' + loadId); }
}
```

Call `notifyBid` after every bid or counter is saved. Use the same pattern for GPS (`trip:` rooms).

### 5.5 Vehicles, documents and KYC

- `POST /vehicles` registers a vehicle. `POST /documents/upload-url` returns a pre-signed S3 or R2 URL so the browser uploads files directly.
- Admin routes: `GET /admin/kyc/queue`, `POST /documents/:id/approve`, `POST /documents/:id/reject` (with a reason), and `POST /admin/vehicles/bulk-approve` taking an array of ids.
- Every admin action writes an `AuditLog` row.
- A BullMQ job runs daily and flags vehicles whose `permitUntil` is within 30 days (the Permit Renewal screens).
- For automatic RC checks, integrate a verification provider (Surepass, Signzy or an official Vahan partner) behind a `VehicleVerifier` interface, so you can start with manual admin review and switch later.

### 5.6 Tracking

- The driver app or device posts `POST /trips/:id/ping` with `lat` and `lng` every 30 to 60 seconds.
- Save to `GpsPing` and broadcast to the `trip:` room. The consignor's tracking screen subscribes and moves the marker.
- Milestones (Loaded, Crossed state border, Delivered) are simple status events on the trip.

### 5.7 Disputes and exports

- `POST /bookings/:id/disputes` freezes the remaining escrow release until an admin resolves it.
- `POST /disputes/:id/resolve` takes a decision (release, refund or split) and creates the matching `EscrowEntry` rows.
- Convoy archive ZIP and the clearance certificate PDF are generated in a queue job (Puppeteer for PDF, `archiver` for ZIP), uploaded to storage, and returned as a download link.

## 6. Step 4: Payments with Razorpay

Start in **test mode**. Your checkout screen charges the 15% advance. The flow:

1. Consignor taps Pay. Frontend calls `POST /bookings/:id/pay`.
2. Server creates a Razorpay order for `advancePaise`:

```ts
const order = await this.razorpay.orders.create({
  amount: booking.advancePaise,
  currency: 'INR',
  receipt: booking.id,
  notes: { bookingId: booking.id },
});
await this.db.booking.update({ where: { id: booking.id }, data: { razorpayOrderId: order.id } });
return { orderId: order.id, amount: order.amount, key: process.env.RAZORPAY_KEY_ID };
```

3. Frontend opens Razorpay Checkout with that order id.
4. **Never trust the browser to say payment succeeded.** Razorpay calls your webhook `POST /webhooks/razorpay`. Verify the signature against the raw body:

```ts
import { createHmac, timingSafeEqual } from 'crypto';

verify(rawBody: Buffer, signature: string) {
  const expected = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest('hex');
  return timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}
```

5. On the `payment.captured` event, inside a transaction: insert an `EscrowEntry` of type DEPOSIT (the unique `paymentRef` stops duplicate webhooks from double-counting) and set `advancePaid = true`.
6. Delivery: after the consignee signs off and POD is uploaded, an admin or automatic rule creates a RELEASE entry for the 85% balance and pays the transporter out (Razorpay Route or RazorpayX Payouts).

**Important:** holding money for two parties is regulated in India. For real money you need a licensed escrow or nodal partner. Build the ledger now, test with fake money, and talk to Razorpay or a bank about the legal setup before launch.

## 7. Step 5: Front-end

Your Stitch files are plain HTML plus Tailwind, so the conversion is mostly copy and componentize.

1. Copy the `tailwind-config` colors from any `code.html` into `web/tailwind.config.ts`.
2. Add the Inter and Material Symbols fonts in `app/layout.tsx`.
3. Create components used on several screens: `Navbar`, `LoadCard`, `BidModal`, `StatusBadge`, `StatCard`, `Stepper`, `DataTable`.
4. Turn each `code.html` into a page: change `class` to `className`, close self-closing tags, and replace hard-coded numbers with data from the API.

### Screen to route map

| Stitch screen | Route |
| --- | --- |
| gateway\_quick\_search\_market\_rates | `/` |
| marketplace\_live\_loads\_bidding | `/transporter/loads` |
| transporter\_operations\_fleet\_command\_load\_board | `/transporter/dashboard` |
| transporter\_portal\_dispatch\_sync | `/transporter/dispatch` |
| factory\_consignor\_logistics\_command\_center | `/consignor/dashboard` |
| post\_a\_load\_consignor\_specification | `/consignor/post-load` |
| negotiation\_centre\_real\_time\_counteroffer | `/loads/[id]/negotiate` |
| locked\_quote\_escrow\_deposit\_checkout | `/bookings/[id]/checkout` |
| live\_gps\_trip\_tracking\_milestones | `/trips/[id]` |
| vehicle\_rc\_document\_verification\_hub, vehicle\_audit (all variants), vehicle\_permit (all variants), vehicle\_compliance\_adjudication | `/transporter/vehicles/[id]` and `/admin/vehicles/[id]` |
| admin\_governance (KYC hub, bulk approval, 41/42 fleet) | `/admin/kyc`, `/admin/fleet` |
| admin\_operations (command desk, dispute resolution, escrow ledger) | `/admin/disputes`, `/admin/escrow` |
| convoy\_archive and master\_batch\_fleet\_clearance\_certificate | `/admin/archive`, `/admin/certificates/[batch]` |

The many vehicle\_audit and admin\_governance screens are just different **states** of the same screen (approved, re-rub requested, modal open). Build one page and drive the state from data. That cuts 29 screens to roughly 15 real pages.

### Connect to the API

Create `web/lib/api.ts`:

```ts
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(process.env.NEXT_PUBLIC_API_URL + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken(), ...(init?.headers || {}) },
  });
  if (!res.ok) throw new Error((await res.json()).message || 'Request failed');
  return res.json();
}
```

Use it with TanStack Query:

```tsx
const { data } = useQuery({ queryKey: ['loads', filters], queryFn: () => api<Load[]>('/loads?' + new URLSearchParams(filters)) });
```

For live bids, connect with `socket.io-client`, join `load:<id>`, and update the query cache when `bid:new` arrives. Enable CORS in the API (`app.enableCors({ origin: process.env.WEB_URL })`).

## 8. Step 6: Testing

- Write unit tests for the accept-bid transaction and the escrow math (15% plus 85% must always equal the total).
- Test the webhook with Razorpay’s test events and replay the same event twice to confirm no double deposit.
- Test each role against routes it should not reach (a transporter calling an admin route must get 403).
- Use Postman or Thunder Client for API checks before wiring the front-end.

## 9. Step 7: Deployment

- **Database:** Neon, Supabase or AWS RDS (Mumbai region).
- **API:** Railway, Render or AWS (ECS or EC2) with Redis.
- **Web:** Vercel.
- Run `npx prisma migrate deploy` on each release. Keep secrets in the host’s environment settings. Use HTTPS everywhere and enable database backups.

## 10. Suggested timeline

| Week | Goal |
| --- | --- |
| 1 | Setup, schema, auth with roles, layout and shared components |
| 2 | Loads: post, list, filters (front and back) |
| 3 | Bids, counteroffers, real-time, accept to booking |
| 4 | Razorpay test payments, escrow ledger, checkout screen |
| 5 | Vehicles, documents, KYC and the admin desk |
| 6 | Tracking, disputes, PDF/ZIP exports, testing, deploy |

## 11. Using Claude Code to speed this up

Open the project folder in Claude Code and give it focused tasks, one at a time:

- Read `prisma/schema.prisma`, then build the Loads module with filters and tests.
- Convert `marketplace_live_loads_bidding/code.html` into a Next.js page using my shared components, wired to `GET /loads`.
- Add the Razorpay webhook with signature verification and idempotent escrow entries.

Put the Stitch zip inside the repo (for example `/design`) so it can read the HTML and screenshots. Connect the Postgres MCP so it can check your real tables, and the Figma MCP if you move the designs into Figma. Review every change and run the tests yourself, especially anything touching money.

## 12. Common mistakes to avoid

- Storing money as decimals or floats. Use integer paise.
- Marking a payment successful from the browser instead of the webhook.
- Skipping role checks on API routes (hiding a button is not security).
- Building all 29 screens separately instead of reusing components.
- Committing secrets, or using live Razorpay keys during development.
- Starting with tracking or admin before the post, bid, pay loop works.
