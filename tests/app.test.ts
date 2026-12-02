import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-test-'));
const tmpDbPath = path.join(tmpDir, 'gw-db.json');
process.env.GW_DB_FILE = tmpDbPath;
process.env.RAZORPAY_WEBHOOK_SECRET = 'gw_test_webhook_secret_12345';
process.env.JWT_SECRET = 'gw_test_jwt_secret_12345';

const { registerRoutes } = await import('../server/routes');
const { db } = await import('../server/store');

let server: ReturnType<express.Express['listen']>;
let baseUrl = '';

async function apiReq<T = any>(
  route: string,
  options: RequestInit = {},
  token?: string
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}/api${route}`, { ...options, headers });
  const text = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

before(async () => {
  const app = express();
  app.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  registerRoutes(app);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Golden Wheels Roadlines API & Core Workflows', () => {
  let consignorToken = '';
  let transporterToken = '';
  let adminToken = '';

  it('authenticates all three roles via OTP and blocks unauthenticated requests', async () => {
    const unauth = await apiReq('/loads/mine');
    assert.equal(unauth.status, 401);

    const cOtp = await apiReq('/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ phone: '9820011223' }),
    });
    assert.equal(cOtp.status, 200);
    assert.ok(cOtp.data.sandboxHint);

    const cVerify = await apiReq('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ phone: '9820011223', code: cOtp.data.sandboxHint }),
    });
    assert.equal(cVerify.status, 200);
    assert.equal(cVerify.data.user.role, 'CONSIGNOR');
    consignorToken = cVerify.data.token;

    const tDemo = await apiReq('/auth/demo-signin', {
      method: 'POST',
      body: JSON.stringify({ role: 'TRANSPORTER' }),
    });
    assert.equal(tDemo.status, 200);
    assert.equal(tDemo.data.user.role, 'TRANSPORTER');
    transporterToken = tDemo.data.token;

    const aDemo = await apiReq('/auth/demo-signin', {
      method: 'POST',
      body: JSON.stringify({ role: 'ADMIN' }),
    });
    assert.equal(aDemo.status, 200);
    assert.equal(aDemo.data.user.role, 'ADMIN');
    adminToken = aDemo.data.token;
  });

  it('enforces role-based access control (403 checks)', async () => {
    const cToAdmin = await apiReq('/admin/overview', {}, consignorToken);
    assert.equal(cToAdmin.status, 403);

    const cToSpotBoard = await apiReq('/loads', {}, consignorToken);
    assert.equal(cToSpotBoard.status, 403);

    const tToMine = await apiReq('/loads/mine', {}, transporterToken);
    assert.equal(tToMine.status, 403);

    const tToEscrow = await apiReq('/admin/escrow', {}, transporterToken);
    assert.equal(tToEscrow.status, 403);
  });

  it('executes post -> publish -> bid -> accept transaction, paise math, webhook idempotency, and dispute lock', async () => {
    const created = await apiReq(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Pune',
          originAddress: 'Chakan MIDC Phase II',
          destCity: 'Surat',
          destAddress: 'Hazira Industrial Belt',
          distanceKm: 410,
          material: 'Industrial Steel Coils',
          hsn: '7208',
          weightMt: 22,
          vehicleType: '32ft Multi-Axle Open',
          budgetPaise: 5432100,
          loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      },
      consignorToken
    );
    assert.equal(created.status, 201);
    const loadId = created.data.id;

    const pub = await apiReq(`/loads/${loadId}/publish`, { method: 'POST' }, consignorToken);
    assert.equal(pub.status, 200);
    assert.equal(pub.data.status, 'OPEN');

    const bidRes = await apiReq(
      `/loads/${loadId}/bids`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 5333300,
          advancePct: 15,
          note: 'Available tomorrow 8 AM at Chakan',
        }),
      },
      transporterToken
    );
    assert.equal(bidRes.status, 201);
    const bidId = bidRes.data.id;

    const acceptRes = await apiReq(`/bids/${bidId}/accept`, { method: 'POST' }, consignorToken);
    assert.equal(acceptRes.status, 201);
    const booking = acceptRes.data.booking;
    assert.equal(booking.agreedPaise, 5333300);
    assert.equal(booking.advancePaise + booking.balancePaise, booking.agreedPaise);
    assert.equal(Number.isInteger(booking.advancePaise), true);
    assert.equal(Number.isInteger(booking.balancePaise), true);

    const payRes = await apiReq(`/bookings/${booking.id}/pay`, { method: 'POST' }, consignorToken);
    assert.equal(payRes.status, 200);
    const orderId = payRes.data.orderId;

    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_test_idempotent_001',
            order_id: orderId,
            amount: booking.advancePaise,
          },
        },
      },
    });

    // Reject invalid signature
    const badWebhook = await apiReq('/webhooks/razorpay', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'deadbeef' },
      body: payload,
    });
    assert.equal(badWebhook.status, 400);

    // Accept valid HMAC signature
    const validSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
      .update(payload)
      .digest('hex');

    const okWebhook1 = await apiReq('/webhooks/razorpay', {
      method: 'POST',
      headers: { 'x-razorpay-signature': validSig },
      body: payload,
    });
    assert.equal(okWebhook1.status, 200);
    assert.equal(okWebhook1.data.duplicate, false);

    // Replay same webhook -> idempotent, no second DEPOSIT
    const okWebhook2 = await apiReq('/webhooks/razorpay', {
      method: 'POST',
      headers: { 'x-razorpay-signature': validSig },
      body: payload,
    });
    assert.equal(okWebhook2.status, 200);
    assert.equal(okWebhook2.data.duplicate, true);

    const escrowAfter = await apiReq('/admin/escrow', {}, adminToken);
    const deposits = escrowAfter.data.entries.filter(
      (e: any) => e.bookingId === booking.id && e.type === 'DEPOSIT'
    );
    assert.equal(deposits.length, 1);

    // Raise dispute -> release blocked
    const dispute = await apiReq(
      `/bookings/${booking.id}/disputes`,
      {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Tarpaulin seal mismatch',
          description: 'Seal number does not match dispatch slip.',
        }),
      },
      consignorToken
    );
    assert.equal(dispute.status, 201);

    const blockedRelease = await apiReq(
      `/bookings/${booking.id}/release`,
      { method: 'POST' },
      adminToken
    );
    assert.equal(blockedRelease.status, 409);

    // Resolve dispute with RELEASE
    const resolved = await apiReq(
      `/disputes/${dispute.data.id}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({
          decision: 'RELEASE',
          resolution: 'Verified seal replacement log; releasing full balance.',
        }),
      },
      adminToken
    );
    assert.equal(resolved.status, 200);
    assert.equal(resolved.data.status, 'RESOLVED');
  });

  it('persists transporter source-to-destination primary route and predicts main & return corridor loads', async () => {
    const newPhone = '9832198765';
    const otpReq = await apiReq('/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ phone: newPhone, mode: 'register', role: 'TRANSPORTER' }),
    });
    assert.equal(otpReq.status, 200);

    const regRes = await apiReq('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({
        phone: newPhone,
        code: otpReq.data.sandboxHint,
        mode: 'register',
        role: 'TRANSPORTER',
        name: 'Anjuman Bano',
        companyName: 'Anjuman Fleet Services',
        city: 'Durgapur',
        primaryOriginCity: 'Durgapur',
        primaryDestCity: 'Kolkata',
      }),
    });
    assert.equal(regRes.status, 200);
    assert.equal(regRes.data.company.primaryOriginCity, 'Durgapur');
    assert.equal(regRes.data.company.primaryDestCity, 'Kolkata');
    const newTransporterToken = regRes.data.token;

    const prefRes = await apiReq('/transporter/route-preferences', {}, newTransporterToken);
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.data.primaryOriginCity, 'Durgapur');
    assert.equal(prefRes.data.primaryDestCity, 'Kolkata');

    // Publish Durgapur -> Kolkata (primary), Kolkata -> Durgapur (return), and Jaipur -> Udaipur (unrelated)
    const publishLoad = async (originCity: string, destCity: string, material: string) => {
      const c = await apiReq(
        '/loads',
        {
          method: 'POST',
          body: JSON.stringify({
            originCity,
            originAddress: `${originCity} Industrial Hub`,
            destCity,
            destAddress: `${destCity} Freight Park`,
            distanceKm: 185,
            material,
            hsn: '7208',
            weightMt: 20,
            vehicleType: '32ft Multi-Axle Open',
            budgetPaise: 2800000,
            loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
          }),
        },
        consignorToken
      );
      assert.equal(c.status, 201);
      const p = await apiReq(`/loads/${c.data.id}/publish`, { method: 'POST' }, consignorToken);
      assert.equal(p.status, 200);
      return c.data.id as string;
    };

    const primaryLoadId = await publishLoad('Durgapur', 'Kolkata', 'Alloy Steel Bars');
    const returnLoadId = await publishLoad('Kolkata', 'Durgapur', 'Refractory Bricks');
    const unrelatedLoadId = await publishLoad('Jaipur', 'Udaipur', 'Marble Slabs');

    const recRes = await apiReq('/transporter/recommended-loads', {}, newTransporterToken);
    assert.equal(recRes.status, 200);
    const items = recRes.data as any[];
    assert.ok(items.length >= 3);

    const primaryRec = items.find((i) => i.load.id === primaryLoadId);
    const returnRec = items.find((i) => i.load.id === returnLoadId);
    const unrelatedRec = items.find((i) => i.load.id === unrelatedLoadId);

    assert.ok(primaryRec);
    assert.ok(returnRec);
    assert.equal(primaryRec.predictedPrimaryRoute, 'Durgapur → Kolkata');
    assert.equal(primaryRec.corridorMatchType, 'EXACT_PRIMARY');
    assert.equal(returnRec.corridorMatchType, 'RETURN_CORRIDOR');
    assert.ok(primaryRec.matchScore > returnRec.matchScore);
    if (unrelatedRec) {
      assert.ok(returnRec.matchScore > unrelatedRec.matchScore);
    }
  });

  it('filters Maldah -> Durgapur trucks by GPS route history & 5-50 km radius and sends bidding alerts only to matched route transporters', async () => {
    const registerTransporter = async (
      phone: string,
      name: string,
      companyName: string,
      primaryOriginCity: string,
      primaryDestCity: string
    ) => {
      const otpReq = await apiReq('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, mode: 'register', role: 'TRANSPORTER' }),
      });
      assert.equal(otpReq.status, 200);
      const regRes = await apiReq('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          code: otpReq.data.sandboxHint,
          mode: 'register',
          role: 'TRANSPORTER',
          name,
          companyName,
          city: primaryOriginCity,
          primaryOriginCity,
          primaryDestCity,
        }),
      });
      assert.equal(regRes.status, 200);
      return {
        token: regRes.data.token as string,
        companyId: regRes.data.company.id as string,
      };
    };

    const tMatched = await registerTransporter(
      '9831100011',
      'Suman Roy',
      'Maldah Durgapur Express',
      'Maldah',
      'Durgapur'
    );
    const tWrongDest = await registerTransporter(
      '9831100022',
      'Pradip Sen',
      'Maldah Kolkata Roadways',
      'Maldah',
      'Kolkata'
    );

    // Maldah centroid is [25.0108, 88.1411]
    // Truck A: Maldah -> Durgapur, ~1.1 km from Maldah
    const truckARes = await apiReq(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'WB 65 AB 1234',
          category: '32ft Multi-Axle Open',
          capacityMt: 22,
          ownerCompanyId: tMatched.companyId,
          ownerContactName: 'Suman Roy',
          ownerPhone: '9831100011',
          driverName: 'Kamal Das',
          driverPhone: '9831100012',
          availableCity: 'Maldah',
          preferredDest: 'Durgapur',
          currentLat: 25.02,
          currentLng: 88.145,
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(truckARes.status, 201);

    // Truck B: Maldah -> Kolkata (same origin, wrong destination), ~0.5 km from Maldah
    const truckBRes = await apiReq(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'WB 65 CD 5678',
          category: '32ft Multi-Axle Open',
          capacityMt: 22,
          ownerCompanyId: tWrongDest.companyId,
          ownerContactName: 'Pradip Sen',
          ownerPhone: '9831100022',
          driverName: 'Bikash Paul',
          driverPhone: '9831100023',
          availableCity: 'Maldah',
          preferredDest: 'Kolkata',
          currentLat: 25.015,
          currentLng: 88.143,
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(truckBRes.status, 201);

    // Truck C: Maldah -> Durgapur, ~25 km north of Maldah (outside 10 km, inside 40 km)
    const truckCRes = await apiReq(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'WB 65 EF 9012',
          category: '32ft Multi-Axle Open',
          capacityMt: 22,
          ownerCompanyId: tMatched.companyId,
          ownerContactName: 'Suman Roy',
          ownerPhone: '9831100011',
          driverName: 'Tapas Mondal',
          driverPhone: '9831100013',
          availableCity: 'Maldah',
          preferredDest: 'Durgapur',
          currentLat: 25.235,
          currentLng: 88.1411,
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(truckCRes.status, 201);

    // 10 km search for Maldah -> Durgapur (also testing 'Asaldah' alias normalization)
    const nearby10 = await apiReq(
      '/trucks/nearby?originCity=Asaldah&destCity=Durgapur&radiusKm=10',
      {},
      consignorToken
    );
    assert.equal(nearby10.status, 200);
    assert.equal(nearby10.data.routeMatchedCount, 1);
    const ids10 = (nearby10.data.trucks as any[]).map((t) => t.regNo);
    assert.ok(ids10.includes('WB 65 AB 1234'));
    assert.ok(!ids10.includes('WB 65 CD 5678'));
    assert.ok(!ids10.includes('WB 65 EF 9012'));
    assert.equal(nearby10.data.trucks[0].routeMatched, true);
    assert.equal(nearby10.data.trucks[0].routeMatchType, 'GPS_ENDPOINT');

    // Expanding radius to 40 km includes Truck C (~25 km) while still excluding Maldah -> Kolkata Truck B
    const nearby40 = await apiReq(
      '/trucks/nearby?originCity=Maldah&destCity=Durgapur&radiusKm=40',
      {},
      consignorToken
    );
    assert.equal(nearby40.status, 200);
    assert.equal(nearby40.data.routeMatchedCount, 2);
    const ids40 = (nearby40.data.trucks as any[]).map((t) => t.regNo);
    assert.ok(ids40.includes('WB 65 AB 1234'));
    assert.ok(ids40.includes('WB 65 EF 9012'));
    assert.ok(!ids40.includes('WB 65 CD 5678'));
    assert.equal(nearby40.data.trucks[0].routeMatchType, 'EXACT_ROUTE');

    // Publish Maldah -> Durgapur load and verify only the route-matched transporter receives bidding alert
    const createLoad = await apiReq(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Maldah',
          originAddress: 'Maldah Mango & Agro Industrial Park',
          destCity: 'Durgapur',
          destAddress: 'Durgapur Steel Plant Gate 2',
          distanceKm: 245,
          material: 'Processed Food Crates',
          hsn: '2009',
          weightMt: 18,
          vehicleType: '32ft Multi-Axle Open',
          budgetPaise: 3200000,
          loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      },
      consignorToken
    );
    assert.equal(createLoad.status, 201);
    const loadId = createLoad.data.id as string;

    const pubLoad = await apiReq(`/loads/${loadId}/publish`, { method: 'POST' }, consignorToken);
    assert.equal(pubLoad.status, 200);

    const matchedNotifs = await apiReq('/notifications', {}, tMatched.token);
    assert.equal(matchedNotifs.status, 200);
    const matchedAlerts = (matchedNotifs.data.items as any[]).filter(
      (n) => n.category === 'MATCH' && n.targetUrl === `/loads/${loadId}/negotiate`
    );
    assert.equal(matchedAlerts.length, 1);

    const wrongDestNotifs = await apiReq('/notifications', {}, tWrongDest.token);
    assert.equal(wrongDestNotifs.status, 200);
    const wrongDestAlerts = (wrongDestNotifs.data.items as any[]).filter(
      (n) => n.category === 'MATCH' && n.targetUrl === `/loads/${loadId}/negotiate`
    );
    assert.equal(wrongDestAlerts.length, 0);
  });

  it('finds consignor loads by source, destination, material, and truck body type and recommends fitting trucks for each path', async () => {
    const createAndPublish = async (payload: {
      originCity: string;
      destCity: string;
      material: string;
      weightMt: number;
      vehicleType: string;
    }) => {
      const c = await apiReq(
        '/loads',
        {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            originAddress: `${payload.originCity} Industrial Estate`,
            destAddress: `${payload.destCity} Logistics Park`,
            distanceKm: 260,
            hsn: '3923',
            budgetPaise: 3600000,
            loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
          }),
        },
        consignorToken
      );
      assert.equal(c.status, 201);
      const p = await apiReq(`/loads/${c.data.id}/publish`, { method: 'POST' }, consignorToken);
      assert.equal(p.status, 200);
      return c.data.id as string;
    };

    const fmcgLoadId = await createAndPublish({
      originCity: 'Maldah',
      destCity: 'Durgapur',
      material: 'FMCG Cartons & Packaged Food',
      weightMt: 16,
      vehicleType: '32ft MXL Multi-Axle Closed Container (18 Ton Passing)',
    });

    const sandLoadId = await createAndPublish({
      originCity: 'Jaipur',
      destCity: 'Udaipur',
      material: 'River Sand & Aggregate',
      weightMt: 24,
      vehicleType: '12-Wheeler Dumper / Hyva (25 Ton Passing)',
    });

    const registerApprovedTruck = async (
      regNo: string,
      category: string,
      capacityMt: number,
      availableCity: string,
      preferredDest: string
    ) => {
      const res = await apiReq(
        '/vehicles',
        {
          method: 'POST',
          body: JSON.stringify({
            regNo,
            category,
            capacityMt,
            ownerContactName: 'Corridor Fleet Partner',
            ownerPhone: '9831199887',
            driverName: 'Rajesh Kumar',
            driverPhone: '9831199888',
            availableCity,
            preferredDest,
            approveNow: true,
            listAvailable: true,
            verifyWithParivahan: false,
          }),
        },
        adminToken
      );
      assert.equal(res.status, 201);
    };

    await registerApprovedTruck(
      'WB 65 CC 2222',
      '32ft MXL Multi-Axle Closed Container (18 Ton Passing)',
      18,
      'Maldah',
      'Durgapur'
    );
    await registerApprovedTruck(
      'WB 65 OO 1111',
      '10-Wheeler Open / Dala Body (19 Ton Passing)',
      19,
      'Maldah',
      'Durgapur'
    );
    await registerApprovedTruck(
      'RJ 14 DD 3333',
      '12-Wheeler Dumper / Hyva (25 Ton Passing)',
      25,
      'Jaipur',
      'Udaipur'
    );

    const closedFmcgRes = await apiReq(
      '/transporter/find-loads?originCity=Maldah&destCity=Durgapur&vehicleType=closed&material=FMCG',
      {},
      transporterToken
    );
    assert.equal(closedFmcgRes.status, 200);
    assert.equal(closedFmcgRes.data.exactRouteCount, 1);
    assert.equal(closedFmcgRes.data.items.length, 1);
    assert.equal(closedFmcgRes.data.items[0].load.id, fmcgLoadId);
    assert.equal(closedFmcgRes.data.items[0].routeMatchType, 'EXACT_ROUTE');
    assert.ok(closedFmcgRes.data.items[0].recommendedTrucks.length >= 1);
    assert.equal(closedFmcgRes.data.items[0].recommendedTrucks[0].regNo, 'WB 65 CC 2222');
    assert.equal(closedFmcgRes.data.items[0].recommendedTrucks[0].bodyTypeMatched, true);
    assert.equal(closedFmcgRes.data.items[0].recommendedTrucks[0].capacityFit, true);
    assert.equal(closedFmcgRes.data.items[0].recommendedTrucks[0].materialFit, true);

    const dumperSandRes = await apiReq(
      '/transporter/find-loads?originCity=Jaipur&destCity=Udaipur&vehicleType=dumper&material=Sand',
      {},
      transporterToken
    );
    assert.equal(dumperSandRes.status, 200);
    assert.equal(dumperSandRes.data.items.length, 1);
    assert.equal(dumperSandRes.data.items[0].load.id, sandLoadId);
    assert.equal(dumperSandRes.data.items[0].recommendedTrucks[0].regNo, 'RJ 14 DD 3333');
    assert.equal(dumperSandRes.data.items[0].recommendedTrucks[0].bodyTypeMatched, true);
    assert.equal(dumperSandRes.data.items[0].recommendedTrucks[0].materialFit, true);
  });

  it('covers all 28 States + 8 Union Territories with districts & HQs and resolves district HQ coordinates in API search', async () => {
    const { INDIA_STATES_DIRECTORY, ALL_INDIA_LOCATION_OPTIONS } = await import(
      '../src/data/indiaLocations'
    );
    const statesCount = INDIA_STATES_DIRECTORY.filter((s) => s.type === 'State').length;
    const utCount = INDIA_STATES_DIRECTORY.filter((s) => s.type === 'Union Territory').length;
    assert.equal(statesCount, 28);
    assert.equal(utCount, 8);
    assert.ok(ALL_INDIA_LOCATION_OPTIONS.length > 450);

    for (const hq of ['English Bazar', 'Silvassa', 'Bhuj', 'Kohima']) {
      const res = await apiReq(
        `/trucks/nearby?originCity=${encodeURIComponent(hq)}&destCity=Durgapur&radiusKm=40`,
        {},
        consignorToken
      );
      assert.equal(res.status, 200, `Expected 200 for HQ ${hq}`);
      assert.equal(typeof res.data.originLat, 'number');
      assert.equal(typeof res.data.originLng, 'number');
    }
  });

  it('allows transporters to save frequent routes, receive forward & return load alerts, toggle pause/push, and send test alerts', async () => {
    const createAccount = async (phone: string, name: string, companyName: string) => {
      const otpReq = await apiReq('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, mode: 'register', role: 'TRANSPORTER' }),
      });
      assert.equal(otpReq.status, 200);
      const res = await apiReq('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          code: otpReq.data.sandboxHint,
          mode: 'register',
          role: 'TRANSPORTER',
          name,
          companyName,
          city: 'Siliguri',
          primaryOriginCity: 'Siliguri',
          primaryDestCity: 'Kolkata',
        }),
      });
      assert.equal(res.status, 200);
      return { token: res.data.token as string, companyId: res.data.company.id as string };
    };

    const tr = await createAccount('9844400111', 'Alert Route Fleet', 'Alert Route Logistics Pvt Ltd');

    // Save a frequent route: Siliguri -> Patna with return corridor & push enabled
    const addRes = await apiReq(
      '/transporter/saved-routes',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Siliguri',
          destCity: 'Patna',
          alertsEnabled: true,
          pushEnabled: true,
          includeReturnRoute: true,
          vehicleTypes: ['closed'],
          minWeightMt: 12,
        }),
      },
      tr.token
    );
    assert.equal(addRes.status, 201);
    const routeId = addRes.data.route.id as string;
    assert.ok(routeId);
    assert.equal(addRes.data.route.alertsEnabled, true);
    assert.equal(addRes.data.route.pushEnabled, true);
    assert.equal(addRes.data.route.includeReturnRoute, true);

    const publishLoad = async (originCity: string, destCity: string, vehicleType: string, weightMt: number) => {
      const c = await apiReq(
        '/loads',
        {
          method: 'POST',
          body: JSON.stringify({
            originCity,
            originAddress: `${originCity} Industrial Hub`,
            destCity,
            destAddress: `${destCity} Freight Yard`,
            distanceKm: 420,
            material: 'Packaged FMCG Cartons',
            hsn: '3923',
            weightMt,
            vehicleType,
            budgetPaise: 5200000,
            loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
          }),
        },
        consignorToken
      );
      assert.equal(c.status, 201);
      const p = await apiReq(`/loads/${c.data.id}/publish`, { method: 'POST' }, consignorToken);
      assert.equal(p.status, 200);
      return c.data.id as string;
    };

    // 1. Forward matching load (meets body type & min weight)
    const forwardLoadId = await publishLoad(
      'Siliguri',
      'Patna',
      '32ft MXL Multi-Axle Closed Container (18 Ton Passing)',
      16
    );
    // 2. Return corridor load (Patna -> Siliguri)
    const returnLoadId = await publishLoad(
      'Patna',
      'Siliguri',
      '32ft Closed Container',
      15
    );
    // 3. Underweight load on same route (should be filtered out by minWeightMt: 12)
    const underweightLoadId = await publishLoad(
      'Siliguri',
      'Patna',
      '32ft Closed Container',
      6
    );

    const notifsAfterActive = await apiReq('/notifications', {}, tr.token);
    assert.equal(notifsAfterActive.status, 200);
    const urlsActive = (notifsAfterActive.data.items as any[])
      .filter((n) => n.category === 'MATCH')
      .map((n) => n.targetUrl);
    assert.ok(urlsActive.includes(`/loads/${forwardLoadId}/negotiate`));
    assert.ok(urlsActive.includes(`/loads/${returnLoadId}/negotiate`));
    assert.ok(!urlsActive.includes(`/loads/${underweightLoadId}/negotiate`));

    // Pause alerts for this saved route via PATCH
    const patchRes = await apiReq(
      `/transporter/saved-routes/${routeId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ alertsEnabled: false, pushEnabled: false }),
      },
      tr.token
    );
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.route.alertsEnabled, false);
    assert.equal(patchRes.data.route.pushEnabled, false);

    const pausedLoadId = await publishLoad(
      'Siliguri',
      'Patna',
      '32ft Closed Container',
      18
    );
    const notifsAfterPause = await apiReq('/notifications', {}, tr.token);
    const urlsPaused = (notifsAfterPause.data.items as any[])
      .filter((n) => n.category === 'MATCH')
      .map((n) => n.targetUrl);
    assert.ok(!urlsPaused.includes(`/loads/${pausedLoadId}/negotiate`));

    // Send a test alert & verify notification created
    const testAlertRes = await apiReq(
      '/transporter/route-alerts/test',
      { method: 'POST', body: JSON.stringify({ routeId }) },
      tr.token
    );
    assert.equal(testAlertRes.status, 200);
    assert.equal(testAlertRes.data.ok, true);

    // Delete saved route cleanly
    const delRes = await apiReq(`/transporter/saved-routes/${routeId}`, { method: 'DELETE' }, tr.token);
    assert.equal(delRes.status, 200);
    assert.ok(!(delRes.data.savedRoutes as any[]).some((r) => r.id === routeId));
  });

  it('filters and scores loads intelligently by net weight (tons), functionality, and optional truck length', async () => {
    const createAndPublish = async (payload: {
      originCity: string;
      destCity: string;
      material: string;
      weightMt: number;
      vehicleType: string;
    }) => {
      const c = await apiReq(
        '/loads',
        {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            originAddress: `${payload.originCity} Freight Hub`,
            destAddress: `${payload.destCity} Logistics Park`,
            distanceKm: 310,
            hsn: '7208',
            budgetPaise: 4800000,
            loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
          }),
        },
        consignorToken
      );
      assert.equal(c.status, 201);
      const p = await apiReq(`/loads/${c.data.id}/publish`, { method: 'POST' }, consignorToken);
      assert.equal(p.status, 200);
      return c.data.id as string;
    };

    const heavySteelId = await createAndPublish({
      originCity: 'Nagpur',
      destCity: 'Raipur',
      material: 'Heavy Steel Coils',
      weightMt: 30,
      vehicleType: '32ft Multi-Axle Open',
    });

    const fitClosedId = await createAndPublish({
      originCity: 'Nagpur',
      destCity: 'Raipur',
      material: 'Packaged FMCG Cartons',
      weightMt: 16,
      vehicleType: '32ft MXL Multi-Axle Closed Container (18 Ton Passing)',
    });

    const smallClosedId = await createAndPublish({
      originCity: 'Nagpur',
      destCity: 'Raipur',
      material: 'Pharma Retail Cartons',
      weightMt: 8,
      vehicleType: '20ft SXL Closed Container (9 Ton Passing)',
    });

    // Search with 18 MT net weight, closed body, weatherproof FMCG functionality, 32ft truck length
    const res32 = await apiReq(
      '/transporter/find-loads?originCity=Nagpur&destCity=Raipur&vehicleType=closed&netWeightMt=18&functionality=WEATHERPROOF_FMCG&truckLength=32ft',
      {},
      transporterToken
    );
    assert.equal(res32.status, 200);
    assert.equal(res32.data.netWeightMt, 18);
    assert.ok(res32.data.items.some((i: any) => i.load.id === fitClosedId));
    assert.ok(!res32.data.items.some((i: any) => i.load.id === heavySteelId));
    const matchedFit = (res32.data.items as any[]).find((i) => i.load.id === fitClosedId);
    assert.equal(matchedFit.payloadUtilizationPct, 89);

    // Restricting truck length to 20ft excludes the 32ft load and keeps the 20ft load
    const res20 = await apiReq(
      '/transporter/find-loads?originCity=Nagpur&destCity=Raipur&vehicleType=closed&netWeightMt=18&truckLength=20ft',
      {},
      transporterToken
    );
    assert.equal(res20.status, 200);
    assert.ok(res20.data.items.some((i: any) => i.load.id === smallClosedId));
    assert.ok(!res20.data.items.some((i: any) => i.load.id === fitClosedId));
  });

  it('suggests loads cross-referencing registered fleet types, historical route preferences, and current vehicle GPS location', async () => {
    const otpReq = await apiReq('/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ phone: '9855500222', mode: 'register', role: 'TRANSPORTER' }),
    });
    assert.equal(otpReq.status, 200);
    const reg = await apiReq('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({
        phone: '9855500222',
        code: otpReq.data.sandboxHint,
        mode: 'register',
        role: 'TRANSPORTER',
        name: 'Karan Fleet',
        companyName: 'Karan Suggested Transport',
        city: 'Indore',
        primaryOriginCity: 'Indore',
        primaryDestCity: 'Bhopal',
      }),
    });
    assert.equal(reg.status, 200);
    const kToken = reg.data.token as string;
    const kCompanyId = reg.data.company.id as string;

    // Register an approved Closed Container truck located via live GPS right near Indore (22.7196, 75.8577)
    const vehRes = await apiReq(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'MP 09 CC 7788',
          category: '32ft MXL Multi-Axle Closed Container (18 Ton Passing)',
          capacityMt: 18,
          ownerCompanyId: kCompanyId,
          ownerContactName: 'Karan Fleet',
          ownerPhone: '9855500222',
          driverName: 'Vikram Singh',
          driverPhone: '9855500223',
          availableCity: 'Indore',
          preferredDest: 'Bhopal',
          currentLat: 22.735,
          currentLng: 75.87,
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(vehRes.status, 201);
    const vehId = vehRes.data.id as string;

    // Update live GPS location label explicitly
    const gpsRes = await apiReq(
      `/vehicles/${vehId}/gps`,
      {
        method: 'POST',
        body: JSON.stringify({
          lat: 22.735,
          lng: 75.87,
          locationLabel: 'Dewas Naka Transport Nagar, Indore',
        }),
      },
      kToken
    );
    assert.equal(gpsRes.status, 200);

    // Save frequent route Indore -> Bhopal
    const saveRouteRes = await apiReq(
      '/transporter/saved-routes',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Indore',
          destCity: 'Bhopal',
          alertsEnabled: true,
          pushEnabled: true,
          includeReturnRoute: true,
        }),
      },
      kToken
    );
    assert.equal(saveRouteRes.status, 201);

    // Publish a 3-signal matching load (Indore -> Bhopal, Closed Container, 16 MT)
    const cMatch = await apiReq(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Indore',
          originAddress: 'Pithampur Industrial Area, Indore',
          destCity: 'Bhopal',
          destAddress: 'Mandideep Estate, Bhopal',
          distanceKm: 195,
          material: 'Packaged Pharma & FMCG',
          hsn: '3004',
          weightMt: 16,
          vehicleType: '32ft MXL Multi-Axle Closed Container (18 Ton Passing)',
          budgetPaise: 3100000,
          loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      },
      consignorToken
    );
    assert.equal(cMatch.status, 201);
    const matchLoadId = cMatch.data.id as string;
    const pubMatch = await apiReq(`/loads/${matchLoadId}/publish`, { method: 'POST' }, consignorToken);
    assert.equal(pubMatch.status, 200);

    const recRes = await apiReq('/transporter/recommended-loads', {}, kToken);
    assert.equal(recRes.status, 200);
    assert.ok(Array.isArray(recRes.data) && recRes.data.length >= 1);
    const topRec = recRes.data[0];
    assert.equal(topRec.load.id, matchLoadId);
    assert.equal(topRec.signalCount, 3);
    assert.equal(topRec.fleetMatch.matched, true);
    assert.equal(topRec.fleetMatch.regNo, 'MP 09 CC 7788');
    assert.equal(topRec.routePreferenceMatch.matched, true);
    assert.equal(topRec.routePreferenceMatch.source, 'SAVED_ROUTE');
    assert.equal(topRec.locationMatch.matched, true);
    assert.equal(topRec.locationMatch.vehicleRegNo, 'MP 09 CC 7788');
    assert.ok(topRec.locationMatch.distanceKm < 10);
    assert.equal(topRec.locationMatch.currentLocationLabel, 'Dewas Naka Transport Nagar, Indore');
  });

  it('computes route-segment historical ETA telemetry and enforces access & Gemini key guards on AI ETA endpoint', async () => {
    // 1. Unauthenticated requests blocked
    const unauthTel = await apiReq('/trips/trip-1/eta-telemetry');
    assert.equal(unauthTel.status, 401);
    const unauthAi = await apiReq('/trips/trip-1/ai-eta', { method: 'POST', body: '{}' });
    assert.equal(unauthAi.status, 401);

    // 2. Authorized trip participants can inspect route-segment historical telemetry
    const telRes = await apiReq('/trips/trip-1/eta-telemetry', {}, transporterToken);
    assert.equal(telRes.status, 200);
    assert.equal(telRes.data.tripId, 'trip-1');
    assert.equal(telRes.data.delivered, false);
    assert.ok(Array.isArray(telRes.data.segments) && telRes.data.segments.length >= 2);
    assert.ok(telRes.data.segments.some((s: any) => s.status === 'COMPLETED'));
    assert.ok(telRes.data.segments.some((s: any) => s.status === 'ACTIVE'));
    assert.ok(telRes.data.historicalBaselineRemainingMinutes > 0);
    assert.ok(telRes.data.historicalSamplesCount >= 1);

    // 3. Unrelated transporter user gets 403
    const otherOtp = await apiReq('/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ phone: '9820099112', role: 'TRANSPORTER', name: 'Other Fleet', companyName: 'Other Logistics' }),
    });
    const otherVerify = await apiReq('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ phone: '9820099112', code: otherOtp.data.sandboxHint }),
    });
    const otherToken = otherVerify.data.token as string;
    const forbidTel = await apiReq('/trips/trip-1/eta-telemetry', {}, otherToken);
    assert.equal(forbidTel.status, 403);
    const forbidAi = await apiReq('/trips/trip-1/ai-eta', { method: 'POST', body: '{}' }, otherToken);
    assert.equal(forbidAi.status, 403);

    // 4. Delivered trip rejects live AI ETA forecasting cleanly with 400
    const deliveredAi = await apiReq('/trips/trip-3/ai-eta', { method: 'POST', body: '{}' }, adminToken);
    assert.equal(deliveredAi.status, 400);

    // 5. Missing GEMINI_API_KEY returns honest 503 error instead of fabricating fake AI output
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const noKeyRes = await apiReq(
        '/trips/trip-1/ai-eta',
        {
          method: 'POST',
          body: JSON.stringify({
            clientLiveEta: {
              distanceKm: 345,
              durationMillis: 6 * 3_600_000,
              staticDurationMillis: 5.5 * 3_600_000,
              trafficDelayMinutes: 30,
              trafficAware: true,
            },
          }),
        },
        consignorToken
      );
      assert.equal(noKeyRes.status, 503);
      assert.match(String(noKeyRes.data.message || ''), /GEMINI_API_KEY/i);
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }
  });

  it('supports 2-way intelligent bidding live chat, company-isolated counter threads, and post-payment load & truck engagement exclusion', async () => {
    // 1. Register a clean consignor and two competing transporters
    const createAccount = async (phone: string, role: 'CONSIGNOR' | 'TRANSPORTER', name: string, companyName: string, city: string) => {
      const otp = await apiReq('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, mode: 'register', role }),
      });
      assert.equal(otp.status, 200);
      const ver = await apiReq('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          code: otp.data.sandboxHint,
          mode: 'register',
          role,
          name,
          companyName,
          city,
        }),
      });
      assert.equal(ver.status, 200);
      return ver.data as { token: string; user: { id: string; companyId: string }; company: { id: string } };
    };

    const conAcc = await createAccount('9811100501', 'CONSIGNOR', 'Ramesh Metals', 'Ramesh Metals Pvt Ltd', 'Pune');
    const tr1Acc = await createAccount('9811100502', 'TRANSPORTER', 'Suresh Fleet', 'Suresh Roadlines', 'Pune');
    const tr2Acc = await createAccount('9811100503', 'TRANSPORTER', 'Mahesh Carriers', 'Mahesh Carriers Ltd', 'Pune');

    // Approve & register an available truck for tr1Acc
    const vehCreate = await apiReq(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'MH 12 TR 8844',
          category: '32ft Closed Container',
          capacityMt: 18,
          ownerCompanyId: tr1Acc.company.id,
          ownerContactName: 'Suresh Fleet',
          ownerPhone: '9811100502',
          driverName: 'Raju Yadav',
          driverPhone: '9811100509',
          availableCity: 'Pune',
          preferredDest: 'Surat',
          currentLat: 18.5204,
          currentLng: 73.8567,
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(vehCreate.status, 201);
    const vehId = vehCreate.data.id as string;

    // 2. Consignor creates and publishes a load
    const loadCreate = await apiReq(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Pune',
          originAddress: 'Chakan MIDC Phase II, Pune',
          destCity: 'Surat',
          destAddress: 'Hazira Industrial Estate, Surat',
          distanceKm: 410,
          material: 'Auto Components',
          hsn: '8708',
          weightMt: 16,
          vehicleType: '32ft Closed Container',
          budgetPaise: 6200000,
          loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      },
      conAcc.token
    );
    assert.equal(loadCreate.status, 201);
    const loadId = loadCreate.data.id as string;
    const pub = await apiReq(`/loads/${loadId}/publish`, { method: 'POST' }, conAcc.token);
    assert.equal(pub.status, 200);

    // 3. Competing transporter 2 bids first; transporter 1 bids with vehicle + T&C stand
    const bid2 = await apiReq(
      `/loads/${loadId}/bids`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 6600000,
          advancePercent: 20,
          note: 'Competitor quote',
        }),
      },
      tr2Acc.token
    );
    assert.equal(bid2.status, 201);

    const bid1 = await apiReq(
      `/loads/${loadId}/bids`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 6500000,
          advancePercent: 15,
          vehicleId: vehId,
          termsChecklist: ['Tarpaulin & Lashing Included', '24-Hr Free Detention at Gate'],
          note: 'Ready at Chakan gate',
        }),
      },
      tr1Acc.token
    );
    assert.equal(bid1.status, 201);

    // Consignor cannot leak competitor details to tr1 via detail view, and tr1 countering competitor returns 403 while countering own succeeds
    const crossCounter = await apiReq(
      `/bids/${bid2.data.id}/counter`,
      {
        method: 'POST',
        body: JSON.stringify({ amountPaise: 6300000, advancePercent: 15 }),
      },
      tr1Acc.token
    );
    assert.equal(crossCounter.status, 403);

    const tr1Detail = await apiReq(`/loads/${loadId}`, {}, tr1Acc.token);
    assert.equal(tr1Detail.status, 200);
    assert.equal(tr1Detail.data.load.competingOfferCount, 1);
    assert.ok(tr1Detail.data.bids.every((b: any) => b.transporterCompanyId === tr1Acc.company.id));

    // Consignor counters tr1's bid and sends live chat message in tr1's thread
    const conCounter = await apiReq(
      `/bids/${bid1.data.id}/counter`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 6350000,
          advancePercent: 15,
          termsChecklist: ['Toll & Weighbridge Inclusive'],
          note: 'Meet halfway at 63.5k all-inclusive',
        }),
      },
      conAcc.token
    );
    assert.equal(conCounter.status, 201);

    const chatCon = await apiReq(
      `/loads/${loadId}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({
          text: 'Please confirm reporting before 8 AM.',
          transporterCompanyId: tr1Acc.company.id,
        }),
      },
      conAcc.token
    );
    assert.equal(chatCon.status, 201);

    const chatTr1 = await apiReq(
      `/loads/${loadId}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({ text: 'Confirmed, truck MH 12 TR 8844 will report at 7:30 AM.' }),
      },
      tr1Acc.token
    );
    assert.equal(chatTr1.status, 201);

    // tr1 accepts / counters back and consignor accepts
    const tr1AgreeCounter = await apiReq(
      `/bids/${conCounter.data.id}/counter`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 6350000,
          advancePercent: 15,
          vehicleId: vehId,
          termsChecklist: ['Toll & Weighbridge Inclusive', 'GPS Live Tracking Mandatory'],
        }),
      },
      tr1Acc.token
    );
    assert.equal(tr1AgreeCounter.status, 201);

    const acceptRes = await apiReq(`/bids/${tr1AgreeCounter.data.id}/accept`, { method: 'POST' }, conAcc.token);
    assert.equal(acceptRes.status, 201);
    const bookingId = acceptRes.data.booking.id as string;
    assert.equal(acceptRes.data.booking.vehicleId, vehId);

    // Before payment capture, truck is still visible; initiate Razorpay order then capture advance
    const payOrder = await apiReq(`/bookings/${bookingId}/pay`, { method: 'POST' }, conAcc.token);
    assert.equal(payOrder.status, 200);
    assert.ok(payOrder.data.orderId);

    const captureRes = await apiReq(
      `/bookings/${bookingId}/test-capture`,
      { method: 'POST', body: '{}' },
      conAcc.token
    );
    assert.equal(captureRes.status, 200);
    assert.equal(captureRes.data.captured, true);

    const bkDetail = await apiReq(`/bookings/${bookingId}`, {}, conAcc.token);
    assert.equal(bkDetail.status, 200);
    assert.equal(bkDetail.data.booking.advancePaid, true);
    assert.equal(bkDetail.data.load.status, 'BOOKED');
    assert.equal(bkDetail.data.vehicle.isAvailable, false);
    assert.equal(bkDetail.data.vehicle.engagedBookingId, bookingId);

    // Load excluded from marketplace & find-loads search
    const openLoads = await apiReq('/loads', {}, tr2Acc.token);
    assert.ok(!openLoads.data.some((l: any) => l.id === loadId));
    const foundLoads = await apiReq(
      '/transporter/find-loads?originCity=Pune&destCity=Surat&vehicleType=closed',
      {},
      tr2Acc.token
    );
    assert.ok(!foundLoads.data.items.some((i: any) => i.load.id === loadId));

    // Truck excluded from directory & nearby searches, and re-listing blocked with 409
    const dirTrucks = await apiReq('/trucks?city=Pune&dest=Surat', {}, conAcc.token);
    assert.ok(!dirTrucks.data.some((t: any) => t.id === vehId));
    const nearTrucks = await apiReq('/trucks/nearby?originCity=Pune&destCity=Surat', {}, conAcc.token);
    assert.ok(!nearTrucks.data.trucks.some((t: any) => t.id === vehId));

    const relistAttempt = await apiReq(
      `/vehicles/${vehId}/availability`,
      {
        method: 'PATCH',
        body: JSON.stringify({ isAvailable: true, availableCity: 'Pune', preferredDest: 'Surat' }),
      },
      tr1Acc.token
    );
    assert.equal(relistAttempt.status, 409);
  });

  it('tracks consignor search intent and aggregates idle/engaged truck density in Live Load Heatmap', async () => {
    const searchRes = await apiReq(
      '/trucks?city=Nagpur&dest=Hyderabad&vehicleType=closed&minCapacity=18',
      {},
      consignorToken
    );
    assert.equal(searchRes.status, 200);

    const heatRes = await apiReq('/transporter/market-heatmap', {}, transporterToken);
    assert.equal(heatRes.status, 200);
    assert.ok(heatRes.data.totals.searchIntentCount >= 1);
    assert.ok(typeof heatRes.data.totals.idleTrucks === 'number');
    assert.ok(typeof heatRes.data.totals.engagedTrucks === 'number');
    const nagpurCell = (heatRes.data.cities as any[]).find((c) => c.city === 'Nagpur');
    assert.ok(nagpurCell);
    assert.ok(typeof nagpurCell.lat === 'number' && typeof nagpurCell.lng === 'number');
    assert.ok(nagpurCell.searchIntentCount >= 1);
    assert.ok(typeof nagpurCell.positioningAdvice === 'string' && nagpurCell.positioningAdvice.length > 0);
  });

  it('enforces quote expiry timers, releases soft truck holds on expiry, and blocks accepting expired bids with 409', async () => {
    const createAccount = async (phone: string, role: 'CONSIGNOR' | 'TRANSPORTER', name: string, companyName: string) => {
      const otp = await apiReq('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, mode: 'register', role }),
      });
      assert.equal(otp.status, 200);
      const ver = await apiReq('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          code: otp.data.sandboxHint,
          mode: 'register',
          role,
          name,
          companyName,
          city: 'Pune',
        }),
      });
      assert.equal(ver.status, 200);
      return ver.data as { token: string; user: { id: string; companyId: string }; company: { id: string } };
    };

    const con = await createAccount('9877700101', 'CONSIGNOR', 'HoldTest Consignor', 'HoldTest Traders');
    const tr = await createAccount('9877700102', 'TRANSPORTER', 'HoldTest Carrier', 'HoldTest Carriers');

    const vehRes = await apiReq(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'MH 14 HT 4455',
          category: '32ft Closed Container',
          capacityMt: 18,
          ownerCompanyId: tr.company.id,
          ownerContactName: 'HoldTest Carrier',
          ownerPhone: '9877700102',
          driverName: 'Manoj Patil',
          driverPhone: '9877700109',
          availableCity: 'Pune',
          preferredDest: 'Ahmedabad',
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(vehRes.status, 201);
    const vehicleId = vehRes.data.id as string;

    const loadRes = await apiReq(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Pune',
          originAddress: 'Ranjangaon MIDC, Pune',
          destCity: 'Ahmedabad',
          destAddress: 'Sanand Industrial Estate, Ahmedabad',
          distanceKm: 655,
          material: 'Consumer Appliances',
          hsn: '8516',
          weightMt: 15,
          vehicleType: '32ft Closed Container',
          budgetPaise: 7800000,
          loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      },
      con.token
    );
    assert.equal(loadRes.status, 201);
    const loadId = loadRes.data.id as string;
    const loadCode = loadRes.data.code as string;
    assert.equal((await apiReq(`/loads/${loadId}/publish`, { method: 'POST' }, con.token)).status, 200);

    const bidRes = await apiReq(
      `/loads/${loadId}/bids`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 7600000,
          advancePercent: 20,
          vehicleId,
          validityHours: 2,
          holdVehicle: true,
          freeLoadingHours: 36,
          detentionRatePerDayPaise: 350000,
          note: 'Soft-holding truck MH 14 HT 4455 for 2 hours',
        }),
      },
      tr.token
    );
    assert.equal(bidRes.status, 201);
    const bidId = bidRes.data.id as string;
    assert.equal(bidRes.data.validityHours, 2);
    assert.equal(bidRes.data.holdVehicle, true);
    assert.equal(bidRes.data.freeLoadingHours, 36);
    assert.equal(bidRes.data.detentionRatePerDayPaise, 350000);
    assert.ok(bidRes.data.expiresAt);

    // Truck should show heldBidId and heldLoadCode while bid is active
    const vehListBefore = await apiReq('/vehicles', {}, tr.token);
    assert.equal(vehListBefore.status, 200);
    const heldVeh = (vehListBefore.data as any[]).find((v) => v.id === vehicleId);
    assert.ok(heldVeh);
    assert.equal(heldVeh.heldBidId, bidId);
    assert.equal(heldVeh.heldLoadCode, loadCode);
    assert.ok(heldVeh.heldUntil);

    // Move bid expiresAt into the past in the store to simulate TTL expiry
    db.transaction((state) => {
      const b = state.bids.find((item) => item.id === bidId);
      if (b) {
        b.expiresAt = new Date(Date.now() - 120_000).toISOString();
      }
      return true;
    });

    // Fetching load sweeps stale bids -> status EXPIRED
    const loadDetailAfterExpiry = await apiReq(`/loads/${loadId}`, {}, con.token);
    assert.equal(loadDetailAfterExpiry.status, 200);
    const sweptBid = (loadDetailAfterExpiry.data.bids as any[]).find((b) => b.id === bidId);
    assert.ok(sweptBid);
    assert.equal(sweptBid.status, 'EXPIRED');
    assert.ok(sweptBid.expiredAt);

    // Accepting expired bid returns 409 Conflict
    const acceptExpired = await apiReq(`/bids/${bidId}/accept`, { method: 'POST' }, con.token);
    assert.equal(acceptExpired.status, 409);

    // Soft truck hold must be released
    const vehListAfter = await apiReq('/vehicles', {}, tr.token);
    assert.equal(vehListAfter.status, 200);
    const releasedVeh = (vehListAfter.data as any[]).find((v) => v.id === vehicleId);
    assert.ok(releasedVeh);
    assert.equal(releasedVeh.heldBidId, undefined);
    assert.equal(releasedVeh.heldLoadCode, undefined);
  });

  it('supports symmetric 2-way bid acceptance (transporter accepting consignor counteroffer) and carries structured detention clauses into booking & GST PDF invoice', async () => {
    const createAccount = async (phone: string, role: 'CONSIGNOR' | 'TRANSPORTER', name: string, companyName: string) => {
      const otp = await apiReq('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, mode: 'register', role }),
      });
      assert.equal(otp.status, 200);
      const ver = await apiReq('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          code: otp.data.sandboxHint,
          mode: 'register',
          role,
          name,
          companyName,
          city: 'Pune',
        }),
      });
      assert.equal(ver.status, 200);
      return ver.data as { token: string; user: { id: string; companyId: string }; company: { id: string } };
    };

    const con = await createAccount('9877700201', 'CONSIGNOR', 'Symmetric Consignor', 'Symmetric Agro Pvt Ltd');
    const tr = await createAccount('9877700202', 'TRANSPORTER', 'Symmetric Fleet', 'Symmetric Freight Lines');

    const vehRes = await apiReq(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'MH 12 SY 9900',
          category: '32ft Closed Container',
          capacityMt: 18,
          ownerCompanyId: tr.company.id,
          ownerContactName: 'Symmetric Fleet',
          ownerPhone: '9877700202',
          driverName: 'Santosh More',
          driverPhone: '9877700209',
          availableCity: 'Pune',
          preferredDest: 'Bengaluru',
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(vehRes.status, 201);
    const vehicleId = vehRes.data.id as string;

    const loadRes = await apiReq(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Pune',
          originAddress: 'Bhosari MIDC, Pune',
          destCity: 'Bengaluru',
          destAddress: 'Peenya Industrial Area, Bengaluru',
          distanceKm: 840,
          material: 'Precision Machinery',
          hsn: '8479',
          weightMt: 16,
          vehicleType: '32ft Closed Container',
          budgetPaise: 9500000,
          loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      },
      con.token
    );
    assert.equal(loadRes.status, 201);
    const loadId = loadRes.data.id as string;
    assert.equal((await apiReq(`/loads/${loadId}/publish`, { method: 'POST' }, con.token)).status, 200);

    // Transporter places initial bid
    const bidRes = await apiReq(
      `/loads/${loadId}/bids`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 9800000,
          advancePercent: 15,
          vehicleId,
          freeLoadingHours: 24,
          detentionRatePerDayPaise: 250000,
          note: 'Initial offer for Peenya drop',
        }),
      },
      tr.token
    );
    assert.equal(bidRes.status, 201);

    // Consignor counters with higher detention protection & custom terms
    const counterRes = await apiReq(
      `/bids/${bidRes.data.id}/counter`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 9450000,
          advancePercent: 20,
          freeLoadingHours: 36,
          detentionRatePerDayPaise: 400000,
          validityHours: 6,
          termsChecklist: ['Toll & Weighbridge Inclusive', 'GPS Live Tracking Mandatory'],
          note: 'Agreed at 94.5k with 36h free stand and ₹4,000/day detention',
        }),
      },
      con.token
    );
    assert.equal(counterRes.status, 201);
    assert.equal(counterRes.data.proposedByRole, 'CONSIGNOR');
    assert.equal(counterRes.data.freeLoadingHours, 36);
    assert.equal(counterRes.data.detentionRatePerDayPaise, 400000);

    // Transporter directly accepts the Consignor's counteroffer (2-way symmetric close)
    const acceptRes = await apiReq(
      `/bids/${counterRes.data.id}/accept`,
      { method: 'POST', body: JSON.stringify({ conditionsNote: 'Accepted Peenya gate timings & detention slab.' }) },
      tr.token
    );
    assert.equal(acceptRes.status, 201);
    const booking = acceptRes.data.booking;
    assert.equal(booking.agreedPaise, 9450000);
    assert.equal(booking.advancePercent, 20);
    assert.equal(booking.ownerAccepted, true);
    assert.equal(booking.freeLoadingHours, 36);
    assert.equal(booking.detentionRatePerDayPaise, 400000);
    assert.deepEqual(booking.termsChecklist, ['Toll & Weighbridge Inclusive', 'GPS Live Tracking Mandatory']);

    // Capture escrow advance to spawn trip
    const payOrder = await apiReq(`/bookings/${booking.id}/pay`, { method: 'POST' }, con.token);
    assert.equal(payOrder.status, 200);
    const captureRes = await apiReq(`/bookings/${booking.id}/test-capture`, { method: 'POST', body: '{}' }, con.token);
    assert.equal(captureRes.status, 200);

    const bkDetail = await apiReq(`/bookings/${booking.id}`, {}, tr.token);
    assert.equal(bkDetail.status, 200);
    const tripId = bkDetail.data.trip?.id as string;
    assert.ok(tripId);

    // Deliver trip with POD so GST invoice & PDF include structured stand terms
    const deliverRes = await apiReq(
      `/trips/${tripId}/deliver`,
      {
        method: 'POST',
        body: JSON.stringify({ receiverName: 'Peenya Plant Supervisor', podFileKey: 'pod-peenya-9900.pdf' }),
      },
      tr.token
    );
    assert.equal(deliverRes.status, 200);

    const invRes = await apiReq(`/trips/${tripId}/invoice`, {}, con.token);
    assert.equal(invRes.status, 200);
    assert.equal(invRes.data.commercialTerms?.freeLoadingHours, 36);
    assert.equal(invRes.data.commercialTerms?.detentionRatePerDayPaise, 400000);
    assert.deepEqual(invRes.data.commercialTerms?.termsChecklist, [
      'Toll & Weighbridge Inclusive',
      'GPS Live Tracking Mandatory',
    ]);

    const pdfHttpRes = await fetch(`${baseUrl}/api/trips/${tripId}/invoice.pdf`, {
      headers: { Authorization: `Bearer ${con.token}` },
    });
    assert.equal(pdfHttpRes.status, 200);
    assert.equal(pdfHttpRes.headers.get('content-type'), 'application/pdf');
    const pdfBuf = Buffer.from(await pdfHttpRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');
  });

  it('computes AI fairness guardrails on loads and guards /smart-bid-suggestion cleanly without GEMINI_API_KEY', async () => {
    const loadRes = await apiReq(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Pune',
          originAddress: 'Chakan MIDC Phase III, Pune',
          destCity: 'Surat',
          destAddress: 'Sachin GIDC, Surat',
          distanceKm: 410,
          material: 'Industrial Fasteners',
          hsn: '7318',
          weightMt: 18,
          vehicleType: '32ft Closed Container',
          budgetPaise: 5800000,
          loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      },
      consignorToken
    );
    assert.equal(loadRes.status, 201);
    const loadId = loadRes.data.id as string;
    assert.equal((await apiReq(`/loads/${loadId}/publish`, { method: 'POST' }, consignorToken)).status, 200);

    const detail = await apiReq(`/loads/${loadId}`, {}, transporterToken);
    assert.equal(detail.status, 200);
    const fg = detail.data.load.fairnessGuardrail;
    assert.ok(fg);
    assert.ok(fg.floorPaise < fg.fairMidPaise && fg.fairMidPaise < fg.ceilingPaise);
    assert.ok(fg.suggestedWinWinLowPaise <= fg.suggestedWinWinHighPaise);
    assert.ok(typeof fg.dieselRefInrPerLitre === 'number' && fg.dieselRefInrPerLitre > 50);
    assert.ok(typeof fg.loadToTruckRatio === 'number' && fg.loadToTruckRatio >= 0);

    // Without GEMINI_API_KEY, /smart-bid-suggestion returns honest 503 instead of mocking AI
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const aiRes = await apiReq(
        `/loads/${loadId}/smart-bid-suggestion`,
        {
          method: 'POST',
          body: JSON.stringify({
            proposedAmountPaise: 5900000,
            freeLoadingHours: 24,
            detentionRatePerDayPaise: 250000,
          }),
        },
        transporterToken
      );
      assert.equal(aiRes.status, 503);
      assert.match(String(aiRes.data.message || ''), /GEMINI_API_KEY/i);
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }
  });

  it('supports Consignor unassigned load-to-truck matching and interactive 2-way quote/counter cycle (Part A)', async () => {
    const createAccount = async (phone: string, role: 'CONSIGNOR' | 'TRANSPORTER', name: string, companyName: string) => {
      const otp = await apiReq('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, mode: 'register', role }),
      });
      assert.equal(otp.status, 200);
      const ver = await apiReq('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          code: otp.data.sandboxHint,
          mode: 'register',
          role,
          name,
          companyName,
          city: 'Mumbai',
        }),
      });
      assert.equal(ver.status, 200);
      return ver.data as { token: string; user: { id: string; companyId: string }; company: { id: string } };
    };

    const con = await createAccount('9877700301', 'CONSIGNOR', 'Unassigned Load Consignor', 'Kalamboli Steel Mart');
    const tr = await createAccount('9877700302', 'TRANSPORTER', 'Matched Fleet Transporter', 'Sahyadri Freight Co');

    const vehRes = await apiReq(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'MH 46 UA 1122',
          category: '32ft Multi-Axle Open',
          wheelsLabel: '12-Wheeler',
          capacityMt: 25,
          ownerCompanyId: tr.company.id,
          ownerContactName: 'Matched Fleet Transporter',
          ownerPhone: '9877700302',
          driverName: 'Prakash Jadhav',
          driverPhone: '9877700309',
          availableCity: 'Mumbai',
          preferredDest: 'Pune',
          operationalStatus: 'AVAILABLE',
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(vehRes.status, 201);
    const vehicleId = vehRes.data.id as string;

    const loadRes = await apiReq(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Mumbai',
          originAddress: 'Kalamboli Steel Market, Navi Mumbai',
          destCity: 'Pune',
          destAddress: 'Chakan MIDC, Pune',
          distanceKm: 152,
          material: 'HR Coils',
          hsn: '7208',
          weightMt: 20,
          vehicleType: '32ft Multi-Axle Open',
          budgetPaise: 5200000,
          loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      },
      con.token
    );
    assert.equal(loadRes.status, 201);
    const loadId = loadRes.data.id as string;
    assert.equal((await apiReq(`/loads/${loadId}/publish`, { method: 'POST' }, con.token)).status, 200);

    // Unassigned matches must include our newly registered Mumbai->Pune AVAILABLE truck
    const matchesRes = await apiReq<any[]>('/consignor/unassigned-load-matches', {}, con.token);
    assert.equal(matchesRes.status, 200);
    const matchEntry = matchesRes.data.find((m) => m.load.id === loadId);
    assert.ok(matchEntry);
    const matchedTruck = matchEntry.matchedTrucks.find((t: any) => t.id === vehicleId);
    assert.ok(matchedTruck);
    assert.equal(matchedTruck.operationalStatus, 'AVAILABLE');

    // Consignor initiates direct 2-way quote to matched truck
    const quoteRes = await apiReq(
      `/loads/${loadId}/quote-truck`,
      {
        method: 'POST',
        body: JSON.stringify({
          vehicleId,
          amountPaise: 5150000,
          advancePercent: 20,
          freeLoadingHours: 24,
          detentionRatePerDayPaise: 250000,
          validityHours: 6,
          termsChecklist: ['GPS Live Tracking Mandatory'],
          note: 'Kalamboli weighbridge & crane ready at 10 AM.',
        }),
      },
      con.token
    );
    assert.equal(quoteRes.status, 201);
    assert.equal(quoteRes.data.bid.proposedByRole, 'CONSIGNOR');
    assert.equal(quoteRes.data.bid.proposedVehicleId, vehicleId);

    // Transporter counters with updated freight & stand
    const trCounterRes = await apiReq(
      `/bids/${quoteRes.data.bid.id}/counter`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 5300000,
          advancePercent: 25,
          freeLoadingHours: 18,
          detentionRatePerDayPaise: 300000,
          validityHours: 6,
          vehicleId,
          termsChecklist: ['GPS Live Tracking Mandatory', 'Toll & Weighbridge Inclusive'],
          note: 'Countering for Chakan evening unload priority.',
        }),
      },
      tr.token
    );
    assert.equal(trCounterRes.status, 201);
    assert.equal(trCounterRes.data.proposedByRole, 'TRANSPORTER');

    // Unassigned match now surfaces transporter counteroffer ready for Consignor Counter / Accept
    const refreshedMatches = await apiReq<any[]>('/consignor/unassigned-load-matches', {}, con.token);
    assert.equal(refreshedMatches.status, 200);
    const updatedEntry = refreshedMatches.data.find((m) => m.load.id === loadId);
    assert.ok(updatedEntry);
    const updatedTruck = updatedEntry.matchedTrucks.find((t: any) => t.id === vehicleId);
    assert.ok(updatedTruck);
    assert.equal(updatedTruck.existingBidId, trCounterRes.data.id);
    assert.equal(updatedTruck.existingProposedByRole, 'TRANSPORTER');

    // Consignor counters back and transporter accepts
    const conCounterRes = await apiReq(
      `/bids/${trCounterRes.data.id}/counter`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 5225000,
          advancePercent: 20,
          freeLoadingHours: 24,
          detentionRatePerDayPaise: 300000,
          validityHours: 6,
          termsChecklist: ['GPS Live Tracking Mandatory', 'Toll & Weighbridge Inclusive'],
          note: 'Final agreed ₹52,250 all-inclusive.',
        }),
      },
      con.token
    );
    assert.equal(conCounterRes.status, 201);
    assert.equal(conCounterRes.data.proposedByRole, 'CONSIGNOR');

    const trAcceptRes = await apiReq(`/bids/${conCounterRes.data.id}/accept`, { method: 'POST' }, tr.token);
    assert.equal(trAcceptRes.status, 201);
    assert.equal(trAcceptRes.data.booking.agreedPaise, 5225000);
  });

  it('enforces truck operational condition filtering, wheels/axle matching, dual fleet recommendations, and Partner Truck 2-way bidding (Part B)', async () => {
    const createTransporter = async (phone: string, name: string, companyName: string) => {
      const otp = await apiReq('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, mode: 'register', role: 'TRANSPORTER' }),
      });
      assert.equal(otp.status, 200);
      const ver = await apiReq('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          code: otp.data.sandboxHint,
          mode: 'register',
          role: 'TRANSPORTER',
          name,
          companyName,
          city: 'Mumbai',
        }),
      });
      assert.equal(ver.status, 200);
      return ver.data as { token: string; user: { id: string; companyId: string }; company: { id: string } };
    };

    const reqTr = await createTransporter('9877700401', 'Requester Fleet Ops', 'Requester Logistics Pvt Ltd');

    // Register own 12-Wheeler truck on Mumbai -> Pune
    const ownVehRes = await apiReq(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'MH 04 OW 8812',
          category: '32ft Multi-Axle Open',
          wheelsLabel: '12-Wheeler',
          capacityMt: 25,
          ownerCompanyId: reqTr.company.id,
          ownerContactName: 'Requester Fleet Ops',
          ownerPhone: '9877700401',
          driverName: 'Ramesh Shinde',
          driverPhone: '9877700408',
          availableCity: 'Mumbai',
          preferredDest: 'Pune',
          operationalStatus: 'AVAILABLE',
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(ownVehRes.status, 201);
    const ownVehId = ownVehRes.data.id as string;

    // Ensure at least one OPEN Mumbai->Pune 32ft Multi-Axle Open load exists
    const testLoadRes = await apiReq(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Mumbai',
          originAddress: 'Taloja MIDC, Navi Mumbai',
          destCity: 'Pune',
          destAddress: 'Ranjangaon MIDC, Pune',
          distanceKm: 168,
          material: 'MS Structural Steel',
          hsn: '7216',
          weightMt: 20,
          vehicleType: '32ft Multi-Axle Open',
          budgetPaise: 5400000,
          loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      },
      consignorToken
    );
    assert.equal(testLoadRes.status, 201);
    assert.equal((await apiReq(`/loads/${testLoadRes.data.id}/publish`, { method: 'POST' }, consignorToken)).status, 200);

    // Seeded outside partner vehicle `veh-partner-1` (comp-transporter-3, Mumbai -> Pune, 12-Wheeler, AVAILABLE)
    // and `veh-partner-7` (UNDER_REPAIR) must be reflected accurately in find-loads & trucks/nearby.
    const findLoadsInitial = await apiReq<any>(
      '/transporter/find-loads?originCity=Mumbai&destCity=Pune&vehicleType=32ft%20Multi-Axle%20Open&wheels=12-Wheeler&netWeightMt=25',
      {},
      reqTr.token
    );
    assert.equal(findLoadsInitial.status, 200);
    assert.ok(Array.isArray(findLoadsInitial.data.items) && findLoadsInitial.data.items.length >= 1);
    const summary = findLoadsInitial.data.matchedTrucksSummary;
    assert.ok(summary && Array.isArray(summary.ownFleet) && Array.isArray(summary.partnerFleet));
    assert.ok(summary.ownFleet.some((t: any) => t.id === ownVehId && t.isOwnFleet === true));
    assert.ok(summary.partnerFleet.some((t: any) => t.id === 'veh-partner-1' && t.isOwnFleet === false));
    assert.ok(!summary.partnerFleet.some((t: any) => t.id === 'veh-partner-7'));
    assert.ok(summary.underRepairCount >= 1);

    // Every recommended load should also expose both Own Fleet and Outside Partner Fleet options with 12-Wheeler filter
    const firstMatchedLoad = findLoadsInitial.data.items[0];
    assert.ok(Array.isArray(firstMatchedLoad.recommendedTrucks));
    assert.ok(firstMatchedLoad.recommendedTrucks.some((t: any) => t.isOwnFleet === true));
    assert.ok(firstMatchedLoad.recommendedTrucks.some((t: any) => t.isOwnFleet === false));

    // Toggle own vehicle to UNDER_REPAIR -> must be marked unavailable & excluded from trucks/nearby and find-loads
    const repairPatch = await apiReq(
      `/vehicles/${ownVehId}/availability`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          operationalStatus: 'UNDER_REPAIR',
          operationalStatusNote: 'Rear axle differential overhaul at Kalamboli workshop',
        }),
      },
      reqTr.token
    );
    assert.equal(repairPatch.status, 200);
    assert.equal(repairPatch.data.operationalStatus, 'UNDER_REPAIR');
    assert.equal(repairPatch.data.isAvailable, false);

    const nearbyRepair = await apiReq<any>(
      '/trucks/nearby?originCity=Mumbai&destCity=Pune&wheels=12-Wheeler',
      {},
      reqTr.token
    );
    assert.equal(nearbyRepair.status, 200);
    assert.ok(!nearbyRepair.data.trucks.some((t: any) => t.id === ownVehId));
    assert.ok(nearbyRepair.data.trucks.some((t: any) => t.id === 'veh-partner-1'));
    assert.ok(nearbyRepair.data.underRepairCount >= 1);

    // Toggle own vehicle to UNLOADING -> excluded & increments unloadingCount
    const unloadPatch = await apiReq(
      `/vehicles/${ownVehId}/availability`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          operationalStatus: 'UNLOADING',
          operationalStatusNote: 'Unloading steel coils at JNPT berth 3',
        }),
      },
      reqTr.token
    );
    assert.equal(unloadPatch.status, 200);
    assert.equal(unloadPatch.data.operationalStatus, 'UNLOADING');
    assert.equal(unloadPatch.data.isAvailable, false);

    const findWhileUnloading = await apiReq<any>(
      '/transporter/find-loads?originCity=Mumbai&destCity=Pune&vehicleType=32ft%20Multi-Axle%20Open&wheels=12-Wheeler',
      {},
      reqTr.token
    );
    assert.equal(findWhileUnloading.status, 200);
    assert.ok(!findWhileUnloading.data.matchedTrucksSummary.ownFleet.some((t: any) => t.id === ownVehId));
    assert.ok(findWhileUnloading.data.matchedTrucksSummary.unloadingCount >= 1);

    // Restore own vehicle back to AVAILABLE
    const availPatch = await apiReq(
      `/vehicles/${ownVehId}/availability`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          isAvailable: true,
          operationalStatus: 'AVAILABLE',
          operationalStatusNote: 'Ready at Kalamboli',
        }),
      },
      reqTr.token
    );
    assert.equal(availPatch.status, 200);
    assert.equal(availPatch.data.operationalStatus, 'AVAILABLE');
    assert.equal(availPatch.data.isAvailable, true);

    // Partner Truck 2-Way Bidding between reqTr and veh-partner-1 owner (comp-transporter-3, phone 9824488990)
    const partnerOtp = await apiReq('/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ phone: '9824488990' }),
    });
    assert.equal(partnerOtp.status, 200);
    const partnerVer = await apiReq('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ phone: '9824488990', code: partnerOtp.data.sandboxHint }),
    });
    assert.equal(partnerVer.status, 200);
    const partnerOwnerToken = partnerVer.data.token as string;

    // Requesting transporter initiates partner truck bid on veh-partner-1
    const ptBidRes = await apiReq<any>(
      '/partner-truck-bids',
      {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: 'veh-partner-1',
          loadId: firstMatchedLoad.load.id,
          amountPaise: 4850000,
          advancePercent: 20,
          freeLoadingHours: 24,
          detentionRatePerDayPaise: 250000,
          validityHours: 6,
          termsChecklist: ['GPS Live Tracking Mandatory', 'Single-Point Loading'],
          note: 'Need your 12-wheeler for Kalamboli to Chakan dispatch.',
        }),
      },
      reqTr.token
    );
    assert.equal(ptBidRes.status, 201);
    const initialBid = ptBidRes.data.bid;
    assert.equal(initialBid.vehicleId, 'veh-partner-1');
    assert.equal(initialBid.proposedByRole, 'REQUESTER');
    assert.equal(initialBid.status, 'PENDING');

    // Requester cannot self-accept their own pending proposal
    const selfAcceptErr = await apiReq(`/partner-truck-bids/${initialBid.id}/accept`, { method: 'POST' }, reqTr.token);
    assert.equal(selfAcceptErr.status, 400);

    // Thread endpoint exposes active bid and offer event message
    const threadRes = await apiReq<any>(
      `/partner-truck-bids/thread?vehicleId=veh-partner-1&loadId=${encodeURIComponent(firstMatchedLoad.load.id)}`,
      {},
      reqTr.token
    );
    assert.equal(threadRes.status, 200);
    assert.equal(threadRes.data.latestBid?.id, initialBid.id);
    assert.ok(Array.isArray(threadRes.data.messages) && threadRes.data.messages.length >= 1);

    // Partner owner counters with revised rate and terms
    const ownerCounterRes = await apiReq<any>(
      `/partner-truck-bids/${initialBid.id}/counter`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 5050000,
          advancePercent: 25,
          freeLoadingHours: 18,
          detentionRatePerDayPaise: 300000,
          validityHours: 6,
          termsChecklist: ['GPS Live Tracking Mandatory', 'Toll & Weighbridge Inclusive'],
          note: 'Toll inclusive at ₹50,500 with 25% loading advance.',
        }),
      },
      partnerOwnerToken
    );
    assert.equal(ownerCounterRes.status, 201);
    const counterBid = ownerCounterRes.data.bid;
    assert.equal(counterBid.proposedByRole, 'OWNER');
    assert.equal(counterBid.amountPaise, 5050000);

    // Live 2-way chat message in the partner truck thread
    const chatRes = await apiReq<any>(
      `/partner-truck-bids/${counterBid.id}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({ text: 'Vehicle is parked at Panvel Truck Terminal, 20 mins from gate.' }),
      },
      partnerOwnerToken
    );
    assert.equal(chatRes.status, 201);
    assert.equal(chatRes.data.kind, 'CHAT');

    // Requesting transporter accepts partner owner's counteroffer
    const acceptPtRes = await apiReq<any>(
      `/partner-truck-bids/${counterBid.id}/accept`,
      { method: 'POST' },
      reqTr.token
    );
    assert.equal(acceptPtRes.status, 200);
    assert.equal(acceptPtRes.data.bid.status, 'ACCEPTED');
    assert.equal(acceptPtRes.data.bid.amountPaise, 5050000);

    // Both parties see the accepted bid in GET /api/partner-truck-bids
    const reqList = await apiReq<any[]>('/partner-truck-bids', {}, reqTr.token);
    assert.equal(reqList.status, 200);
    assert.ok(reqList.data.some((b) => b.id === counterBid.id && b.status === 'ACCEPTED'));
  });

  it('serves role-scoped trip analytics with range switching, corridor breakdowns, and SLA metrics', async () => {
    const unauth = await apiReq('/analytics/trips');
    assert.equal(unauth.status, 401);

    const adminAll = await apiReq<any>('/analytics/trips?range=all', {}, adminToken);
    assert.equal(adminAll.status, 200);
    assert.equal(adminAll.data.range, 'all');
    assert.ok(typeof adminAll.data.totalAllTimeTrips === 'number' && adminAll.data.totalAllTimeTrips >= 1);
    assert.ok(adminAll.data.summary.totalTrips >= 1);
    assert.ok(adminAll.data.summary.totalFreightPaise >= 0);
    assert.ok(Array.isArray(adminAll.data.corridors));
    assert.ok(Array.isArray(adminAll.data.statusBreakdown) && adminAll.data.statusBreakdown.length === 3);
    assert.ok(Array.isArray(adminAll.data.recentTrips));

    const admin7d = await apiReq<any>('/analytics/trips?range=7d', {}, adminToken);
    assert.equal(admin7d.status, 200);
    assert.equal(admin7d.data.range, '7d');
    assert.ok(admin7d.data.summary.totalTrips <= adminAll.data.totalAllTimeTrips);

    const trAnalytics = await apiReq<any>('/analytics/trips?range=all', {}, transporterToken);
    assert.equal(trAnalytics.status, 200);
    assert.ok(trAnalytics.data.summary.totalTrips <= adminAll.data.summary.totalTrips);

    const conAnalytics = await apiReq<any>('/analytics/trips?range=all', {}, consignorToken);
    assert.equal(conAnalytics.status, 200);
    assert.ok(conAnalytics.data.summary.totalTrips <= adminAll.data.summary.totalTrips);
  });

  it('supports enhanced load filtering (budget, distance, maxWeightMt, bidFilter) and new sort modes on find-loads', async () => {
    const baseline = await apiReq<any>('/transporter/find-loads?sort=highest_per_km', {}, transporterToken);
    assert.equal(baseline.status, 200);
    const items: any[] = baseline.data.items;
    assert.ok(items.length >= 2);

    // Verify highest_per_km ordering
    for (let i = 1; i < items.length; i += 1) {
      const prevRate = items[i - 1].load.distanceKm > 0 ? items[i - 1].load.budgetPaise / items[i - 1].load.distanceKm : 0;
      const curRate = items[i].load.distanceKm > 0 ? items[i].load.budgetPaise / items[i].load.distanceKm : 0;
      assert.ok(prevRate >= curRate - 0.0001);
    }

    // Verify lowest sort ordering
    const lowestRes = await apiReq<any>('/transporter/find-loads?sort=lowest', {}, transporterToken);
    assert.equal(lowestRes.status, 200);
    const lowestItems: any[] = lowestRes.data.items;
    for (let i = 1; i < lowestItems.length; i += 1) {
      assert.ok(lowestItems[i - 1].load.budgetPaise <= lowestItems[i].load.budgetPaise);
    }

    // Verify soonest_loading sort ordering
    const soonestRes = await apiReq<any>('/transporter/find-loads?sort=soonest_loading', {}, transporterToken);
    assert.equal(soonestRes.status, 200);
    const soonItems: any[] = soonestRes.data.items;
    for (let i = 1; i < soonItems.length; i += 1) {
      assert.ok(soonItems[i - 1].load.loadingAt.localeCompare(soonItems[i].load.loadingAt) <= 0);
    }

    // Filter by budget band, distance band, and maxWeightMt
    const sample = items[0].load;
    const bandRes = await apiReq<any>(
      `/transporter/find-loads?minBudgetPaise=${sample.budgetPaise}&maxBudgetPaise=${sample.budgetPaise}&minDistanceKm=${sample.distanceKm}&maxDistanceKm=${sample.distanceKm}&maxWeightMt=${sample.weightMt}`,
      {},
      transporterToken
    );
    assert.equal(bandRes.status, 200);
    assert.ok(bandRes.data.items.some((x: any) => x.load.id === sample.id));
    for (const x of bandRes.data.items) {
      assert.equal(x.load.budgetPaise, sample.budgetPaise);
      assert.equal(x.load.distanceKm, sample.distanceKm);
      assert.ok(x.load.weightMt <= sample.weightMt);
    }

    // Filter by bidFilter=bidded and bidFilter=unbid
    const biddedRes = await apiReq<any>('/transporter/find-loads?bidFilter=bidded', {}, transporterToken);
    assert.equal(biddedRes.status, 200);
    for (const x of biddedRes.data.items) {
      assert.ok(x.load.myLatestBid);
    }

    const unbidRes = await apiReq<any>('/transporter/find-loads?bidFilter=unbid', {}, transporterToken);
    assert.equal(unbidRes.status, 200);
    for (const x of unbidRes.data.items) {
      assert.equal(x.load.myLatestBid, undefined);
    }
  });

  it('onboards a driver with both DL and driver photo documents queued for KYC verification', async () => {
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

    const createRes = await apiReq<any>(
      '/drivers',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Vikram Singh Rathore',
          phone: '9829055441',
          dlNumber: 'RJ1420190088123',
          authorizedClasses: ['TRANS', 'HMV'],
          dlValidUntil: new Date(Date.now() + 400 * 86400000).toISOString().slice(0, 10),
          consentAccepted: true,
          dlDocument: {
            title: 'Sarathi DL · Vikram Singh Rathore',
            fileName: 'vikram-dl.png',
            mimeType: 'image/png',
            previewDataUrl: tinyPngDataUrl,
          },
          driverPhotoDocument: {
            title: 'Driver Photo · Vikram Singh Rathore',
            fileName: 'vikram-photo.png',
            mimeType: 'image/png',
            previewDataUrl: tinyPngDataUrl,
          },
        }),
      },
      transporterToken
    );

    assert.equal(createRes.status, 201);
    const createdDriver = createRes.data;
    assert.equal(createdDriver.name, 'Vikram Singh Rathore');
    assert.equal(createdDriver.status, 'VERIFIED');

    const docsRes = await apiReq<any>('/admin/documents?entityType=DRIVER&q=Vikram&pageSize=20', {}, adminToken);
    assert.equal(docsRes.status, 200);
    const driverDocs: any[] = docsRes.data.items.filter((d: any) => d.driverId === createdDriver.id);
    assert.ok(driverDocs.some((d) => d.type === 'DL' && d.status === 'IN_REVIEW'));
    assert.ok(driverDocs.some((d) => d.type === 'DRIVER_PHOTO' && d.status === 'IN_REVIEW'));
  });

  it('serves role-scoped bid workspace summary & items across consignor and transporter', async () => {
    const unauth = await apiReq<any>('/bids/workspace', {});
    assert.equal(unauth.status, 401);

    const conWs = await apiReq<any>('/bids/workspace', {}, consignorToken);
    assert.equal(conWs.status, 200);
    assert.ok(conWs.data.summary);
    assert.equal(typeof conWs.data.summary.totalCount, 'number');
    assert.equal(typeof conWs.data.summary.actionRequiredCount, 'number');
    assert.ok(Array.isArray(conWs.data.items));
    assert.ok(conWs.data.items.every((i: any) => i.kind === 'LOAD_BID'));

    const trWs = await apiReq<any>('/bids/workspace', {}, transporterToken);
    assert.equal(trWs.status, 200);
    assert.ok(trWs.data.summary);
    assert.equal(typeof trWs.data.summary.activePipelinePaise, 'number');
    assert.ok(Array.isArray(trWs.data.items));
    assert.ok(trWs.data.items.length >= 1);
  });

  it('aggregates smart route history corridors, yield, and backhaul counts (fleet & per-vehicle)', async () => {
    const forbidden = await apiReq<any>('/transporter/route-history', {}, consignorToken);
    assert.equal(forbidden.status, 403);

    const globalRes = await apiReq<any>('/transporter/route-history', {}, transporterToken);
    assert.equal(globalRes.status, 200);
    assert.ok(globalRes.data.summary);
    assert.ok(globalRes.data.summary.totalCorridors >= 1);
    assert.ok(globalRes.data.summary.totalLoggedRuns >= 1);
    assert.ok(Array.isArray(globalRes.data.corridors));
    assert.ok(Array.isArray(globalRes.data.recentRuns));

    const vehRes = await apiReq<any[]>('/vehicles', {}, transporterToken);
    assert.equal(vehRes.status, 200);
    const firstVeh = vehRes.data[0];
    assert.ok(firstVeh?.id);

    const scopedRes = await apiReq<any>(
      `/transporter/route-history?vehicleId=${encodeURIComponent(firstVeh.id)}`,
      {},
      transporterToken
    );
    assert.equal(scopedRes.status, 200);
    assert.ok(Array.isArray(scopedRes.data.corridors));
    for (const run of scopedRes.data.recentRuns) {
      assert.equal(run.vehicleId, firstVeh.id);
    }
  });

  it('persists scanned camera POD image preview on delivered trip and POD document record', async () => {
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

    const tripsRes = await apiReq<any[]>('/trips', {}, transporterToken);
    assert.equal(tripsRes.status, 200);
    const targetTrip = tripsRes.data[0];
    assert.ok(targetTrip?.id);

    const deliverRes = await apiReq<any>(
      `/trips/${targetTrip.id}/deliver`,
      {
        method: 'POST',
        body: JSON.stringify({
          receiverName: 'R. Subramanian (Dock 4)',
          podFileKey: 'pod-camera-scan-dock4.png',
          podMimeType: 'image/png',
          podPreviewDataUrl: tinyPngDataUrl,
        }),
      },
      transporterToken
    );
    assert.equal(deliverRes.status, 200);
    assert.equal(deliverRes.data.podFileKey, 'pod-camera-scan-dock4.png');
    assert.equal(deliverRes.data.podMimeType, 'image/png');
    assert.equal(deliverRes.data.podPreviewDataUrl, tinyPngDataUrl);

    const detailRes = await apiReq<any>(`/trips/${targetTrip.id}`, {}, transporterToken);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.data.trip.podPreviewDataUrl, tinyPngDataUrl);
    const podDoc = detailRes.data.documents.find((d: any) => d.type === 'POD');
    assert.ok(podDoc);
    assert.equal(podDoc.previewDataUrl, tinyPngDataUrl);
    assert.equal(podDoc.mimeType, 'image/png');
  });

  it('matches newly posted loads to available fleet vehicles at their registered source city and filters invalid trucks', async () => {
    const covForbidden = await apiReq<any>('/transporter/fleet-alert-coverage', {}, consignorToken);
    assert.equal(covForbidden.status, 403);

    const testForbidden = await apiReq<any>('/transporter/fleet-alerts/test', { method: 'POST' }, consignorToken);
    assert.equal(testForbidden.status, 403);

    const vehRes = await apiReq<any[]>('/vehicles', {}, transporterToken);
    assert.equal(vehRes.status, 200);
    const targetVeh = vehRes.data.find(
      (v) => v.kyc === 'APPROVED' && !v.engagedBookingId && !v.heldBidId
    );
    assert.ok(targetVeh?.id, 'Expected an approved unheld non-engaged transporter vehicle');

    const availRes = await apiReq<any>(
      `/vehicles/${targetVeh.id}/availability`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          isAvailable: true,
          operationalStatus: 'AVAILABLE',
          availableCity: 'Nagpur',
          preferredDest: 'Any Corridor',
          availableFrom: new Date(Date.now() - 3600_000).toISOString(),
          syncGpsToCity: true,
        }),
      },
      transporterToken
    );
    assert.equal(availRes.status, 200);
    assert.equal(availRes.data.availableCity, 'Nagpur');

    const covRes = await apiReq<any>('/transporter/fleet-alert-coverage', {}, transporterToken);
    assert.equal(covRes.status, 200);
    assert.ok(covRes.data.monitoredSourceCities.includes('Nagpur'));
    const vehCov = covRes.data.items.find((i: any) => i.vehicleId === targetVeh.id);
    assert.equal(vehCov.eligibleForAlerts, true);
    assert.equal(vehCov.registeredSourceCity, 'Nagpur');

    const fitWeight = Math.max(5, Math.min(targetVeh.capacityMt, 14));
    const postMatchRes = await apiReq<any>(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Nagpur',
          destCity: 'Hyderabad',
          material: 'Processed Cotton Bales',
          weightMt: fitWeight,
          vehicleType: targetVeh.category,
          budgetPaise: 3800000,
          publishNow: true,
        }),
      },
      consignorToken
    );
    assert.equal(postMatchRes.status, 201);
    const matchedLoad = postMatchRes.data;

    const notifRes = await apiReq<any>('/notifications', {}, transporterToken);
    assert.equal(notifRes.status, 200);
    const matchNotif = notifRes.data.items.find(
      (n: any) =>
        n.category === 'MATCH' &&
        n.targetUrl === `/loads/${matchedLoad.id}/negotiate`
    );
    assert.ok(matchNotif, 'Expected MATCH notification for fleet vehicle at Nagpur');
    assert.ok(matchNotif.body.includes(targetVeh.regNo));
    assert.ok(matchNotif.body.includes('Nagpur'));

    // Overweight load at same source city should NOT trigger a fleet-availability match
    const overweightRes = await apiReq<any>(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Nagpur',
          destCity: 'Hyderabad',
          material: 'Heavy Turbine Rotor',
          weightMt: targetVeh.capacityMt + 25,
          vehicleType: targetVeh.category,
          budgetPaise: 9500000,
          publishNow: true,
        }),
      },
      consignorToken
    );
    assert.equal(overweightRes.status, 201);
    const notifAfterOverweight = await apiReq<any>('/notifications', {}, transporterToken);
    const falseMatch = notifAfterOverweight.data.items.find(
      (n: any) => n.targetUrl === `/loads/${overweightRes.data.id}/negotiate`
    );
    assert.equal(falseMatch, undefined);

    // Live test fleet push endpoint
    const testFleetRes = await apiReq<any>(
      '/transporter/fleet-alerts/test',
      {
        method: 'POST',
        body: JSON.stringify({ vehicleId: targetVeh.id }),
      },
      transporterToken
    );
    assert.equal(testFleetRes.status, 200);
    assert.equal(testFleetRes.data.ok, true);
    assert.equal(testFleetRes.data.matchedVehicles[0].id, targetVeh.id);
    assert.equal(testFleetRes.data.matchedVehicles[0].registeredSourceCity, 'Nagpur');
  });

  it('links masked Bank/UPI payout accounts and enforces Admin-only commission & collection configuration', async () => {
    const forbiddenConfig = await apiReq<any>(
      '/admin/settlement-config',
      {
        method: 'PUT',
        body: JSON.stringify({ commissionPercent: 5 }),
      },
      consignorToken
    );
    assert.equal(forbiddenConfig.status, 403);

    // Consignor links Bank + UPI refund account
    const rawConsignorAcc = '91827364551234';
    const conPayoutRes = await apiReq<any>(
      '/payout-accounts/me',
      {
        method: 'PUT',
        body: JSON.stringify({
          accountHolderName: 'Bharat Steel Works Pvt. Ltd.',
          preferredMethod: 'BOTH',
          upiId: 'bharatsteel@okaxis',
          bankName: 'HDFC Bank',
          accountNumber: rawConsignorAcc,
          ifsc: 'HDFC0000240',
          whatsappNumber: '9820112233',
          mobileNumber: '9820112233',
        }),
      },
      consignorToken
    );
    assert.equal(conPayoutRes.status, 200);
    assert.equal(conPayoutRes.data.account.upiId, 'bharatsteel@okaxis');
    assert.equal(conPayoutRes.data.account.accountNumberMasked, '••••1234');
    assert.equal(conPayoutRes.data.account.accountNumberLast4, '1234');
    assert.equal(JSON.stringify(conPayoutRes.data).includes(rawConsignorAcc), false);

    // Transporter links Bank + UPI payout account
    const rawTransporterAcc = '5566778899004321';
    const trPayoutRes = await apiReq<any>(
      '/payout-accounts/me',
      {
        method: 'PUT',
        body: JSON.stringify({
          accountHolderName: 'Mahadev Roadways & Fleet',
          preferredMethod: 'BOTH',
          upiId: 'mahadevfleet@ybl',
          bankName: 'ICICI Bank',
          accountNumber: rawTransporterAcc,
          ifsc: 'ICIC0000102',
          whatsappNumber: '9821144556',
          mobileNumber: '9821144556',
        }),
      },
      transporterToken
    );
    assert.equal(trPayoutRes.status, 200);
    assert.equal(trPayoutRes.data.account.accountNumberMasked, '••••4321');
    assert.equal(JSON.stringify(trPayoutRes.data).includes(rawTransporterAcc), false);

    // Admin updates commission rule & Nodal UPI/Bank collection details
    const cfgUpdate = await apiReq<any>(
      '/admin/settlement-config',
      {
        method: 'PUT',
        body: JSON.stringify({
          commissionMode: 'PERCENT',
          commissionPercent: 3,
          commissionApplyBase: 'AGREED_FREIGHT',
          adminCompanyName: 'Golden Wheels Roadlines Nodal Escrow',
          adminUpiId: 'goldenwheels.escrow@icici',
          adminBankName: 'ICICI Bank Nodal',
          adminAccountHolder: 'Golden Wheels Roadlines Pvt. Ltd.',
          adminAccountNumber: '1122334455667788',
          adminIfsc: 'ICIC0000001',
          adminWhatsappPhone: '9811100022',
          adminSupportPhone: '9811100022',
        }),
      },
      adminToken
    );
    assert.equal(cfgUpdate.status, 200);
    assert.equal(cfgUpdate.data.config.commissionPercent, 3);
    assert.equal(cfgUpdate.data.config.adminUpiId, 'goldenwheels.escrow@icici');
    assert.equal(cfgUpdate.data.config.adminAccountMasked, '••••7788');

    // Admin can also inspect & link payout accounts for any company
    const adminListRes = await apiReq<any>('/admin/payout-accounts', {}, adminToken);
    assert.equal(adminListRes.status, 200);
    const conRow = adminListRes.data.items.find((i: any) => i.role === 'CONSIGNOR');
    assert.ok(conRow?.companyId);

    const adminLinkRes = await apiReq<any>(
      `/admin/payout-accounts/${conRow.companyId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          accountHolderName: 'Bharat Steel Treasury',
          preferredMethod: 'BOTH',
          upiId: 'bharattreasury@okhdfcbank',
          bankName: 'HDFC Bank',
          accountNumber: '9988776655449876',
          ifsc: 'HDFC0000240',
          verifiedByAdmin: true,
        }),
      },
      adminToken
    );
    assert.equal(adminLinkRes.status, 200);
    assert.equal(adminLinkRes.data.account.accountNumberMasked, '••••9876');
    assert.equal(adminLinkRes.data.account.verifiedByAdmin, true);
  });

  it('holds advance with Admin Escrow, curates WhatsApp/Driver Gate Pass without rates, and gates release on Factory Loading Challan', async () => {
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

    // 1. Consignor posts load with Factory Loading Point & Consignee Delivery Contact
    const created = await apiReq<any>(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Pune',
          originAddress: 'Chakan MIDC Gate 4, Plot B-19',
          factoryName: 'Bharat Steel Rolling Mill Gate 4',
          destCity: 'Surat',
          destAddress: 'Hazira Industrial Shed 12',
          consigneeName: 'Patel Heavy Fabrication',
          consigneePhone: '9825098765',
          distanceKm: 415,
          material: 'Cold Rolled Steel Coils',
          weightMt: 18,
          vehicleType: '32ft Multi-Axle Open',
          budgetPaise: 6000000,
          publishNow: true,
        }),
      },
      consignorToken
    );
    assert.equal(created.status, 201);
    const loadId = created.data.id;
    assert.equal(created.data.factoryName, 'Bharat Steel Rolling Mill Gate 4');
    assert.equal(created.data.consigneeName, 'Patel Heavy Fabrication');

    // 2. Transporter bids & Consignor accepts
    const bidRes = await apiReq<any>(
      `/loads/${loadId}/bids`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 5800000,
          advancePct: 25,
          note: 'Ready to report at Chakan factory gate',
        }),
      },
      transporterToken
    );
    assert.equal(bidRes.status, 201);

    const acceptRes = await apiReq<any>(`/bids/${bidRes.data.id}/accept`, { method: 'POST' }, consignorToken);
    assert.equal(acceptRes.status, 201);
    const bookingId = acceptRes.data.booking.id as string;

    // 3. Pick an eligible approved vehicle + matching driver and assign
    const vehListRes = await apiReq<any[]>('/vehicles', {}, transporterToken);
    assert.equal(vehListRes.status, 200);
    const veh = vehListRes.data.find(
      (v) => v.kyc === 'APPROVED' && !v.engagedBookingId && !v.heldBidId
    );
    assert.ok(veh?.id, 'Expected available approved vehicle');

    const drvListRes = await apiReq<any[]>('/drivers', {}, transporterToken);
    assert.equal(drvListRes.status, 200);
    const drv = drvListRes.data.find((d) => d.status === 'VERIFIED') ?? drvListRes.data[0];
    assert.ok(drv?.id, 'Expected verified driver');

    const assignRes = await apiReq<any>(
      `/bookings/${bookingId}/assign`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          vehicleId: veh.id,
          driverId: drv.id,
          acceptConditions: true,
        }),
      },
      transporterToken
    );
    assert.equal(assignRes.status, 200);
    assert.ok(assignRes.data.driverPassPath?.startsWith('/driver-pass/'));

    // 4. Consignor pays advance to Admin Nodal Escrow via /pay + /test-capture
    const payRes = await apiReq<any>(`/bookings/${bookingId}/pay`, { method: 'POST' }, consignorToken);
    assert.equal(payRes.status, 200);

    const capRes = await apiReq<any>(
      `/bookings/${bookingId}/test-capture`,
      { method: 'POST', body: JSON.stringify({ method: 'upi' }) },
      consignorToken
    );
    assert.equal(capRes.status, 200);
    assert.equal(capRes.data.captured, true);

    // 5. Verify booking advance is HELD by Admin and WhatsApp dispatches generated
    const bookingAfterPay = await apiReq<any>(`/bookings/${bookingId}`, {}, transporterToken);
    assert.equal(bookingAfterPay.status, 200);
    assert.equal(bookingAfterPay.data.booking.advancePaid, true);
    assert.equal(bookingAfterPay.data.booking.advanceHeldByAdmin, true);
    assert.ok(!bookingAfterPay.data.booking.advanceReleased);
    const waRoles = (bookingAfterPay.data.booking.whatsappDispatches || []).map(
      (w: any) => w.recipientRole
    );
    assert.ok(waRoles.includes('ADMIN'));
    assert.ok(waRoles.includes('TRANSPORTER'));
    assert.ok(waRoles.includes('CONSIGNOR'));
    assert.ok(waRoles.includes('DRIVER'));

    // 6. Admin CANNOT release advance before Factory Loading Challan is uploaded
    const blockedRelease = await apiReq<any>(
      `/bookings/${bookingId}/release-advance`,
      { method: 'POST', body: '{}' },
      adminToken
    );
    assert.equal(blockedRelease.status, 400);

    // 7. Issue / inspect Driver Gate Pass (public token route) — verifies financials are stripped
    const passIssue = await apiReq<any>(
      `/bookings/${bookingId}/driver-pass`,
      { method: 'POST', body: '{}' },
      transporterToken
    );
    assert.equal(passIssue.status, 200);
    const token = passIssue.data.token as string;
    assert.ok(token);

    const badPass = await apiReq<any>('/driver-pass/invalid-tampered-token');
    assert.equal(badPass.status, 404);

    const driverView = await apiReq<any>(`/driver-pass/${token}`);
    assert.equal(driverView.status, 200);
    assert.equal(driverView.data.dossier.viewerRole, 'DRIVER');
    assert.equal(driverView.data.dossier.financials, undefined);
    assert.equal(driverView.data.dossier.route.factoryName, 'Bharat Steel Rolling Mill Gate 4');
    assert.equal(driverView.data.dossier.parties.consignee?.name, 'Patel Heavy Fabrication');

    // 8. Driver checks in at factory loading gate and uploads Factory Loading Challan
    const arrivalRes = await apiReq<any>(`/driver-pass/${token}/loading-arrival`, {
      method: 'POST',
      body: '{}',
    });
    assert.equal(arrivalRes.status, 200);
    assert.ok(arrivalRes.data.reachedLoadingAt);

    const challanRes = await apiReq<any>(`/driver-pass/${token}/challan`, {
      method: 'POST',
      body: JSON.stringify({
        challanNo: 'CH-BSW-9941',
        factoryName: 'Bharat Steel Rolling Mill Gate 4',
        loadedMt: 18,
        fileName: 'factory-challan-9941.png',
        mimeType: 'image/png',
        previewDataUrl: tinyPngDataUrl,
      }),
    });
    assert.equal(challanRes.status, 201);
    assert.equal(challanRes.data.challanNo, 'CH-BSW-9941');

    // 9. Now Admin releases Net Advance (Advance - Commission) to Transporter
    const releaseRes = await apiReq<any>(
      `/bookings/${bookingId}/release-advance`,
      { method: 'POST', body: '{}' },
      adminToken
    );
    assert.equal(releaseRes.status, 200);
    assert.equal(releaseRes.data.booking.advanceReleased, true);
    assert.equal(releaseRes.data.booking.advanceHeldByAdmin, false);
    const expectedNet =
      releaseRes.data.booking.advancePaise - (releaseRes.data.booking.adminCommissionPaise ?? 0);
    assert.equal(releaseRes.data.booking.advanceNetReleasedPaise, expectedNet);

    // Ledger contains FEE & RELEASE entries for this booking
    const adminEscrow = await apiReq<any>('/admin/escrow', {}, adminToken);
    assert.equal(adminEscrow.status, 200);
    const feeEntry = adminEscrow.data.entries.find(
      (e: any) => e.bookingId === bookingId && e.type === 'FEE'
    );
    const relEntry = adminEscrow.data.entries.find(
      (e: any) => e.bookingId === bookingId && e.type === 'RELEASE'
    );
    assert.ok(feeEntry, 'Expected FEE commission entry in escrow ledger');
    assert.ok(relEntry, 'Expected net advance RELEASE entry in escrow ledger');
  });

  it('handles pre-loading truck breakdown cancellation, reopens bidding, and processes 100% Admin Consignor refund', async () => {
    // 1. Publish a fresh load
    const loadRes = await apiReq<any>(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Pune',
          originAddress: 'Ranjangaon Industrial Area',
          factoryName: 'Ranjangaon Auto Stampings',
          destCity: 'Chennai',
          destAddress: 'Sriperumbudur Park',
          distanceKm: 1180,
          material: 'Pressed Auto Panels',
          weightMt: 16,
          vehicleType: '32ft Closed Container',
          budgetPaise: 7200000,
          publishNow: true,
        }),
      },
      consignorToken
    );
    assert.equal(loadRes.status, 201);
    const loadId = loadRes.data.id;

    // 2. Find an available approved truck so we verify breakdown sets it UNDER_REPAIR
    const vehListRes = await apiReq<any[]>('/vehicles', {}, transporterToken);
    assert.equal(vehListRes.status, 200);
    const truck = vehListRes.data.find(
      (v) => v.kyc === 'APPROVED' && !v.engagedBookingId && !v.heldBidId
    );
    assert.ok(truck?.id, 'Expected available approved truck');

    const bidRes = await apiReq<any>(
      `/loads/${loadId}/bids`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: 7000000,
          advancePct: 20,
          vehicleId: truck.id,
          note: 'Reporting for Ranjangaon gate',
        }),
      },
      transporterToken
    );
    assert.equal(bidRes.status, 201);

    const acceptRes = await apiReq<any>(`/bids/${bidRes.data.id}/accept`, { method: 'POST' }, consignorToken);
    assert.equal(acceptRes.status, 201);
    const bookingId = acceptRes.data.booking.id as string;

    // 3. Consignor pays advance into Admin Escrow
    const payRes = await apiReq<any>(`/bookings/${bookingId}/pay`, { method: 'POST' }, consignorToken);
    assert.equal(payRes.status, 200);
    const capRes = await apiReq<any>(
      `/bookings/${bookingId}/test-capture`,
      { method: 'POST', body: JSON.stringify({ method: 'netbanking' }) },
      consignorToken
    );
    assert.equal(capRes.status, 200);

    // 4. Transporter reports truck breakdown before loading -> cancels booking & reopens bidding
    const cancelRes = await apiReq<any>(
      `/bookings/${bookingId}/cancel-pre-loading`,
      {
        method: 'POST',
        body: JSON.stringify({
          reason: 'TRUCK_BREAKDOWN',
          note: 'Clutch plate failure 20km before Ranjangaon factory gate',
        }),
      },
      transporterToken
    );
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.booking.refundStatus, 'REFUND_PENDING');
    assert.equal(cancelRes.data.load.status, 'OPEN');

    // Vehicle marked UNDER_REPAIR & disengaged
    const vehAfter = await apiReq<any[]>('/vehicles', {}, transporterToken);
    const repairedTruck = vehAfter.data.find((v) => v.id === truck.id);
    assert.equal(repairedTruck.operationalStatus, 'UNDER_REPAIR');
    assert.equal(repairedTruck.isAvailable, false);
    assert.equal(repairedTruck.engagedBookingId, undefined);

    // Load is back in open marketplace for fresh bidding
    const openLoads = await apiReq<any[]>('/loads', {}, transporterToken);
    assert.ok(openLoads.data.some((l) => l.id === loadId && l.status === 'OPEN'));

    // 5. Admin issues 100% zero-fee Consignor refund
    const refundRes = await apiReq<any>(
      `/bookings/${bookingId}/refund-advance`,
      { method: 'POST', body: '{}' },
      adminToken
    );
    assert.equal(refundRes.status, 200);
    assert.equal(refundRes.data.booking.refundStatus, 'REFUNDED');
    assert.equal(
      refundRes.data.booking.refundAmountPaise,
      refundRes.data.booking.advancePaise
    );
    assert.equal(refundRes.data.entry.type, 'REFUND');
    assert.equal(refundRes.data.entry.amountPaise, refundRes.data.booking.advancePaise);

    // Cancelled/refunded booking cannot have advance or balance released afterwards
    const blockedAdvanceRelease = await apiReq<any>(
      `/bookings/${bookingId}/release-advance`,
      { method: 'POST', body: '{}' },
      adminToken
    );
    assert.equal(blockedAdvanceRelease.status, 409);

    const blockedBalanceRelease = await apiReq<any>(
      `/bookings/${bookingId}/release`,
      { method: 'POST', body: '{}' },
      adminToken
    );
    assert.equal(blockedBalanceRelease.status, 409);
  });

  it('encrypts GPS provider credentials with AES-256, rejects unconfigured WheelsEye pulls with 422, and verifies HMAC-SHA256 webhooks', async () => {
    // 1. Register an unconfigured WheelsEye provider -> must stay UNCONFIGURED and return 422 on sync (zero fake telemetry)
    const unconfRes = await apiReq<any>(
      '/service-connect/gps/providers',
      {
        method: 'POST',
        body: JSON.stringify({
          providerType: 'WHEELSEYE',
          label: 'Unconfigured WheelsEye Feed',
        }),
      },
      transporterToken
    );
    assert.equal(unconfRes.status, 201);
    assert.equal(unconfRes.data.provider.status, 'UNCONFIGURED');

    const unconfSync = await apiReq<any>(
      `/service-connect/gps/providers/${unconfRes.data.provider.id}/sync`,
      { method: 'POST', body: '{}' },
      transporterToken
    );
    assert.equal(unconfSync.status, 422);
    assert.equal(unconfSync.data.ok, false);
    assert.equal(unconfSync.data.status, 'UNCONFIGURED');

    // 2. Register Webhook Push GPS provider with raw secret -> verify AES-256-GCM encryption & masking
    const rawToken = 'we_live_tok_super_secret_987654';
    const rawWebhookSecret = 'whsec_gwr_test_hmac_998877';
    const regHook = await apiReq<any>(
      '/service-connect/gps/providers',
      {
        method: 'POST',
        body: JSON.stringify({
          providerType: 'WEBHOOK_PUSH',
          label: 'Primary Fleet Webhook Push',
          apiToken: rawToken,
          webhookSecret: rawWebhookSecret,
        }),
      },
      transporterToken
    );
    assert.equal(regHook.status, 201);
    const providerId = regHook.data.provider.id as string;
    assert.equal(regHook.data.provider.status, 'ACTIVE');
    assert.equal(regHook.data.provider.hasToken, true);
    assert.equal(regHook.data.provider.hasWebhookSecret, true);
    assert.equal(JSON.stringify(regHook.data).includes(rawToken), false);
    assert.equal(JSON.stringify(regHook.data).includes(rawWebhookSecret), false);
    assert.equal(regHook.data.provider.encryptedCredentials, undefined);

    const storedCfg = db.read().gpsProviders.find((p) => p.id === providerId);
    assert.ok(storedCfg?.encryptedCredentials);
    assert.equal(JSON.stringify(storedCfg!.encryptedCredentials).includes(rawWebhookSecret), false);

    // 3. Bind an approved transporter truck to externalDeviceId
    const vehList = await apiReq<any[]>('/vehicles', {}, transporterToken);
    assert.equal(vehList.status, 200);
    const veh = vehList.data.find((v) => v.kyc === 'APPROVED');
    assert.ok(veh?.id);

    const bindRes = await apiReq<any>(
      '/service-connect/gps/bindings',
      {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: veh.id,
          providerConfigId: providerId,
          externalDeviceId: 'WE-DEV-TEST-771',
          imei: '356938035643809',
        }),
      },
      transporterToken
    );
    assert.ok([200, 201].includes(bindRes.status));

    const hookPayload = {
      deviceId: 'WE-DEV-TEST-771',
      latitude: 18.7542,
      longitude: 73.4061,
      speed: 56,
      odometer: 184210,
      locationLabel: 'Lonavala Expressway Toll Plaza',
    };

    // 4. Tampered / missing HMAC signature returns 401
    const badSigRes = await apiReq<any>(
      `/service-connect/gps/webhook/${providerId}`,
      {
        method: 'POST',
        headers: { 'x-gwr-signature': 'sha256=deadbeefdeadbeef' },
        body: JSON.stringify(hookPayload),
      }
    );
    assert.equal(badSigRes.status, 401);

    // 5. Valid HMAC-SHA256 signature ingests telemetry & updates truck location
    const rawJson = JSON.stringify(hookPayload);
    const hmacHex = crypto.createHmac('sha256', rawWebhookSecret).update(rawJson).digest('hex');
    const goodHook = await apiReq<any>(
      `/service-connect/gps/webhook/${providerId}`,
      {
        method: 'POST',
        headers: { 'x-gwr-signature': `sha256=${hmacHex}` },
        body: rawJson,
      }
    );
    assert.equal(goodHook.status, 200);
    assert.equal(goodHook.data.accepted, true);
    assert.equal(goodHook.data.ingestedCount, 1);

    const telHist = await apiReq<any>(
      `/service-connect/vehicles/${veh.id}/telemetry`,
      {},
      transporterToken
    );
    assert.equal(telHist.status, 200);
    assert.equal(telHist.data.latestPoint.lat, 18.7542);
    assert.equal(telHist.data.latestPoint.lng, 73.4061);
    assert.equal(telHist.data.latestPoint.locationLabel, 'Lonavala Expressway Toll Plaza');
    assert.equal(telHist.data.vehicle.lastTelemetrySource, 'WEBHOOK_PUSH');
  });

  it('enforces Consignor telemetry isolation (403 unengaged vs 200 active paid booking), workshop KYC + subscription gating, and full repair & warranty lifecycle', async () => {
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

    // 1. Register a clean Transporter + truck + driver and Consignor so isolation tests are deterministic
    const createAcc = async (
      phone: string,
      role: 'CONSIGNOR' | 'TRANSPORTER' | 'SERVICE_PROVIDER',
      name: string,
      companyName: string
    ) => {
      const otp = await apiReq('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, mode: 'register', role }),
      });
      assert.equal(otp.status, 200);
      const ver = await apiReq('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          code: otp.data.sandboxHint,
          mode: 'register',
          role,
          name,
          companyName,
          city: 'Pune',
        }),
      });
      assert.equal(ver.status, 200);
      return ver.data as { token: string; user: { id: string; companyId: string }; company: { id: string } };
    };

    const conAcc = await createAcc('9866001101', 'CONSIGNOR', 'SC Isolation Consignor', 'Apex Auto Forgings');
    const trAcc = await createAcc('9866001102', 'TRANSPORTER', 'SC Isolation Fleet', 'Sahyadri Heavy Haulers');
    const spAcc = await createAcc('9866001103', 'SERVICE_PROVIDER', 'Ramesh Mistry', 'Expressway Heavy Garage');

    const vehCreate = await apiReq<any>(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'MH 14 SC 5501',
          category: '32ft Closed Container',
          capacityMt: 18,
          ownerCompanyId: trAcc.company.id,
          ownerContactName: 'SC Isolation Fleet',
          ownerPhone: '9866001102',
          driverName: 'Ganesh Kale',
          driverPhone: '9866001109',
          availableCity: 'Pune',
          preferredDest: 'Mumbai',
          currentLat: 18.755,
          currentLng: 73.405,
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(vehCreate.status, 201);
    const vehicleId = vehCreate.data.id as string;

    // Seed verified driver under trAcc so Driver Gate Pass can be issued cleanly
    const drvCreate = await apiReq<any>(
      '/drivers',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Ganesh Kale',
          phone: '9866001109',
          dlNumber: 'MH1420160099112',
          dlValidUntil: '2032-12-31',
          authorizedClasses: ['HMV', 'TRANS'],
          consentAccepted: true,
        }),
      },
      trAcc.token
    );
    assert.equal(drvCreate.status, 201);

    // Admin verifies the driver if needed
    if (drvCreate.data.status !== 'VERIFIED') {
      await apiReq(
        `/admin/drivers/${drvCreate.data.id}/verify`,
        { method: 'POST', body: JSON.stringify({ decision: 'VERIFIED' }) },
        adminToken
      );
    }

    // Consignor cannot list fleet telemetry (403) nor access unengaged truck telemetry (403)
    const conFleetForbid = await apiReq<any>('/service-connect/fleet/telemetry', {}, conAcc.token);
    assert.equal(conFleetForbid.status, 403);
    const conUnengagedTel = await apiReq<any>(
      `/service-connect/vehicles/${vehicleId}/telemetry`,
      {},
      conAcc.token
    );
    assert.equal(conUnengagedTel.status, 403);

    // 2. Service Provider onboarding, KYC review & Subscription gating
    const spMeInit = await apiReq<any>('/service-connect/providers/me', {}, spAcc.token);
    assert.equal(spMeInit.status, 200);
    const providerId = spMeInit.data.provider.id as string;
    assert.equal(spMeInit.data.provider.approvalStatus, 'PENDING');
    assert.equal(spMeInit.data.provider.subscriptionActive, false);

    await apiReq<any>(
      '/service-connect/providers/me',
      {
        method: 'PUT',
        body: JSON.stringify({
          businessName: 'Expressway Heavy Garage Khalapur',
          city: 'Khalapur',
          address: 'NH-48 Khalapur Toll Naka, Km 44',
          lat: 18.812,
          lng: 73.285,
          serviceRadiusKm: 120,
          categories: ['GARAGE', 'MECHANIC', 'TYRE_SHOP'],
          is24x7: true,
          gstin: '27AAACR5055K1Z1',
        }),
      },
      spAcc.token
    );

    const spDocRes = await apiReq<any>(
      '/service-connect/providers/me/documents',
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'WORKSHOP_LICENSE',
          title: 'Khalapur Municipal Garage License',
          mimeType: 'image/png',
          previewDataUrl: tinyPngDataUrl,
        }),
      },
      spAcc.token
    );
    assert.equal(spDocRes.status, 201);

    // Before approval & subscription -> excluded from nearby discovery
    const nearbyBefore = await apiReq<any>(
      '/service-connect/providers/nearby?lat=18.755&lng=73.405&radiusKm=100',
      {},
      trAcc.token
    );
    assert.equal(nearbyBefore.status, 200);
    assert.equal(nearbyBefore.data.providers.some((p: any) => p.id === providerId), false);

    // Admin approves KYC WITHOUT trial -> still excluded until subscription paid
    const spApprove = await apiReq<any>(
      `/admin/service-connect/providers/${providerId}/review`,
      { method: 'POST', body: JSON.stringify({ decision: 'APPROVED', grantTrial: false }) },
      adminToken
    );
    assert.equal(spApprove.status, 200);
    const nearbyApprovedUnpaid = await apiReq<any>(
      '/service-connect/providers/nearby?lat=18.755&lng=73.405&radiusKm=100',
      {},
      trAcc.token
    );
    assert.equal(nearbyApprovedUnpaid.data.providers.some((p: any) => p.id === providerId), false);

    // Provider pays PRO subscription checkout + confirm + adds part pricing
    const subCheckout = await apiReq<any>(
      '/service-connect/providers/me/subscription/checkout',
      { method: 'POST', body: JSON.stringify({ planCode: 'PRO' }) },
      spAcc.token
    );
    assert.equal(subCheckout.status, 201);
    const subConfirm = await apiReq<any>(
      '/service-connect/providers/me/subscription/confirm',
      {
        method: 'POST',
        body: JSON.stringify({
          subscriptionId: subCheckout.data.subscription.id,
          razorpayOrderId: subCheckout.data.razorpayOrderId,
          paymentRef: 'pay_sc_test_991122',
        }),
      },
      spAcc.token
    );
    assert.equal(subConfirm.status, 200);
    assert.equal(subConfirm.data.provider.subscriptionActive, true);

    const catRes = await apiReq<any>('/service-connect/catalog', {}, spAcc.token);
    assert.equal(catRes.status, 200);
    const brakeCat = catRes.data.catalog.find((c: any) => c.category === 'BRAKES') || catRes.data.catalog[0];
    assert.ok(brakeCat?.id);

    await apiReq<any>(
      '/service-connect/providers/me/pricing',
      {
        method: 'PUT',
        body: JSON.stringify({
          items: [
            {
              catalogItemId: brakeCat.id,
              unitPricePaise: 420000,
              labourChargePaise: 120000,
              inStock: true,
              stockQty: 6,
              warrantyDays: 180,
            },
          ],
        }),
      },
      spAcc.token
    );

    // Now provider MUST appear in nearby discovery, and disappear when subscription expired by Admin
    const nearbyActive = await apiReq<any>(
      `/service-connect/providers/nearby?lat=18.755&lng=73.405&radiusKm=100&partSku=${encodeURIComponent(brakeCat.sku)}`,
      {},
      trAcc.token
    );
    assert.equal(nearbyActive.data.providers.some((p: any) => p.id === providerId), true);

    await apiReq<any>(
      `/admin/service-connect/providers/${providerId}/subscription`,
      { method: 'POST', body: JSON.stringify({ action: 'EXPIRE' }) },
      adminToken
    );
    const nearbyExpired = await apiReq<any>(
      '/service-connect/providers/nearby?lat=18.755&lng=73.405&radiusKm=100',
      {},
      trAcc.token
    );
    assert.equal(nearbyExpired.data.providers.some((p: any) => p.id === providerId), false);

    // Extend back for repair assignment
    await apiReq<any>(
      `/admin/service-connect/providers/${providerId}/subscription`,
      { method: 'POST', body: JSON.stringify({ action: 'EXTEND', days: 60 }) },
      adminToken
    );

    // 3. Create Consignor booking engaging the vehicle -> verify Consignor now gets 200 telemetry & Driver can file Breakdown SOS
    const loadRes = await apiReq<any>(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Pune',
          originAddress: 'Chakan Auto Hub',
          factoryName: 'Apex Forgings Gate 1',
          destCity: 'Mumbai',
          destAddress: 'JNPT Terminal',
          distanceKm: 155,
          material: 'Auto Gearboxes',
          weightMt: 16,
          vehicleType: '32ft Closed Container',
          budgetPaise: 4500000,
          publishNow: true,
        }),
      },
      conAcc.token
    );
    assert.equal(loadRes.status, 201);
    const bidRes = await apiReq<any>(
      `/loads/${loadRes.data.id}/bids`,
      { method: 'POST', body: JSON.stringify({ amountPaise: 4400000, advancePercent: 20, vehicleId }) },
      trAcc.token
    );
    assert.equal(bidRes.status, 201);
    const acceptRes = await apiReq<any>(`/bids/${bidRes.data.id}/accept`, { method: 'POST' }, conAcc.token);
    assert.equal(acceptRes.status, 201);
    const bookingId = acceptRes.data.booking.id as string;

    await apiReq<any>(
      `/bookings/${bookingId}/assign`,
      {
        method: 'PATCH',
        body: JSON.stringify({ vehicleId, driverId: drvCreate.data.id, acceptConditions: true }),
      },
      trAcc.token
    );
    await apiReq<any>(`/bookings/${bookingId}/pay`, { method: 'POST' }, conAcc.token);
    await apiReq<any>(`/bookings/${bookingId}/test-capture`, { method: 'POST', body: '{}' }, conAcc.token);

    const bkAfterPay = await apiReq<any>(`/bookings/${bookingId}`, {}, conAcc.token);
    const tripId = bkAfterPay.data.trip?.id as string;
    assert.ok(tripId);

    // Engaged truck telemetry is now accessible to Consignor (200)
    const conEngagedTel = await apiReq<any>(
      `/service-connect/vehicles/${vehicleId}/telemetry`,
      {},
      conAcc.token
    );
    assert.equal(conEngagedTel.status, 200);

    // Consignor CANNOT create repair requests directly (403)
    const conRepairForbid = await apiReq<any>(
      '/service-connect/repairs',
      { method: 'POST', body: JSON.stringify({ vehicleId, issueSummary: 'Test' }) },
      conAcc.token
    );
    assert.equal(conRepairForbid.status, 403);

    // Driver files Roadside Breakdown SOS via signed Driver Gate Pass token
    const passRes = await apiReq<any>(`/bookings/${bookingId}/driver-pass`, { method: 'POST', body: '{}' }, trAcc.token);
    const driverToken = passRes.data.token as string;

    const sosRes = await apiReq<any>(
      `/driver-pass/${driverToken}/repair-request`,
      {
        method: 'POST',
        body: JSON.stringify({
          categoryNeeded: 'GARAGE',
          breakdownLocationLabel: 'Lonavala Exit KM 49',
          issueSummary: 'Rear air brake chamber diaphragm rupture',
          lat: 18.756,
          lng: 73.404,
          beforePhotoDataUrls: [tinyPngDataUrl],
        }),
      }
    );
    assert.equal(sosRes.status, 201);
    const repairId = sosRes.data.repair.id as string;

    // Driver Gate Pass shows activeRepair with ZERO pricing exposed
    const driverPassView = await apiReq<any>(`/driver-pass/${driverToken}`);
    assert.equal(driverPassView.status, 200);
    assert.equal(driverPassView.data.activeRepair.id, repairId);
    assert.equal(driverPassView.data.activeRepair.pricingHiddenForRole, true);
    assert.deepEqual(driverPassView.data.activeRepair.estimates, []);

    // Transporter explicitly assigns approved workshop -> workshop accepts -> submits inspection -> submits INITIAL estimate
    const assignSp = await apiReq<any>(
      `/service-connect/repairs/${repairId}/assign`,
      { method: 'POST', body: JSON.stringify({ providerId }) },
      trAcc.token
    );
    assert.equal(assignSp.status, 200);

    const spAccept = await apiReq<any>(
      `/service-connect/repairs/${repairId}/provider-response`,
      { method: 'POST', body: JSON.stringify({ action: 'ACCEPT' }) },
      spAcc.token
    );
    assert.equal(spAccept.status, 200);
    assert.equal(spAccept.data.repair.status, 'INSPECTING');

    const inspRes = await apiReq<any>(
      `/service-connect/repairs/${repairId}/inspection`,
      {
        method: 'POST',
        body: JSON.stringify({
          mechanicName: 'Ramesh Mistry',
          severity: 'CRITICAL',
          findings: 'Air brake chamber cracked & slack adjuster worn out.',
          estimatedCompletionHours: 4,
          odometerKm: 192400,
          photoPreviewDataUrls: [tinyPngDataUrl],
        }),
      },
      spAcc.token
    );
    assert.equal(inspRes.status, 200);

    const initEstRes = await apiReq<any>(
      `/service-connect/repairs/${repairId}/estimates`,
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'INITIAL',
          title: 'Rear Brake Overhaul & Roadside Recovery',
          items: [
            {
              catalogItemId: brakeCat.id,
              sku: brakeCat.sku,
              partName: brakeCat.name,
              itemType: 'PART',
              qty: 1,
              unitPricePaise: 420000,
              labourPaise: 120000,
              gstPercent: 18,
              warrantyDays: 180,
            },
          ],
        }),
      },
      spAcc.token
    );
    assert.equal(initEstRes.status, 201);
    const initEstId = initEstRes.data.estimate.id as string;

    // Privacy & Authorization Matrix checks:
    // - Consignor & Service Provider CANNOT approve estimates (403)
    const spApproveForbid = await apiReq<any>(
      `/service-connect/repairs/${repairId}/estimates/${initEstId}/decision`,
      { method: 'POST', body: JSON.stringify({ decision: 'APPROVE' }) },
      spAcc.token
    );
    assert.equal(spApproveForbid.status, 403);
    const conApproveForbid = await apiReq<any>(
      `/service-connect/repairs/${repairId}/estimates/${initEstId}/decision`,
      { method: 'POST', body: JSON.stringify({ decision: 'APPROVE' }) },
      conAcc.token
    );
    assert.equal(conApproveForbid.status, 403);

    // - Consignor viewing repair, trip, or maintenance logbook gets zero repair pricing / 403
    const conRepairView = await apiReq<any>(`/service-connect/repairs/${repairId}`, {}, conAcc.token);
    assert.equal(conRepairView.status, 200);
    assert.equal(conRepairView.data.repair.pricingHiddenForRole, true);
    assert.deepEqual(conRepairView.data.repair.estimates, []);
    assert.equal(conRepairView.data.repair.invoice, undefined);

    const conTripView = await apiReq<any>(`/trips/${tripId}`, {}, conAcc.token);
    assert.equal(conTripView.status, 200);
    assert.equal(conTripView.data.activeRepair.pricingHiddenForRole, true);
    assert.deepEqual(conTripView.data.activeRepair.estimates, []);

    const conMaintForbid = await apiReq<any>(
      `/service-connect/vehicles/${vehicleId}/maintenance`,
      {},
      conAcc.token
    );
    assert.equal(conMaintForbid.status, 403);
    const conPdfForbid = await apiReq<any>(
      `/service-connect/repairs/${repairId}/invoice.pdf`,
      {},
      conAcc.token
    );
    assert.equal(conPdfForbid.status, 403);

    // Transporter approves initial estimate -> workshop submits ADDITIONAL_EXPENSE -> Transporter approves
    const trApproveInit = await apiReq<any>(
      `/service-connect/repairs/${repairId}/estimates/${initEstId}/decision`,
      { method: 'POST', body: JSON.stringify({ decision: 'APPROVE' }) },
      trAcc.token
    );
    assert.equal(trApproveInit.status, 200);
    assert.equal(trApproveInit.data.repair.status, 'IN_REPAIR');

    const addEstRes = await apiReq<any>(
      `/service-connect/repairs/${repairId}/estimates`,
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'ADDITIONAL_EXPENSE',
          title: 'Copper Air Line Replacement',
          reasonNote: 'Found corroded copper supply pipe during disassembly.',
          items: [
            {
              partName: 'Heavy Air Supply Copper Line Kit',
              itemType: 'PART',
              qty: 1,
              unitPricePaise: 95000,
              labourPaise: 30000,
              gstPercent: 18,
              warrantyDays: 90,
            },
          ],
        }),
      },
      spAcc.token
    );
    assert.equal(addEstRes.status, 201);
    assert.equal(addEstRes.data.repair.status, 'ADDITIONAL_EXPENSE_PENDING');

    const trApproveAdd = await apiReq<any>(
      `/service-connect/repairs/${repairId}/estimates/${addEstRes.data.estimate.id}/decision`,
      { method: 'POST', body: JSON.stringify({ decision: 'APPROVE' }) },
      trAcc.token
    );
    assert.equal(trApproveAdd.status, 200);
    assert.equal(trApproveAdd.data.repair.status, 'IN_REPAIR');

    // Workshop posts progress update + generates GST Tax Invoice -> Transporter pays invoice
    await apiReq<any>(
      `/service-connect/repairs/${repairId}/progress`,
      {
        method: 'POST',
        body: JSON.stringify({
          stage: 'IN_REPAIR',
          note: 'Pressure tested brakes at 8.5 bar; zero leakage.',
          photoPreviewDataUrls: [tinyPngDataUrl],
        }),
      },
      spAcc.token
    );

    const invGen = await apiReq<any>(`/service-connect/repairs/${repairId}/invoice`, { method: 'POST', body: '{}' }, spAcc.token);
    assert.equal(invGen.status, 201);
    assert.equal(invGen.data.invoice.paymentStatus, 'UNPAID');
    assert.ok(invGen.data.invoice.grandTotalPaise > 0);

    // Owner can view printable GST Tax Invoice HTML
    const ownerHtmlInv = await fetch(`${baseUrl}/api/service-connect/repairs/${repairId}/invoice.pdf`, {
      headers: { Authorization: `Bearer ${trAcc.token}` },
    });
    assert.equal(ownerHtmlInv.status, 200);
    assert.match(String(ownerHtmlInv.headers.get('content-type') || ''), /text\/html/);

    // Transporter pays repair invoice -> truck restored, receipt issued, maintenance logbook + part warranty saved
    const payInv = await apiReq<any>(
      `/service-connect/repairs/${repairId}/pay-invoice`,
      { method: 'POST', body: JSON.stringify({ paymentMethod: 'UPI / Nodal Escrow' }) },
      trAcc.token
    );
    assert.equal(payInv.status, 200);
    assert.equal(payInv.data.repair.status, 'COMPLETED');
    assert.equal(payInv.data.invoice.paymentStatus, 'PAID');
    assert.ok(payInv.data.invoice.receiptNumber);

    // Role-curtailed WhatsApp dispatch (Driver message must contain zero ₹ pricing)
    const waRes = await apiReq<any>(
      `/service-connect/repairs/${repairId}/whatsapp-dispatch`,
      { method: 'POST', body: '{}' },
      trAcc.token
    );
    assert.equal(waRes.status, 200);
    assert.ok(waRes.data.messages.owner);
    assert.ok(waRes.data.messages.driver);
    assert.ok(waRes.data.messages.provider);
    assert.ok(waRes.data.messages.admin);
    assert.equal(waRes.data.messages.driver.message.includes('₹'), false);

    // Maintenance logbook & replaced component warranty check
    const maintRes = await apiReq<any>(
      `/service-connect/vehicles/${vehicleId}/maintenance`,
      {},
      trAcc.token
    );
    assert.equal(maintRes.status, 200);
    assert.ok(maintRes.data.maintenanceRecords.some((m: any) => m.repairRequestId === repairId));
    assert.ok(maintRes.data.componentReplacements.some((c: any) => c.repairRequestId === repairId && c.warrantyExpiresAt));

    // Manual preventive service log entry
    const manualMaint = await apiReq<any>(
      `/service-connect/vehicles/${vehicleId}/maintenance`,
      {
        method: 'POST',
        body: JSON.stringify({
          serviceType: 'PREVENTIVE_SERVICE',
          summary: '20,000 km hub greasing & wheel alignment',
          odometerKm: 192600,
          totalCostPaise: 320000,
        }),
      },
      trAcc.token
    );
    assert.equal(manualMaint.status, 201);

    // 4. Service Dispute & Admin Governance Resolution + Audit Trail
    const dispRes = await apiReq<any>(
      `/service-connect/repairs/${repairId}/disputes`,
      {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Labour charge discrepancy on callout line',
          description: 'Requesting Admin review of roadside callout overtime slab.',
        }),
      },
      trAcc.token
    );
    assert.equal(dispRes.status, 201);

    const adminOver = await apiReq<any>('/admin/service-connect/overview', {}, adminToken);
    assert.equal(adminOver.status, 200);
    assert.ok(adminOver.data.summary.openDisputesCount >= 1);
    assert.ok(adminOver.data.auditLogs.some((l: any) => l.action === 'REPAIR_INVOICE_PAID_COMPLETED'));

    const resolveDisp = await apiReq<any>(
      `/admin/service-connect/disputes/${dispRes.data.dispute.id}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({
          resolution: 'Verified callout slab matches PRO tariff; ₹300 goodwill credit issued.',
          refundAmountPaise: 30000,
        }),
      },
      adminToken
    );
    assert.equal(resolveDisp.status, 200);
    assert.equal(resolveDisp.data.dispute.status, 'RESOLVED');
  });

  it('enforces payment + admin KYC gate for Google Maps listing, exposes nearby workshop phone/tyres on truck proximity, and syncs 3-way repair updates cleanly', async () => {
    const createAccount = async (
      phone: string,
      role: 'CONSIGNOR' | 'TRANSPORTER' | 'SERVICE_PROVIDER',
      name: string,
      companyName: string,
      city: string,
      extra: Record<string, unknown> = {}
    ) => {
      const otp = await apiReq('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, mode: 'register', role }),
      });
      assert.equal(otp.status, 200);
      const ver = await apiReq('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          code: otp.data.sandboxHint,
          mode: 'register',
          role,
          name,
          companyName,
          city,
          ...extra,
        }),
      });
      assert.equal(ver.status, 200);
      return ver.data as { token: string; user: { id: string; companyId: string }; company: { id: string } };
    };

    const conAcc = await createAccount('9877001101', 'CONSIGNOR', 'Kalyan Cement Works', 'Kalyan Cement Pvt Ltd', 'Thane');
    const trAcc = await createAccount('9877001102', 'TRANSPORTER', 'Sahyadri Carriers', 'Sahyadri Roadlines', 'Thane');
    const spAcc = await createAccount(
      '9877001103',
      'SERVICE_PROVIDER',
      'Ganesh Owner',
      'Shri Ganesh Highway Tyres & Spares Test',
      'Thane',
      {
        categories: ['GARAGE', 'TYRE_SHOP', 'PARTS_SUPPLIER'],
        lat: 19.276,
        lng: 73.045,
        serviceRadiusKm: 75,
        address: 'NH-3 Mankoli Naka, Bhiwandi, Thane',
      }
    );

    const meBefore = await apiReq<any>('/service-connect/providers/me', {}, spAcc.token);
    assert.equal(meBefore.status, 200);
    const providerId = meBefore.data.provider.id as string;
    assert.equal(meBefore.data.provider.mapListed, false);

    // 1. Workshop pays subscription FIRST while Admin KYC is still PENDING -> MUST stay hidden from Google Maps!
    const chk = await apiReq<any>(
      '/service-connect/providers/me/subscription/checkout',
      { method: 'POST', body: JSON.stringify({ planCode: 'BASIC' }) },
      spAcc.token
    );
    assert.equal(chk.status, 201);
    const conf = await apiReq<any>(
      '/service-connect/providers/me/subscription/confirm',
      {
        method: 'POST',
        body: JSON.stringify({
          subscriptionId: chk.data.subscription.id,
          razorpayOrderId: chk.data.razorpayOrderId,
          paymentRef: 'pay_gate_test_001',
        }),
      },
      spAcc.token
    );
    assert.equal(conf.status, 200);
    assert.equal(conf.data.provider.paymentCompleted, true);
    assert.equal(conf.data.provider.kycApproved, false);
    assert.equal(conf.data.provider.mapListed, false);

    const nearbyPaidPendingKyc = await apiReq<any>(
      '/service-connect/providers/nearby?lat=19.27&lng=73.04&radiusKm=50',
      {},
      trAcc.token
    );
    assert.equal(nearbyPaidPendingKyc.data.providers.some((p: any) => p.id === providerId), false);

    // Passing trucks endpoint must be empty while hidden from Google Maps
    const passingHidden = await apiReq<any>('/service-connect/fleet/passing-trucks', {}, spAcc.token);
    assert.equal(passingHidden.status, 200);
    assert.deepEqual(passingHidden.data.trucks, []);

    // Add tyre stock while pending KYC
    const catRes = await apiReq<any>('/service-connect/catalog', {}, spAcc.token);
    const tyreSku = catRes.data.catalog.find((c: any) => c.category === 'TYRES_WHEELS') || catRes.data.catalog[0];
    await apiReq<any>(
      '/service-connect/providers/me/pricing',
      {
        method: 'PUT',
        body: JSON.stringify({
          items: [
            {
              catalogItemId: tyreSku.id,
              unitPricePaise: 2450000,
              labourChargePaise: 60000,
              inStock: true,
              stockQty: 12,
              warrantyDays: 365,
            },
          ],
        }),
      },
      spAcc.token
    );

    // 2. Admin approves KYC -> BOTH Paid + KYC Approved now true -> workshop goes LIVE on Google Maps
    const approveRes = await apiReq<any>(
      `/admin/service-connect/providers/${providerId}/review`,
      { method: 'POST', body: JSON.stringify({ decision: 'APPROVED', grantTrial: false }) },
      adminToken
    );
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.data.provider.mapListed, true);

    const nearbyAfterApprove = await apiReq<any>(
      '/service-connect/providers/nearby?lat=19.27&lng=73.04&radiusKm=50',
      {},
      trAcc.token
    );
    const listedEntry = nearbyAfterApprove.data.providers.find((p: any) => p.id === providerId);
    assert.ok(listedEntry);
    assert.equal(listedEntry.mapListed, true);
    assert.ok(listedEntry.inStockCount >= 1);

    // 3. Create Truck, Driver & Engaged Trip passing near Bhiwandi (19.280, 73.050)
    const vehCreate = await apiReq<any>(
      '/vehicles',
      {
        method: 'POST',
        body: JSON.stringify({
          regNo: 'MH 04 GR 5511',
          category: '32ft Closed Container',
          capacityMt: 18,
          ownerCompanyId: trAcc.company.id,
          ownerContactName: 'Sahyadri Carriers',
          ownerPhone: '9877001102',
          driverName: 'Manoj Chauhan',
          driverPhone: '9877001109',
          availableCity: 'Thane',
          preferredDest: 'Pune',
          currentLat: 19.28,
          currentLng: 73.05,
          approveNow: true,
          listAvailable: true,
          verifyWithParivahan: false,
        }),
      },
      adminToken
    );
    assert.equal(vehCreate.status, 201);
    const vehicleId = vehCreate.data.id as string;

    const drvCreate = await apiReq<any>(
      '/drivers',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Manoj Chauhan',
          phone: '9877001109',
          dlNumber: 'MH0420160099111',
          dlClasses: ['TRANS', 'HMV'],
          consentAccepted: true,
          transporterCompanyId: trAcc.company.id,
        }),
      },
      adminToken
    );
    assert.equal(drvCreate.status, 201);

    const loadRes = await apiReq<any>(
      '/loads',
      {
        method: 'POST',
        body: JSON.stringify({
          originCity: 'Thane',
          originAddress: 'Bhiwandi Industrial Corridor',
          factoryName: 'Kalyan Cement Bagging Plant',
          destCity: 'Pune',
          destAddress: 'Chakan Logistics Hub',
          distanceKm: 150,
          material: 'Cement Bags',
          weightMt: 16,
          vehicleType: '32ft Closed Container',
          budgetPaise: 3600000,
          publishNow: true,
        }),
      },
      conAcc.token
    );
    assert.equal(loadRes.status, 201);

    const bidRes = await apiReq<any>(
      `/loads/${loadRes.data.id}/bids`,
      { method: 'POST', body: JSON.stringify({ amountPaise: 3500000, advancePercent: 20, vehicleId }) },
      trAcc.token
    );
    const acceptRes = await apiReq<any>(`/bids/${bidRes.data.id}/accept`, { method: 'POST' }, conAcc.token);
    const bookingId = acceptRes.data.booking.id as string;

    await apiReq<any>(
      `/bookings/${bookingId}/assign`,
      { method: 'PATCH', body: JSON.stringify({ vehicleId, driverId: drvCreate.data.id, acceptConditions: true }) },
      trAcc.token
    );
    await apiReq<any>(`/bookings/${bookingId}/pay`, { method: 'POST' }, conAcc.token);
    await apiReq<any>(`/bookings/${bookingId}/test-capture`, { method: 'POST', body: '{}' }, conAcc.token);
    const bkRes = await apiReq<any>(`/bookings/${bookingId}`, {}, conAcc.token);
    const tripId = bkRes.data.trip.id as string;

    // Push live GPS telemetry ping near Bhiwandi workshop -> verify proximity detection + passing truck visibility
    const telRes = await apiReq<any>(
      `/service-connect/vehicles/${vehicleId}/telemetry`,
      {
        method: 'POST',
        body: JSON.stringify({
          lat: 19.281,
          lng: 73.049,
          locationLabel: 'NH-3 Mankoli Bridge, Bhiwandi',
          speedKmph: 42,
        }),
      },
      trAcc.token
    );
    assert.equal(telRes.status, 201);
    assert.ok(Array.isArray(telRes.data.nearbyWorkshops));
    const nearMatch = telRes.data.nearbyWorkshops.find((w: any) => w.id === providerId);
    assert.ok(nearMatch);
    assert.equal(nearMatch.phone, '+919877001103');
    assert.ok(nearMatch.inStockParts.some((s: string) => s.includes(tyreSku.name)));

    // Workshop now sees the passing truck on its map radar
    const passingLive = await apiReq<any>('/service-connect/fleet/passing-trucks', {}, spAcc.token);
    assert.equal(passingLive.status, 200);
    assert.ok(passingLive.data.trucks.some((t: any) => t.vehicleId === vehicleId));

    // Trip endpoint & Driver Gate Pass both surface nearbyWorkshops with workshop phone & stock
    const tripView = await apiReq<any>(`/trips/${tripId}`, {}, trAcc.token);
    assert.equal(tripView.status, 200);
    assert.ok(tripView.data.nearbyWorkshops.some((w: any) => w.id === providerId && w.phone === '+919877001103'));

    const passCreate = await apiReq<any>(`/bookings/${bookingId}/driver-pass`, { method: 'POST', body: '{}' }, trAcc.token);
    const driverToken = passCreate.data.token as string;
    const drvView = await apiReq<any>(`/driver-pass/${driverToken}`);
    assert.equal(drvView.status, 200);
    assert.ok(drvView.data.nearbyWorkshops.some((w: any) => w.id === providerId && w.phone === '+919877001103'));

    // 4. 3-way synchronization: Driver initiates tyre SOS to this specific workshop -> Workshop accepts & logs progress -> Consignor notified with zero ₹
    const sosRes = await apiReq<any>(
      `/driver-pass/${driverToken}/repair-request`,
      {
        method: 'POST',
        body: JSON.stringify({
          categoryNeeded: 'TYRE_SHOP',
          providerId,
          breakdownLocationLabel: 'NH-3 Mankoli Naka',
          issueSummary: 'Rear outer radial tyre sidewall cut — needs 295/80R22.5 replacement',
          lat: 19.281,
          lng: 73.049,
        }),
      }
    );
    assert.equal(sosRes.status, 201);
    const repairId = sosRes.data.repair.id as string;
    assert.equal(sosRes.data.repair.providerId, providerId);

    const accJob = await apiReq<any>(
      `/service-connect/repairs/${repairId}/provider-response`,
      { method: 'POST', body: JSON.stringify({ action: 'ACCEPT' }) },
      spAcc.token
    );
    assert.equal(accJob.status, 200);
    assert.equal(accJob.data.repair.status, 'INSPECTING');

    const progJob = await apiReq<any>(
      `/service-connect/repairs/${repairId}/progress`,
      {
        method: 'POST',
        body: JSON.stringify({
          stage: 'IN_REPAIR',
          note: 'Mounted new radial tyre ₹24,500 & balanced wheel hub.',
        }),
      },
      spAcc.token
    );
    assert.equal(progJob.status, 200);

    // Consignor sees synchronized progress timeline on Trip screen without any ₹ cost leakage
    const conTripSync = await apiReq<any>(`/trips/${tripId}`, {}, conAcc.token);
    assert.equal(conTripSync.status, 200);
    assert.equal(conTripSync.data.activeRepair.status, 'IN_REPAIR');
    assert.equal(conTripSync.data.activeRepair.pricingHiddenForRole, true);
    assert.equal(
      conTripSync.data.activeRepair.progressUpdates.some((u: any) => u.note.includes('₹')),
      false
    );

    // Consignor notifications contain synchronized repair milestone alert with zero ₹ figures
    const conNotifs = await apiReq<any>('/notifications', {}, conAcc.token);
    const repairNotifs = (conNotifs.data.items as any[]).filter((n) => n.category === 'SERVICE');
    assert.ok(repairNotifs.length >= 2);
    assert.equal(repairNotifs.some((n) => `${n.title} ${n.body}`.includes('₹')), false);

    // Driver Gate Pass also reflects IN_REPAIR & workshop phone
    const drvSync = await apiReq<any>(`/driver-pass/${driverToken}`);
    assert.equal(drvSync.status, 200);
    assert.equal(drvSync.data.activeRepair.status, 'IN_REPAIR');
    assert.equal(drvSync.data.activeRepair.providerPhone, '+919877001103');
  });
});



