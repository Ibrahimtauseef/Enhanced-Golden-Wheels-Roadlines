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
});
