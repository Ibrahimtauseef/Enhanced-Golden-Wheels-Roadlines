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
});
