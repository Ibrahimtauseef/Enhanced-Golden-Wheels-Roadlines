import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseState, Vehicle, VehicleClassCode } from './types';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = process.env.GW_DB_FILE
  ? path.resolve(process.env.GW_DB_FILE)
  : path.join(DATA_DIR, 'gw-db.json');

function daysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function hoursAgo(hours: number): string {
  const d = new Date();
  d.setHours(d.getHours() - hours);
  return d.toISOString();
}

function hoursFromNow(hours: number): string {
  const d = new Date(Date.now() + hours * 3600000);
  return d.toISOString();
}

function inferRequiredClass(category: string, capacityMt: number): VehicleClassCode {
  const cat = category.toLowerCase();
  if (
    cat.includes('trailer') ||
    cat.includes('puller') ||
    cat.includes('low-bed') ||
    cat.includes('high-bed') ||
    capacityMt >= 40
  ) {
    return 'TRAILER';
  }
  if (
    capacityMt >= 18 ||
    cat.includes('32ft') ||
    cat.includes('multi-axle') ||
    cat.includes('10-wheeler') ||
    cat.includes('12-wheeler') ||
    cat.includes('14-wheeler') ||
    cat.includes('16-wheeler') ||
    cat.includes('18-wheeler') ||
    cat.includes('dumper') ||
    cat.includes('hyva') ||
    cat.includes('bulker')
  ) {
    return 'HMV';
  }
  return 'TRANS';
}

const CORRIDOR_PAIRS = [
  { city: 'Pune', dest: 'Mumbai', rate: 4600000, lat: 18.534, lng: 73.841, label: 'Chakan MIDC Gate 2, Pune' },
  { city: 'Mumbai', dest: 'Ahmedabad', rate: 7200000, lat: 19.062, lng: 72.904, label: 'Taloja / Chembur Freight Yard, Mumbai' },
  { city: 'Ahmedabad', dest: 'Delhi', rate: 12100000, lat: 23.011, lng: 72.548, label: 'Sanand Ring Road Transport Nagar, Ahmedabad' },
  { city: 'Chennai', dest: 'Bengaluru', rate: 5300000, lat: 13.067, lng: 80.232, label: 'Sriperumbudur Highway Hub, Chennai' },
  { city: 'Bengaluru', dest: 'Hyderabad', rate: 6800000, lat: 12.996, lng: 77.562, label: 'Peenya Freight Terminal, Bengaluru' },
  { city: 'Surat', dest: 'Pune', rate: 5800000, lat: 21.158, lng: 72.812, label: 'Hazira Logistics Park, Surat' },
];

function createSeedState(): DatabaseState {
  const batchVehicles: Vehicle[] = [];
  for (let i = 1; i <= 38; i++) {
    const num = String(1000 + i).slice(-4);
    const category = i % 2 === 0 ? '32ft Multi-Axle Open' : '32ft Closed Container';
    const capacityMt = i % 2 === 0 ? 25 : 18;
    const pair = CORRIDOR_PAIRS[i % CORRIDOR_PAIRS.length];
    const isAvail = i <= 10;
    const opStatus = isAvail
      ? 'AVAILABLE'
      : i % 3 === 1
      ? 'UNLOADING'
      : i % 3 === 2
      ? 'UNDER_REPAIR'
      : 'MAINTENANCE';
    const opNote =
      opStatus === 'UNLOADING'
        ? 'Unloading cargo at destination dock — ETA ready in 3 hrs'
        : opStatus === 'UNDER_REPAIR'
        ? 'Brake & axle repair underway at workshop'
        : opStatus === 'MAINTENANCE'
        ? 'Scheduled periodic maintenance check'
        : undefined;
    const latOffset = ((i % 5) - 2) * 0.014;
    const lngOffset = (((i * 3) % 5) - 2) * 0.014;
    batchVehicles.push({
      id: `veh-batch-${i}`,
      regNo: `MH 14 CV ${num}`,
      category,
      capacityMt,
      ownerId: 'comp-transporter-1',
      ownerName: 'Mahadev Roadways & Fleet',
      ownerContactName: 'Vikram Singh Rathore',
      ownerPhone: '+919821144556',
      kyc: 'APPROVED',
      vahanStatus: 'MATCHED',
      vahanOwnerName: 'Mahadev Roadways & Fleet',
      vahanConsentAt: hoursAgo(96),
      vahanCheckedAt: hoursAgo(95),
      vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
      parivahanSyncStatus: 'SYNCED',
      parivahanLastSyncedAt: hoursAgo(12),
      morthDriverSyncStatus: 'SYNCED',
      morthLastSyncedAt: hoursAgo(12),
      requiredDriverClass: inferRequiredClass(category, capacityMt),
      chassisNo: `MAT448204P1G${num}`,
      chassisStatus: 'VERIFIED',
      permitUntil: daysFromNow(140 + i),
      batchId: 'GW-BATCH-2026-11',
      driverId: i % 2 === 0 ? 'drv-1' : 'drv-2',
      driverName: `Rajesh Kumar #${i}`,
      driverPhone: `+9198220${String(10000 + i).slice(-5)}`,
      isAvailable: isAvail,
      operationalStatus: opStatus,
      operationalStatusNote: opNote,
      availableCity: pair.city,
      preferredDest: pair.dest,
      availableFrom: daysFromNow(i % 4),
      indicativeRatePaise: pair.rate + (i % 3) * 150000,
      currentLat: Number((pair.lat + latOffset).toFixed(4)),
      currentLng: Number((pair.lng + lngOffset).toFixed(4)),
      currentLocationLabel: pair.label,
      gpsUpdatedAt: hoursAgo(1 + (i % 4)),
      createdAt: hoursAgo(96),
    });
  }

  return {
    users: [
      {
        id: 'user-consignor-1',
        phone: '+919820011223',
        name: 'Arjun Deshmukh',
        role: 'CONSIGNOR',
        companyId: 'comp-consignor-1',
        createdAt: hoursAgo(240),
      },
      {
        id: 'user-transporter-1',
        phone: '+919821144556',
        name: 'Vikram Singh Rathore',
        role: 'TRANSPORTER',
        companyId: 'comp-transporter-1',
        createdAt: hoursAgo(240),
      },
      {
        id: 'user-transporter-2',
        phone: '+919823377889',
        name: 'Suresh Patel',
        role: 'TRANSPORTER',
        companyId: 'comp-transporter-2',
        createdAt: hoursAgo(200),
      },
      {
        id: 'user-transporter-3',
        phone: '+919824488990',
        name: 'Rohan Kulkarni',
        role: 'TRANSPORTER',
        companyId: 'comp-transporter-3',
        createdAt: hoursAgo(210),
      },
      {
        id: 'user-admin-1',
        phone: '+919810099001',
        name: 'Meera Krishnan',
        role: 'ADMIN',
        companyId: 'comp-admin-1',
        createdAt: hoursAgo(300),
      },
    ],
    companies: [
      {
        id: 'comp-consignor-1',
        name: 'Bharat Steel Works Pvt. Ltd.',
        gstin: '27AABCB4821M1Z5',
        pan: 'AABCB4821M',
        city: 'Mumbai',
        kyc: 'APPROVED',
        rating: 4.9,
        reviewCount: 14,
        createdAt: hoursAgo(240),
      },
      {
        id: 'comp-transporter-1',
        name: 'Mahadev Roadways & Fleet',
        gstin: '27AADCM9104K1Z2',
        pan: 'AADCM9104K',
        city: 'Pune',
        kyc: 'APPROVED',
        rating: 4.8,
        reviewCount: 27,
        createdAt: hoursAgo(240),
      },
      {
        id: 'comp-transporter-2',
        name: 'Vardhman Heavy Logistics',
        gstin: '24AAACV7712H1Z8',
        pan: 'AAACV7712H',
        city: 'Ahmedabad',
        kyc: 'IN_REVIEW',
        rating: 4.6,
        reviewCount: 9,
        entityMismatchNote: 'GSTIN trade name "Vardhman Heavy Transport LLP" differs slightly from bank account title.',
        createdAt: hoursAgo(200),
      },
      {
        id: 'comp-transporter-3',
        name: 'Sahyadri Express Carriers',
        gstin: '27AAACS6640L1Z3',
        pan: 'AAACS6640L',
        city: 'Pune',
        primaryOriginCity: 'Mumbai',
        primaryDestCity: 'Pune',
        kyc: 'APPROVED',
        rating: 4.7,
        reviewCount: 19,
        createdAt: hoursAgo(210),
      },
      {
        id: 'comp-admin-1',
        name: 'Golden Wheels Governance',
        gstin: '27AAACG0001A1Z9',
        pan: 'AAACG0001A',
        city: 'Mumbai',
        kyc: 'APPROVED',
        rating: 5.0,
        reviewCount: 0,
        createdAt: hoursAgo(300),
      },
    ],
    drivers: [
      {
        id: 'drv-1',
        name: 'Ramesh Yadav',
        phone: '+919822011220',
        dlNumberNormalized: 'MH1220160048192',
        dlNumberMasked: 'MH12••••8192',
        companyId: 'comp-transporter-1',
        companyName: 'Mahadev Roadways & Fleet',
        authorizedClasses: ['TRANS', 'HMV', 'TRAILER'],
        dlValidUntil: daysFromNow(720),
        status: 'VERIFIED',
        rating: 4.9,
        reviewCount: 18,
        consentAccepted: true,
        consentAt: hoursAgo(180),
        checkedAt: hoursAgo(179),
        sourceLabel: 'Sarathi Parivahan DL Registry (Sandbox)',
        createdAt: hoursAgo(200),
      },
      {
        id: 'drv-2',
        name: 'Harpreet Gill',
        phone: '+919822033441',
        dlNumberNormalized: 'PB1020180071204',
        dlNumberMasked: 'PB10••••1204',
        companyId: 'comp-transporter-1',
        companyName: 'Mahadev Roadways & Fleet',
        authorizedClasses: ['TRANS', 'HMV'],
        dlValidUntil: daysFromNow(490),
        status: 'VERIFIED',
        rating: 4.7,
        reviewCount: 11,
        consentAccepted: true,
        consentAt: hoursAgo(160),
        checkedAt: hoursAgo(159),
        sourceLabel: 'Sarathi Parivahan DL Registry (Sandbox)',
        createdAt: hoursAgo(180),
      },
      {
        id: 'drv-3',
        name: 'Prakash Gowda',
        phone: '+919845055442',
        dlNumberNormalized: 'KA0120190029183',
        dlNumberMasked: 'KA01••••9183',
        companyId: 'comp-transporter-1',
        companyName: 'Mahadev Roadways & Fleet',
        authorizedClasses: ['TRANS'],
        dlValidUntil: daysFromNow(310),
        status: 'VERIFIED',
        rating: 4.8,
        reviewCount: 9,
        consentAccepted: true,
        consentAt: hoursAgo(120),
        checkedAt: hoursAgo(119),
        sourceLabel: 'Sarathi Parivahan DL Registry (Sandbox)',
        createdAt: hoursAgo(140),
      },
      {
        id: 'drv-4',
        name: 'Mahesh Solanki',
        phone: '+919825099881',
        dlNumberNormalized: 'GJ0120150099412',
        dlNumberMasked: 'GJ01••••9412',
        companyId: 'comp-transporter-1',
        companyName: 'Mahadev Roadways & Fleet',
        authorizedClasses: ['TRANS', 'HMV'],
        dlValidUntil: daysFromNow(365),
        status: 'MANUAL_REVIEW',
        consentAccepted: true,
        consentAt: hoursAgo(30),
        checkedAt: hoursAgo(29),
        sourceLabel: 'Sarathi Parivahan DL Registry (Sandbox)',
        reviewNote: 'Middle name initial variance between Aadhaar KYC and Sarathi DL record.',
        createdAt: hoursAgo(35),
      },
      {
        id: 'drv-5',
        name: 'Karthik Rajan',
        phone: '+919840077661',
        dlNumberNormalized: 'TN0920140055301',
        dlNumberMasked: 'TN09••••5301',
        companyId: 'comp-transporter-1',
        companyName: 'Mahadev Roadways & Fleet',
        authorizedClasses: ['LMV', 'TRANS'],
        dlValidUntil: daysFromNow(-12),
        status: 'EXPIRED',
        consentAccepted: true,
        consentAt: hoursAgo(18),
        checkedAt: hoursAgo(17),
        sourceLabel: 'Sarathi Parivahan DL Registry (Sandbox)',
        reviewNote: 'Transport endorsement validity expired 12 days ago. Renewal receipt required.',
        createdAt: hoursAgo(24),
      },
      {
        id: 'drv-6',
        name: 'Imran Qureshi',
        phone: '+919823066712',
        dlNumberNormalized: 'MH4320200033814',
        dlNumberMasked: 'MH43••••3814',
        companyId: 'comp-transporter-1',
        companyName: 'Mahadev Roadways & Fleet',
        authorizedClasses: [],
        dlValidUntil: daysFromNow(300),
        status: 'CONSENT_REQUIRED',
        consentAccepted: false,
        createdAt: hoursAgo(8),
      },
      {
        id: 'drv-7',
        name: 'Santosh Pawar',
        phone: '+919824411220',
        dlNumberNormalized: 'MH0420170044912',
        dlNumberMasked: 'MH04••••4912',
        companyId: 'comp-transporter-3',
        companyName: 'Sahyadri Express Carriers',
        authorizedClasses: ['TRANS', 'HMV', 'TRAILER'],
        dlValidUntil: daysFromNow(540),
        status: 'VERIFIED',
        rating: 4.8,
        reviewCount: 15,
        consentAccepted: true,
        consentAt: hoursAgo(120),
        checkedAt: hoursAgo(119),
        sourceLabel: 'Sarathi Parivahan DL Registry (Sandbox)',
        createdAt: hoursAgo(150),
      },
    ],
    vehicles: [
      {
        id: 'veh-1',
        regNo: 'MH 12 PQ 2101',
        category: '32ft Multi-Axle Open',
        capacityMt: 25,
        ownerId: 'comp-transporter-1',
        ownerName: 'Mahadev Roadways & Fleet',
        ownerContactName: 'Vikram Singh Rathore',
        ownerPhone: '+919821144556',
        kyc: 'APPROVED',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Mahadev Roadways & Fleet',
        vahanConsentAt: hoursAgo(180),
        vahanCheckedAt: hoursAgo(179),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(6),
        morthDriverSyncStatus: 'SYNCED',
        morthLastSyncedAt: hoursAgo(6),
        requiredDriverClass: 'HMV',
        chassisNo: 'MAT448204N2H19284',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(220),
        batchId: 'GW-BATCH-2026-11',
        driverId: 'drv-1',
        driverName: 'Ramesh Yadav',
        driverPhone: '+919822011220',
        isAvailable: true,
        operationalStatus: 'AVAILABLE',
        availableCity: 'Mumbai',
        preferredDest: 'Pune',
        availableFrom: daysFromNow(0),
        indicativeRatePaise: 4750000,
        currentLat: 19.0621,
        currentLng: 72.9052,
        currentLocationLabel: 'Chembur Freight Corridor, Mumbai (3.4 km from hub)',
        gpsUpdatedAt: hoursAgo(1),
        createdAt: hoursAgo(180),
      },
      {
        id: 'veh-2',
        regNo: 'MH 43 BP 7721',
        category: '22ft Container Close',
        capacityMt: 16,
        ownerId: 'comp-transporter-1',
        ownerName: 'Mahadev Roadways & Fleet',
        ownerContactName: 'Vikram Singh Rathore',
        ownerPhone: '+919821144556',
        kyc: 'APPROVED',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Mahadev Roadways & Fleet',
        vahanConsentAt: hoursAgo(170),
        vahanCheckedAt: hoursAgo(169),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(8),
        morthDriverSyncStatus: 'SYNCED',
        morthLastSyncedAt: hoursAgo(8),
        requiredDriverClass: 'TRANS',
        chassisNo: 'MEC2141CGP048219',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(18),
        batchId: 'GW-BATCH-2026-11',
        driverId: 'drv-2',
        driverName: 'Harpreet Gill',
        driverPhone: '+919822033441',
        isAvailable: true,
        operationalStatus: 'AVAILABLE',
        availableCity: 'Chennai',
        preferredDest: 'Bengaluru',
        availableFrom: daysFromNow(1),
        indicativeRatePaise: 5400000,
        currentLat: 13.0672,
        currentLng: 80.2321,
        currentLocationLabel: 'Poonamallee High Road, Chennai (4.5 km from hub)',
        gpsUpdatedAt: hoursAgo(2),
        createdAt: hoursAgo(170),
      },
      {
        id: 'veh-3',
        regNo: 'GJ 01 KT 8842',
        category: '32ft Flatbed Trailer',
        capacityMt: 28,
        ownerId: 'comp-transporter-1',
        ownerName: 'Mahadev Roadways & Fleet',
        ownerContactName: 'Vikram Singh Rathore',
        ownerPhone: '+919821144556',
        kyc: 'IN_REVIEW',
        vahanStatus: 'NAME_MISMATCH',
        vahanOwnerName: 'Mahadev Road Carriers (HUF)',
        vahanConsentAt: hoursAgo(39),
        vahanCheckedAt: hoursAgo(38),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'MISMATCH',
        parivahanLastSyncedAt: hoursAgo(38),
        morthDriverSyncStatus: 'PENDING',
        requiredDriverClass: 'TRAILER',
        chassisNo: 'MAT512098K3J40217',
        chassisStatus: 'PENDING',
        permitUntil: daysFromNow(14),
        batchId: 'GW-BATCH-2026-11',
        driverId: 'drv-4',
        driverName: 'Mahesh Solanki',
        driverPhone: '+919825099881',
        isAvailable: false,
        operationalStatus: 'MAINTENANCE',
        operationalStatusNote: 'Pending Vahan RC entity alignment & periodic inspection',
        availableCity: 'Ahmedabad',
        preferredDest: 'Mumbai',
        availableFrom: daysFromNow(2),
        indicativeRatePaise: 7800000,
        currentLat: 23.0041,
        currentLng: 72.5215,
        currentLocationLabel: 'Sarkhej Highway Yard, Ahmedabad',
        gpsUpdatedAt: hoursAgo(5),
        createdAt: hoursAgo(40),
      },
      {
        id: 'veh-4',
        regNo: 'TN 09 CB 4510',
        category: '20ft Taurus Open',
        capacityMt: 18,
        ownerId: 'comp-transporter-1',
        ownerName: 'Mahadev Roadways & Fleet',
        ownerContactName: 'Vikram Singh Rathore',
        ownerPhone: '+919821144556',
        kyc: 'PENDING',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Mahadev Roadways & Fleet',
        vahanConsentAt: hoursAgo(26),
        vahanCheckedAt: hoursAgo(25),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(25),
        morthDriverSyncStatus: 'EXPIRED',
        requiredDriverClass: 'HMV',
        chassisNo: 'MB1KACHD8PEX11042',
        chassisStatus: 'RERUB_REQUESTED',
        chassisNote: '8th and 9th characters obscured by rust glare. Re-rub on clean paper with 2B pencil.',
        permitUntil: daysFromNow(95),
        driverId: 'drv-5',
        driverName: 'Karthik Rajan',
        driverPhone: '+919840077661',
        isAvailable: false,
        operationalStatus: 'UNDER_REPAIR',
        operationalStatusNote: 'Suspension repair & chassis re-rub pending at Chennai yard',
        availableCity: 'Chennai',
        preferredDest: 'Hyderabad',
        availableFrom: daysFromNow(3),
        indicativeRatePaise: 6200000,
        currentLat: 13.0412,
        currentLng: 80.1945,
        currentLocationLabel: 'Porur Bypass Terminal, Chennai',
        gpsUpdatedAt: hoursAgo(7),
        createdAt: hoursAgo(26),
      },
      {
        id: 'veh-5',
        regNo: 'KA 01 AG 9012',
        category: '20ft Taurus Open',
        capacityMt: 16,
        ownerId: 'comp-transporter-1',
        ownerName: 'Mahadev Roadways & Fleet',
        ownerContactName: 'Vikram Singh Rathore',
        ownerPhone: '+919821144556',
        kyc: 'APPROVED',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Mahadev Roadways & Fleet',
        vahanConsentAt: hoursAgo(120),
        vahanCheckedAt: hoursAgo(119),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(12),
        morthDriverSyncStatus: 'SYNCED',
        morthLastSyncedAt: hoursAgo(12),
        requiredDriverClass: 'TRANS',
        chassisNo: 'MAT381022L1A77401',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(185),
        batchId: 'GW-BATCH-2026-11',
        driverId: 'drv-3',
        driverName: 'Prakash Gowda',
        driverPhone: '+919845055442',
        isAvailable: false,
        operationalStatus: 'IN_TRANSIT',
        operationalStatusNote: 'Engaged on booking BK-2026-0188 (Pune → Bengaluru)',
        availableCity: 'Bengaluru',
        preferredDest: 'Pune',
        availableFrom: daysFromNow(2),
        indicativeRatePaise: 8900000,
        currentLat: 12.9942,
        currentLng: 77.5418,
        currentLocationLabel: 'Yeshwanthpur Truck Yard, Bengaluru (6.2 km from hub)',
        gpsUpdatedAt: hoursAgo(2),
        engagedBookingId: 'bk-2',
        engagedBookingCode: 'BK-2026-0188',
        engagedLoadId: 'load-4',
        engagedLoadCode: 'GW-2026-00421',
        engagedRoute: 'Pune → Bengaluru',
        engagedAt: hoursAgo(28),
        createdAt: hoursAgo(120),
      },
      {
        id: 'veh-6',
        regNo: 'MH 14 TR 5509',
        category: '32ft Multi-Axle Open',
        capacityMt: 25,
        ownerId: 'comp-transporter-1',
        ownerName: 'Mahadev Roadways & Fleet',
        ownerContactName: 'Vikram Singh Rathore',
        ownerPhone: '+919821144556',
        kyc: 'IN_REVIEW',
        vahanStatus: 'PENDING_CHECK',
        vahanOwnerName: 'Mahadev Roadways & Fleet',
        parivahanSyncStatus: 'PENDING',
        morthDriverSyncStatus: 'PENDING',
        requiredDriverClass: 'HMV',
        chassisNo: 'MAT448204R5T55092',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(210),
        driverId: 'drv-6',
        driverName: 'Imran Qureshi',
        driverPhone: '+919823066712',
        isAvailable: false,
        operationalStatus: 'UNLOADING',
        operationalStatusNote: 'Unloading steel coils at Bhosari MIDC',
        availableCity: 'Pune',
        preferredDest: 'Mumbai',
        availableFrom: daysFromNow(1),
        indicativeRatePaise: 4650000,
        currentLat: 18.545,
        currentLng: 73.812,
        currentLocationLabel: 'Bhosari MIDC Parking, Pune',
        gpsUpdatedAt: hoursAgo(4),
        createdAt: hoursAgo(10),
      },
      {
        id: 'veh-partner-1',
        regNo: 'MH 04 DK 9102',
        category: '12-Wheeler Open / Dala Body (25 Ton Passing)',
        capacityMt: 25,
        ownerId: 'comp-transporter-3',
        ownerName: 'Sahyadri Express Carriers',
        ownerContactName: 'Rohan Kulkarni',
        ownerPhone: '+919824488990',
        kyc: 'APPROVED',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Sahyadri Express Carriers',
        vahanConsentAt: hoursAgo(140),
        vahanCheckedAt: hoursAgo(139),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(5),
        morthDriverSyncStatus: 'SYNCED',
        morthLastSyncedAt: hoursAgo(5),
        requiredDriverClass: 'HMV',
        chassisNo: 'MAT448209P8K91021',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(260),
        driverId: 'drv-7',
        driverName: 'Santosh Pawar',
        driverPhone: '+919824411220',
        isAvailable: true,
        operationalStatus: 'AVAILABLE',
        availableCity: 'Mumbai',
        preferredDest: 'Pune',
        availableFrom: daysFromNow(0),
        indicativeRatePaise: 4950000,
        currentLat: 19.058,
        currentLng: 72.901,
        currentLocationLabel: 'Kalamboli Steel Yard, Mumbai (4.1 km from hub)',
        gpsUpdatedAt: hoursAgo(1),
        createdAt: hoursAgo(140),
      },
      {
        id: 'veh-partner-2',
        regNo: 'MH 12 RT 6420',
        category: '32ft Multi-Axle Open',
        capacityMt: 25,
        ownerId: 'comp-transporter-3',
        ownerName: 'Sahyadri Express Carriers',
        ownerContactName: 'Rohan Kulkarni',
        ownerPhone: '+919824488990',
        kyc: 'APPROVED',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Sahyadri Express Carriers',
        vahanConsentAt: hoursAgo(130),
        vahanCheckedAt: hoursAgo(129),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(6),
        morthDriverSyncStatus: 'SYNCED',
        morthLastSyncedAt: hoursAgo(6),
        requiredDriverClass: 'HMV',
        chassisNo: 'MAT448209P8K64202',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(210),
        driverId: 'drv-7',
        driverName: 'Santosh Pawar',
        driverPhone: '+919824411220',
        isAvailable: true,
        operationalStatus: 'AVAILABLE',
        availableCity: 'Pune',
        preferredDest: 'Mumbai',
        availableFrom: daysFromNow(0),
        indicativeRatePaise: 4550000,
        currentLat: 18.758,
        currentLng: 73.854,
        currentLocationLabel: 'Chakan MIDC Phase II, Pune',
        gpsUpdatedAt: hoursAgo(1),
        createdAt: hoursAgo(130),
      },
      {
        id: 'veh-partner-3',
        regNo: 'GJ 05 BX 3318',
        category: '32ft MXL Multi-Axle Closed Container (18 Ton Passing)',
        capacityMt: 18,
        ownerId: 'comp-transporter-3',
        ownerName: 'Sahyadri Express Carriers',
        ownerContactName: 'Rohan Kulkarni',
        ownerPhone: '+919824488990',
        kyc: 'APPROVED',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Sahyadri Express Carriers',
        vahanConsentAt: hoursAgo(110),
        vahanCheckedAt: hoursAgo(109),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(4),
        morthDriverSyncStatus: 'SYNCED',
        morthLastSyncedAt: hoursAgo(4),
        requiredDriverClass: 'HMV',
        chassisNo: 'MEC2141CGP033181',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(190),
        driverId: 'drv-7',
        driverName: 'Santosh Pawar',
        driverPhone: '+919824411220',
        isAvailable: true,
        operationalStatus: 'AVAILABLE',
        availableCity: 'Surat',
        preferredDest: 'Hyderabad',
        availableFrom: daysFromNow(0),
        indicativeRatePaise: 7850000,
        currentLat: 21.158,
        currentLng: 72.812,
        currentLocationLabel: 'Hazira Freight Park, Surat',
        gpsUpdatedAt: hoursAgo(2),
        createdAt: hoursAgo(110),
      },
      {
        id: 'veh-partner-4',
        regNo: 'GJ 01 AZ 7741',
        category: '32ft Closed Container',
        capacityMt: 18,
        ownerId: 'comp-transporter-3',
        ownerName: 'Sahyadri Express Carriers',
        ownerContactName: 'Rohan Kulkarni',
        ownerPhone: '+919824488990',
        kyc: 'APPROVED',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Sahyadri Express Carriers',
        vahanConsentAt: hoursAgo(100),
        vahanCheckedAt: hoursAgo(99),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(3),
        morthDriverSyncStatus: 'SYNCED',
        morthLastSyncedAt: hoursAgo(3),
        requiredDriverClass: 'HMV',
        chassisNo: 'MEC2141CGP077411',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(240),
        driverId: 'drv-7',
        driverName: 'Santosh Pawar',
        driverPhone: '+919824411220',
        isAvailable: true,
        operationalStatus: 'AVAILABLE',
        availableCity: 'Ahmedabad',
        preferredDest: 'Delhi',
        availableFrom: daysFromNow(0),
        indicativeRatePaise: 11850000,
        currentLat: 23.011,
        currentLng: 72.548,
        currentLocationLabel: 'Sanand GIDC Gate 3, Ahmedabad',
        gpsUpdatedAt: hoursAgo(1),
        createdAt: hoursAgo(100),
      },
      {
        id: 'veh-partner-5',
        regNo: 'TN 02 KL 5590',
        category: '22ft Closed Container (16 Ton Passing)',
        capacityMt: 16,
        ownerId: 'comp-transporter-3',
        ownerName: 'Sahyadri Express Carriers',
        ownerContactName: 'Rohan Kulkarni',
        ownerPhone: '+919824488990',
        kyc: 'APPROVED',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Sahyadri Express Carriers',
        vahanConsentAt: hoursAgo(95),
        vahanCheckedAt: hoursAgo(94),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(5),
        morthDriverSyncStatus: 'SYNCED',
        morthLastSyncedAt: hoursAgo(5),
        requiredDriverClass: 'TRANS',
        chassisNo: 'MEC2141CGP055901',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(220),
        driverId: 'drv-7',
        driverName: 'Santosh Pawar',
        driverPhone: '+919824411220',
        isAvailable: true,
        operationalStatus: 'AVAILABLE',
        availableCity: 'Chennai',
        preferredDest: 'Bengaluru',
        availableFrom: daysFromNow(0),
        indicativeRatePaise: 5250000,
        currentLat: 13.067,
        currentLng: 80.232,
        currentLocationLabel: 'Sriperumbudur Freight Yard, Chennai',
        gpsUpdatedAt: hoursAgo(1),
        createdAt: hoursAgo(95),
      },
      {
        id: 'veh-partner-6',
        regNo: 'KA 05 MN 8123',
        category: '14-Wheeler Open / Dala Body (30 Ton Passing)',
        capacityMt: 30,
        ownerId: 'comp-transporter-3',
        ownerName: 'Sahyadri Express Carriers',
        ownerContactName: 'Rohan Kulkarni',
        ownerPhone: '+919824488990',
        kyc: 'APPROVED',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Sahyadri Express Carriers',
        vahanConsentAt: hoursAgo(90),
        vahanCheckedAt: hoursAgo(89),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(4),
        morthDriverSyncStatus: 'SYNCED',
        morthLastSyncedAt: hoursAgo(4),
        requiredDriverClass: 'HMV',
        chassisNo: 'MAT448209P8K81236',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(230),
        driverId: 'drv-7',
        driverName: 'Santosh Pawar',
        driverPhone: '+919824411220',
        isAvailable: true,
        operationalStatus: 'AVAILABLE',
        availableCity: 'Bengaluru',
        preferredDest: 'Hyderabad',
        availableFrom: daysFromNow(0),
        indicativeRatePaise: 6750000,
        currentLat: 12.996,
        currentLng: 77.562,
        currentLocationLabel: 'Peenya Logistics Hub, Bengaluru',
        gpsUpdatedAt: hoursAgo(2),
        createdAt: hoursAgo(90),
      },
      {
        id: 'veh-partner-7',
        regNo: 'MH 04 DK 9199',
        category: '10-Wheeler Open / Dala Body (19 Ton Passing)',
        capacityMt: 19,
        ownerId: 'comp-transporter-3',
        ownerName: 'Sahyadri Express Carriers',
        ownerContactName: 'Rohan Kulkarni',
        ownerPhone: '+919824488990',
        kyc: 'APPROVED',
        vahanStatus: 'MATCHED',
        vahanOwnerName: 'Sahyadri Express Carriers',
        vahanConsentAt: hoursAgo(88),
        vahanCheckedAt: hoursAgo(87),
        vahanSource: 'Parivahan Vahan 4.0 Sandbox Registry',
        parivahanSyncStatus: 'SYNCED',
        parivahanLastSyncedAt: hoursAgo(6),
        morthDriverSyncStatus: 'SYNCED',
        morthLastSyncedAt: hoursAgo(6),
        requiredDriverClass: 'HMV',
        chassisNo: 'MAT448209P8K91997',
        chassisStatus: 'VERIFIED',
        permitUntil: daysFromNow(200),
        driverId: 'drv-7',
        driverName: 'Santosh Pawar',
        driverPhone: '+919824411220',
        isAvailable: false,
        operationalStatus: 'UNDER_REPAIR',
        operationalStatusNote: 'Clutch plate overhaul underway at Kalamboli workshop',
        availableCity: 'Mumbai',
        preferredDest: 'Pune',
        availableFrom: daysFromNow(2),
        indicativeRatePaise: 4600000,
        currentLat: 19.048,
        currentLng: 72.921,
        currentLocationLabel: 'Kalamboli Workshop Bay 4, Mumbai',
        gpsUpdatedAt: hoursAgo(3),
        createdAt: hoursAgo(88),
      },
      ...batchVehicles,
    ],
    documents: [
      {
        id: 'doc-1',
        type: 'RC',
        title: 'Registration Certificate (Form 23)',
        fileKey: 'rc-mh12pq2101.pdf',
        vehicleId: 'veh-1',
        status: 'APPROVED',
        uploadedAt: hoursAgo(180),
      },
      {
        id: 'doc-2',
        type: 'PERMIT',
        title: 'National Permit (Form 47)',
        fileKey: 'np-mh43bp7721.pdf',
        vehicleId: 'veh-2',
        status: 'APPROVED',
        uploadedAt: hoursAgo(160),
      },
      {
        id: 'doc-3',
        type: 'RC',
        title: 'Registration Certificate — Name Variance',
        fileKey: 'rc-gj01kt8842.pdf',
        vehicleId: 'veh-3',
        status: 'IN_REVIEW',
        reviewNote: 'Vahan shows "Mahadev Road Carriers (HUF)" vs account "Mahadev Roadways & Fleet".',
        uploadedAt: hoursAgo(38),
      },
      {
        id: 'doc-4',
        type: 'INSURANCE',
        title: 'Commercial Goods Carrier Policy',
        fileKey: 'ins-gj01kt8842.pdf',
        vehicleId: 'veh-3',
        companyId: 'comp-transporter-1',
        expiresAt: daysFromNow(6),
        status: 'APPROVED',
        uploadedAt: hoursAgo(38),
      },
      {
        id: 'doc-5',
        type: 'PUC',
        title: 'Emission PUC Certificate',
        fileKey: 'puc-gj01kt8842.pdf',
        vehicleId: 'veh-3',
        status: 'APPROVED',
        uploadedAt: hoursAgo(38),
      },
      {
        id: 'doc-6',
        type: 'CHASSIS_RUB',
        title: 'Chassis Pencil-Rub Impression',
        fileKey: 'chassis-gj01kt8842.jpg',
        vehicleId: 'veh-3',
        status: 'IN_REVIEW',
        uploadedAt: hoursAgo(20),
      },
      {
        id: 'doc-7',
        type: 'CHASSIS_RUB',
        title: 'Chassis Pencil-Rub Impression (Attempt 1)',
        fileKey: 'chassis-tn09cb4510.jpg',
        vehicleId: 'veh-4',
        status: 'REJECTED',
        reviewNote: '8th and 9th characters obscured by rust glare. Re-rub requested.',
        uploadedAt: hoursAgo(22),
      },
      {
        id: 'doc-8',
        type: 'POD',
        title: 'Signed Consignee Proof of Delivery',
        fileKey: 'pod-bk-2026-0184.pdf',
        tripId: 'trip-2',
        status: 'APPROVED',
        uploadedAt: hoursAgo(8),
      },
      {
        id: 'doc-9',
        type: 'GST',
        title: 'GST Registration & Bank Mandate',
        fileKey: 'gst-vardhman.pdf',
        companyId: 'comp-transporter-2',
        status: 'IN_REVIEW',
        reviewNote: 'Trade name mismatch pending verification officer sign-off.',
        uploadedAt: hoursAgo(12),
      },
      {
        id: 'doc-10',
        type: 'DL',
        title: 'Sarathi Driving Licence (Form 6) — Mahesh Solanki',
        fileKey: 'dl-gj01-mahesh-solanki.pdf',
        driverId: 'drv-4',
        companyId: 'comp-transporter-1',
        status: 'IN_REVIEW',
        reviewNote: 'Middle name initial variance between Aadhaar KYC and Sarathi DL record.',
        uploadedAt: hoursAgo(28),
      },
      {
        id: 'doc-11',
        type: 'DL',
        title: 'Sarathi DL Renewal Receipt — Karthik Rajan',
        fileKey: 'dl-renewal-tn09-karthik.pdf',
        driverId: 'drv-5',
        companyId: 'comp-transporter-1',
        status: 'PENDING',
        reviewNote: 'Transport endorsement renewal receipt uploaded for Admin KYC review.',
        uploadedAt: hoursAgo(16),
      },
      {
        id: 'doc-12',
        type: 'DL',
        title: 'Sarathi Driving Licence Scan — Imran Qureshi',
        fileKey: 'dl-mh43-imran-qureshi.jpg',
        driverId: 'drv-6',
        companyId: 'comp-transporter-1',
        status: 'PENDING',
        uploadedAt: hoursAgo(7),
      },
      {
        id: 'doc-13',
        type: 'RC',
        title: 'Vahan Form 23 Registration Certificate — MH 14 TR 5509',
        fileKey: 'rc-mh14tr5509.pdf',
        vehicleId: 'veh-6',
        companyId: 'comp-transporter-1',
        status: 'PENDING',
        uploadedAt: hoursAgo(9),
      },
      {
        id: 'doc-14',
        type: 'PERMIT',
        title: 'National Permit Renewal (Form 47) — GJ 01 KT 8842',
        fileKey: 'permit-gj01kt8842.pdf',
        vehicleId: 'veh-3',
        companyId: 'comp-transporter-1',
        status: 'PENDING',
        reviewNote: 'Current permit expiring in 14 days; renewal challan attached.',
        uploadedAt: hoursAgo(14),
      },
      {
        id: 'doc-15',
        type: 'INSURANCE',
        title: 'Motor Carrier Comprehensive Policy — MH 14 TR 5509',
        fileKey: 'ins-mh14tr5509.pdf',
        vehicleId: 'veh-6',
        companyId: 'comp-transporter-1',
        status: 'IN_REVIEW',
        uploadedAt: hoursAgo(8),
      },
      {
        id: 'doc-16',
        type: 'DL',
        title: 'Sarathi Driving Licence — Ramesh Yadav',
        fileKey: 'dl-mh12-ramesh-yadav.pdf',
        driverId: 'drv-1',
        companyId: 'comp-transporter-1',
        status: 'APPROVED',
        reviewNote: 'Verified against Sarathi Parivahan registry (TRANS, HMV, TRAILER).',
        uploadedAt: hoursAgo(175),
      },
      {
        id: 'doc-17',
        type: 'PUC',
        title: 'Pollution Under Control (PUC) — MH 14 TR 5509',
        fileKey: 'puc-mh14tr5509.pdf',
        vehicleId: 'veh-6',
        companyId: 'comp-transporter-1',
        expiresAt: daysFromNow(22),
        status: 'PENDING',
        uploadedAt: hoursAgo(6),
      },
    ],
    loads: [
      {
        id: 'load-1',
        code: 'GW-2026-00418',
        consignorId: 'comp-consignor-1',
        consignorName: 'Bharat Steel Works Pvt. Ltd.',
        originCity: 'Mumbai',
        originAddress: 'Taloja MIDC Phase II, Plot G-14, Navi Mumbai',
        destCity: 'Pune',
        destAddress: 'Chakan Industrial Area Phase III, Gate 4',
        distanceKm: 152,
        material: 'Hot Rolled Steel Coils',
        hsn: '7208',
        weightMt: 22,
        vehicleType: '32ft Multi-Axle Open',
        handlingNotes: 'Requires 4 wooden cradles, tarpaulin cover, and lashing chains.',
        budgetPaise: 4800000,
        loadingAt: daysFromNow(1),
        status: 'NEGOTIATING',
        createdAt: hoursAgo(10),
      },
      {
        id: 'load-2',
        code: 'GW-2026-00419',
        consignorId: 'comp-consignor-1',
        consignorName: 'Bharat Steel Works Pvt. Ltd.',
        originCity: 'Ahmedabad',
        originAddress: 'Sanand GIDC Gate 2, Plot 88',
        destCity: 'Delhi',
        destAddress: 'Okhla Industrial Phase II, Block C',
        distanceKm: 940,
        material: 'Industrial Polymer Granules',
        hsn: '3901',
        weightMt: 18,
        vehicleType: '32ft Closed Container',
        handlingNotes: 'Moisture sensitive. Watertight container lock mandatory.',
        budgetPaise: 12450000,
        loadingAt: daysFromNow(2),
        status: 'OPEN',
        createdAt: hoursAgo(6),
      },
      {
        id: 'load-3',
        code: 'GW-2026-00420',
        consignorId: 'comp-consignor-1',
        consignorName: 'Bharat Steel Works Pvt. Ltd.',
        originCity: 'Chennai',
        originAddress: 'Sriperumbudur SIPCOT Park, Bay 7',
        destCity: 'Bengaluru',
        destAddress: 'Peenya Industrial Area Phase II',
        distanceKm: 345,
        material: 'Precision Auto Forgings',
        hsn: '8708',
        weightMt: 14,
        vehicleType: '22ft Container Close',
        handlingNotes: 'Palletized crates. Forklift loading at origin.',
        budgetPaise: 5600000,
        loadingAt: daysFromNow(1),
        status: 'BOOKED',
        ewayBillNumber: '331008491205',
        ewayBillStatus: 'PENDING_VALIDATION',
        ewayBillValidUntil: daysFromNow(3),
        ewayBillNote: 'Part-A generated by consignor; awaiting validation before dispatch.',
        createdAt: hoursAgo(18),
      },
      {
        id: 'load-4',
        code: 'GW-2026-00421',
        consignorId: 'comp-consignor-1',
        consignorName: 'Bharat Steel Works Pvt. Ltd.',
        originCity: 'Pune',
        originAddress: 'Ranjangaon MIDC, Sector B',
        destCity: 'Bengaluru',
        destAddress: 'Bommasandra Industrial Area',
        distanceKm: 840,
        material: 'Machined Axle Assemblies',
        hsn: '7325',
        weightMt: 16,
        vehicleType: '20ft Taurus Open',
        handlingNotes: 'GPS active required throughout NH-48 transit.',
        budgetPaise: 9800000,
        loadingAt: hoursAgo(24),
        status: 'IN_TRANSIT',
        ewayBillNumber: '271009482315',
        ewayBillStatus: 'VALIDATED',
        ewayBillValidUntil: daysFromNow(4),
        ewayBillCheckedAt: hoursAgo(20),
        ewayBillSource: 'NIC GST E-Way Bill Sandbox Validator',
        ewayBillNote: '12-digit GST E-Way Bill Part-A & Part-B validated for 840 km corridor.',
        createdAt: hoursAgo(36),
      },
      {
        id: 'load-5',
        code: 'GW-2026-00422',
        consignorId: 'comp-consignor-1',
        consignorName: 'Bharat Steel Works Pvt. Ltd.',
        originCity: 'Surat',
        originAddress: 'Hazira Industrial Belt, Unit 9',
        destCity: 'Hyderabad',
        destAddress: 'Jeedimetla Industrial Estate',
        distanceKm: 990,
        material: 'Polyester Filament Yarn',
        hsn: '5402',
        weightMt: 15,
        vehicleType: '32ft Closed Container',
        budgetPaise: 11200000,
        loadingAt: daysFromNow(3),
        status: 'OPEN',
        createdAt: hoursAgo(3),
      },
      {
        id: 'load-6',
        code: 'GW-2026-00423',
        consignorId: 'comp-consignor-1',
        consignorName: 'Bharat Steel Works Pvt. Ltd.',
        originCity: 'Jamshedpur',
        originAddress: 'Adityapur Industrial Area Phase IV',
        destCity: 'Kolkata',
        destAddress: 'Dankuni Logistics Park, Gate 2',
        distanceKm: 290,
        material: 'Cold Rolled Steel Sheets',
        hsn: '7209',
        weightMt: 24,
        vehicleType: '32ft Multi-Axle Open',
        budgetPaise: 6400000,
        loadingAt: hoursAgo(72),
        status: 'DISPUTED',
        createdAt: hoursAgo(84),
      },
      {
        id: 'load-7',
        code: 'GW-2026-00424',
        consignorId: 'comp-consignor-1',
        consignorName: 'Bharat Steel Works Pvt. Ltd.',
        originCity: 'Mumbai',
        originAddress: 'Kalamboli Steel Market, Yard 11',
        destCity: 'Ahmedabad',
        destAddress: 'Naroda GIDC Phase I',
        distanceKm: 530,
        material: 'Galvanized Pipe Bundles',
        hsn: '7306',
        weightMt: 20,
        vehicleType: '32ft Multi-Axle Open',
        budgetPaise: 7200000,
        loadingAt: hoursAgo(120),
        status: 'DELIVERED',
        createdAt: hoursAgo(144),
      },
    ],
    bids: [
      {
        id: 'bid-1',
        loadId: 'load-1',
        transporterId: 'user-transporter-1',
        transporterCompanyId: 'comp-transporter-1',
        transporterName: 'Mahadev Roadways & Fleet',
        transporterRating: 4.8,
        proposedByRole: 'TRANSPORTER',
        amountPaise: 5200000,
        advancePercent: 15,
        proposedVehicleId: 'veh-1',
        proposedVehicleRegNo: 'MH 12 PQ 2101',
        detentionRatePerDayPaise: 250000,
        freeLoadingHours: 24,
        validityHours: 6,
        expiresAt: hoursAgo(2),
        termsChecklist: ['Tarpaulin & Lashing Included', 'Toll & Weighbridge Inclusive'],
        status: 'COUNTERED',
        note: 'Includes heavy-duty tarpaulin and 4 cradle blocks at Taloja.',
        createdAt: hoursAgo(8),
      },
      {
        id: 'bid-2',
        loadId: 'load-1',
        transporterId: 'user-transporter-1',
        transporterCompanyId: 'comp-transporter-1',
        transporterName: 'Mahadev Roadways & Fleet',
        transporterRating: 4.8,
        proposedByRole: 'CONSIGNOR',
        amountPaise: 4850000,
        advancePercent: 15,
        detentionRatePerDayPaise: 200000,
        freeLoadingHours: 24,
        validityHours: 6,
        expiresAt: hoursFromNow(1),
        status: 'COUNTERED',
        parentBidId: 'bid-1',
        note: 'Can close immediately at ₹48,500 for morning 8 AM placement.',
        createdAt: hoursAgo(5),
      },
      {
        id: 'bid-3',
        loadId: 'load-1',
        transporterId: 'user-transporter-1',
        transporterCompanyId: 'comp-transporter-1',
        transporterName: 'Mahadev Roadways & Fleet',
        transporterRating: 4.8,
        proposedByRole: 'TRANSPORTER',
        amountPaise: 4950000,
        advancePercent: 15,
        proposedVehicleId: 'veh-1',
        proposedVehicleRegNo: 'MH 12 PQ 2101',
        holdVehicle: true,
        detentionRatePerDayPaise: 250000,
        freeLoadingHours: 24,
        validityHours: 12,
        expiresAt: hoursFromNow(10),
        termsChecklist: ['Tarpaulin & Lashing Included', 'Toll & Weighbridge Inclusive', '24-Hr Free Detention at Gate'],
        status: 'PENDING',
        parentBidId: 'bid-2',
        note: 'Final offer ₹49,500 including toll & Khalapur weighbridge slip.',
        createdAt: hoursAgo(2),
      },
      {
        id: 'bid-4',
        loadId: 'load-2',
        transporterId: 'user-transporter-1',
        transporterCompanyId: 'comp-transporter-1',
        transporterName: 'Mahadev Roadways & Fleet',
        transporterRating: 4.8,
        proposedByRole: 'TRANSPORTER',
        amountPaise: 12600000,
        advancePercent: 15,
        proposedVehicleId: 'veh-2',
        proposedVehicleRegNo: 'MH 43 BP 7721',
        detentionRatePerDayPaise: 300000,
        freeLoadingHours: 24,
        validityHours: 12,
        expiresAt: hoursFromNow(8),
        termsChecklist: ['Watertight Seal / Lock', 'GPS Live Tracking Mandatory'],
        status: 'PENDING',
        note: 'Container unit available at Sanand GIDC tomorrow morning.',
        createdAt: hoursAgo(4),
      },
      {
        id: 'bid-5',
        loadId: 'load-2',
        transporterId: 'user-transporter-2',
        transporterCompanyId: 'comp-transporter-2',
        transporterName: 'Vardhman Heavy Logistics',
        transporterRating: 4.6,
        proposedByRole: 'TRANSPORTER',
        amountPaise: 12900000,
        advancePercent: 20,
        detentionRatePerDayPaise: 350000,
        freeLoadingHours: 24,
        validityHours: 12,
        expiresAt: hoursFromNow(9),
        termsChecklist: ['48-Hr Express Transit SLA'],
        status: 'PENDING',
        note: 'Express 48-hr transit guarantee via NH-48.',
        createdAt: hoursAgo(3),
      },
    ],
    bookings: [
      {
        id: 'bk-1',
        code: 'BK-2026-0192',
        loadId: 'load-3',
        transporterCompanyId: 'comp-transporter-1',
        transporterUserId: 'user-transporter-1',
        vehicleId: 'veh-2',
        driverId: 'drv-2',
        driverName: 'Harpreet Gill',
        driverPhone: '+919822033441',
        agreedPaise: 5400000,
        advancePaise: 810000,
        balancePaise: 4590000,
        advancePaid: false,
        balanceReleased: false,
        ownerAccepted: false,
        detentionRatePerDayPaise: 250000,
        freeLoadingHours: 24,
        termsChecklist: ['24-Hr Free Detention at Gate', 'GPS Live Tracking Mandatory'],
        createdAt: hoursAgo(12),
      },
      {
        id: 'bk-2',
        code: 'BK-2026-0188',
        loadId: 'load-4',
        transporterCompanyId: 'comp-transporter-1',
        transporterUserId: 'user-transporter-1',
        vehicleId: 'veh-5',
        driverId: 'drv-3',
        driverName: 'Prakash Gowda',
        driverPhone: '+919845055442',
        agreedPaise: 9600000,
        advancePaise: 1440000,
        balancePaise: 8160000,
        razorpayOrderId: 'order_GW_0188_TEST',
        advancePaid: true,
        balanceReleased: false,
        ownerAccepted: true,
        ownerAcceptedAt: hoursAgo(29),
        ownerAcceptedBy: 'user-transporter-1',
        ownerConditionsNote: 'Accepted freight rate, weighbridge terms, and NH-48 SLA.',
        detentionRatePerDayPaise: 250000,
        freeLoadingHours: 24,
        termsChecklist: ['Toll & Weighbridge Inclusive', 'GPS Live Tracking Mandatory'],
        createdAt: hoursAgo(30),
      },
      {
        id: 'bk-3',
        code: 'BK-2026-0184',
        loadId: 'load-6',
        transporterCompanyId: 'comp-transporter-1',
        transporterUserId: 'user-transporter-1',
        vehicleId: 'veh-1',
        driverId: 'drv-1',
        driverName: 'Ramesh Yadav',
        driverPhone: '+919822011220',
        agreedPaise: 6200000,
        advancePaise: 930000,
        balancePaise: 5270000,
        razorpayOrderId: 'order_GW_0184_TEST',
        advancePaid: true,
        balanceReleased: false,
        ownerAccepted: true,
        ownerAcceptedAt: hoursAgo(79),
        ownerAcceptedBy: 'user-transporter-1',
        ownerConditionsNote: 'Accepted freight rate and tarpaulin protection terms.',
        detentionRatePerDayPaise: 250000,
        freeLoadingHours: 24,
        termsChecklist: ['Tarpaulin & Lashing Included', '24-Hr Free Detention at Gate'],
        createdAt: hoursAgo(80),
      },
      {
        id: 'bk-4',
        code: 'BK-2026-0180',
        loadId: 'load-7',
        transporterCompanyId: 'comp-transporter-1',
        transporterUserId: 'user-transporter-1',
        vehicleId: 'veh-1',
        driverId: 'drv-1',
        driverName: 'Ramesh Yadav',
        driverPhone: '+919822011220',
        agreedPaise: 7000000,
        advancePaise: 1050000,
        balancePaise: 5950000,
        razorpayOrderId: 'order_GW_0180_TEST',
        advancePaid: true,
        balanceReleased: true,
        ownerAccepted: true,
        ownerAcceptedAt: hoursAgo(139),
        ownerAcceptedBy: 'user-transporter-1',
        ownerConditionsNote: 'Accepted freight rate and Mumbai-Ahmedabad delivery terms.',
        detentionRatePerDayPaise: 250000,
        freeLoadingHours: 24,
        termsChecklist: ['Tarpaulin & Lashing Included', 'Toll & Weighbridge Inclusive'],
        createdAt: hoursAgo(140),
      },
    ],
    escrowEntries: [
      {
        id: 'esc-1',
        bookingId: 'bk-4',
        bookingCode: 'BK-2026-0180',
        type: 'DEPOSIT',
        amountPaise: 1050000,
        paymentRef: 'pay_RZP_0180_ADV',
        note: '15% advance deposit verified via Razorpay webhook',
        createdAt: hoursAgo(138),
      },
      {
        id: 'esc-2',
        bookingId: 'bk-4',
        bookingCode: 'BK-2026-0180',
        type: 'RELEASE',
        amountPaise: 5950000,
        paymentRef: 'rel_GW_0180_BAL',
        note: '85% balance released upon POD approval',
        createdAt: hoursAgo(96),
      },
      {
        id: 'esc-3',
        bookingId: 'bk-3',
        bookingCode: 'BK-2026-0184',
        type: 'DEPOSIT',
        amountPaise: 930000,
        paymentRef: 'pay_RZP_0184_ADV',
        note: '15% advance deposit held in escrow',
        createdAt: hoursAgo(78),
      },
      {
        id: 'esc-4',
        bookingId: 'bk-2',
        bookingCode: 'BK-2026-0188',
        type: 'DEPOSIT',
        amountPaise: 1440000,
        paymentRef: 'pay_RZP_0188_ADV',
        note: '15% advance deposit held in escrow',
        createdAt: hoursAgo(28),
      },
    ],
    trips: [
      {
        id: 'trip-1',
        bookingId: 'bk-2',
        vehicleId: 'veh-5',
        startedAt: hoursAgo(20),
        etaText: '4 hrs 20 mins · Tumakuru Bypass',
        milestones: [
          {
            key: 'LOADED',
            label: 'Loaded at Origin',
            location: 'Ranjangaon MIDC, Pune',
            completedAt: hoursAgo(21),
          },
          {
            key: 'IN_TRANSIT',
            label: 'In Transit (NH-48)',
            location: 'Satara — Kolhapur Corridor',
            completedAt: hoursAgo(15),
          },
          {
            key: 'BORDER_CROSSED',
            label: 'Crossed State Border',
            location: 'Kognoli Checkpost (MH–KA)',
            completedAt: hoursAgo(9),
          },
          {
            key: 'AT_DESTINATION',
            label: 'Reached Destination City',
            location: 'Bengaluru Outer Ring Road',
          },
          {
            key: 'DELIVERED',
            label: 'Delivered & POD Signed',
            location: 'Bommasandra Industrial Area',
          },
        ],
        pings: [
          {
            id: 'ping-1',
            tripId: 'trip-1',
            lat: 18.7557,
            lng: 74.2412,
            locationLabel: 'Ranjangaon MIDC, Pune',
            speedKmph: 52,
            at: hoursAgo(20),
          },
          {
            id: 'ping-2',
            tripId: 'trip-1',
            lat: 16.705,
            lng: 74.2433,
            locationLabel: 'Kolhapur Toll Plaza, NH-48',
            speedKmph: 58,
            at: hoursAgo(11),
          },
          {
            id: 'ping-3',
            tripId: 'trip-1',
            lat: 14.4644,
            lng: 75.9218,
            locationLabel: 'Davanagere Highway Junction',
            speedKmph: 61,
            at: hoursAgo(3),
          },
        ],
      },
      {
        id: 'trip-2',
        bookingId: 'bk-3',
        vehicleId: 'veh-1',
        startedAt: hoursAgo(65),
        deliveredAt: hoursAgo(8),
        etaText: 'Delivered (Under Dispute Review)',
        receiverName: 'S. Chatterjee (Yard Supervisor)',
        podFileKey: 'pod-bk-2026-0184.pdf',
        milestones: [
          {
            key: 'LOADED',
            label: 'Loaded at Origin',
            location: 'Adityapur Industrial Area, Jamshedpur',
            completedAt: hoursAgo(65),
          },
          {
            key: 'IN_TRANSIT',
            label: 'In Transit (NH-16)',
            location: 'Kharagpur Freight Corridor',
            completedAt: hoursAgo(40),
          },
          {
            key: 'BORDER_CROSSED',
            label: 'Crossed State Border',
            location: 'Chichira Checkpost (JH–WB)',
            completedAt: hoursAgo(30),
          },
          {
            key: 'AT_DESTINATION',
            label: 'Reached Destination City',
            location: 'Dankuni Logistics Park',
            completedAt: hoursAgo(10),
          },
          {
            key: 'DELIVERED',
            label: 'Delivered & POD Signed',
            location: 'Dankuni Gate 2',
            completedAt: hoursAgo(8),
          },
        ],
        pings: [
          {
            id: 'ping-4',
            tripId: 'trip-2',
            lat: 22.7868,
            lng: 86.1445,
            locationLabel: 'Jamshedpur',
            speedKmph: 54,
            at: hoursAgo(64),
          },
          {
            id: 'ping-5',
            tripId: 'trip-2',
            lat: 22.6778,
            lng: 88.2932,
            locationLabel: 'Dankuni Logistics Park',
            speedKmph: 0,
            at: hoursAgo(8),
          },
        ],
      },
      {
        id: 'trip-3',
        bookingId: 'bk-4',
        vehicleId: 'veh-1',
        startedAt: hoursAgo(124),
        deliveredAt: hoursAgo(98),
        etaText: 'Delivered · Settled & POD Approved',
        receiverName: 'K. Patel (Naroda GIDC Stores)',
        podFileKey: 'pod-bk-2026-0180.pdf',
        milestones: [
          {
            key: 'LOADED',
            label: 'Loaded at Origin',
            location: 'Kalamboli Steel Market, Mumbai',
            completedAt: hoursAgo(124),
          },
          {
            key: 'IN_TRANSIT',
            label: 'In Transit (NH-48)',
            location: 'Vapi — Bharuch Freight Corridor',
            completedAt: hoursAgo(114),
          },
          {
            key: 'BORDER_CROSSED',
            label: 'Crossed State Border',
            location: 'Bhilad Checkpost (MH–GJ)',
            completedAt: hoursAgo(110),
          },
          {
            key: 'AT_DESTINATION',
            label: 'Reached Destination City',
            location: 'Naroda GIDC Phase I, Ahmedabad',
            completedAt: hoursAgo(99),
          },
          {
            key: 'DELIVERED',
            label: 'Delivered & POD Signed',
            location: 'Naroda GIDC Phase I Gate 3',
            completedAt: hoursAgo(98),
          },
        ],
        pings: [
          {
            id: 'ping-6',
            tripId: 'trip-3',
            lat: 19.033,
            lng: 73.105,
            locationLabel: 'Kalamboli Steel Yard, Navi Mumbai',
            speedKmph: 54,
            at: hoursAgo(124),
          },
          {
            id: 'ping-7',
            tripId: 'trip-3',
            lat: 21.1702,
            lng: 72.8311,
            locationLabel: 'Surat Bypass Toll, NH-48',
            speedKmph: 60,
            at: hoursAgo(108),
          },
          {
            id: 'ping-8',
            tripId: 'trip-3',
            lat: 23.0686,
            lng: 72.6602,
            locationLabel: 'Naroda GIDC Phase I, Ahmedabad',
            speedKmph: 0,
            at: hoursAgo(98),
          },
        ],
      },
    ],
    disputes: [
      {
        id: 'dsp-1',
        bookingId: 'bk-3',
        bookingCode: 'BK-2026-0184',
        raisedById: 'user-consignor-1',
        raisedByName: 'Bharat Steel Works Pvt. Ltd.',
        raisedByRole: 'CONSIGNOR',
        reason: 'Transit delay & moisture edge staining',
        description:
          'Arrival delayed by 14 hours past agreed SLA; 2 bundles of CR steel sheets showed minor edge moisture near rear tarpaulin seam. Requesting ₹6,500 moisture deduction or cleaning reimbursement before balance release.',
        evidenceKeys: ['pod-moisture-note.jpg', 'weighbridge-slip-dankuni.pdf'],
        status: 'OPEN',
        createdAt: hoursAgo(6),
      },
    ],
    auditLogs: [
      {
        id: 'aud-1',
        actorId: 'user-admin-1',
        actorName: 'Meera Krishnan',
        action: 'CHASSIS_RERUB_REQUESTED',
        entity: 'Vehicle',
        entityId: 'veh-4',
        meta: { regNo: 'TN 09 CB 4510', reason: '8th and 9th digits obscured' },
        createdAt: hoursAgo(20),
      },
      {
        id: 'aud-2',
        actorId: 'user-admin-1',
        actorName: 'Meera Krishnan',
        action: 'ESCROW_BALANCE_RELEASED',
        entity: 'Booking',
        entityId: 'bk-4',
        meta: { bookingCode: 'BK-2026-0180', amountPaise: 5950000 },
        createdAt: hoursAgo(96),
      },
    ],
    batches: [
      {
        id: 'GW-BATCH-2026-11',
        code: 'GW-BATCH-2026-11',
        title: 'Western Corridor Steel & Container Convoy',
        corridor: 'Mumbai — Pune — Ahmedabad NH-48',
        totalCount: 42,
        approvedCount: 41,
      },
    ],
    notifications: [
      {
        id: 'notif-1',
        role: 'CONSIGNOR',
        companyId: 'comp-consignor-1',
        title: 'Counteroffer received on GW-2026-00418',
        body: 'Mahadev Roadways & Fleet proposed ₹49,500 for Mumbai → Pune (22 MT).',
        category: 'BID',
        targetUrl: '/loads/load-1/negotiate',
        read: false,
        createdAt: hoursAgo(2),
      },
      {
        id: 'notif-2',
        role: 'CONSIGNOR',
        companyId: 'comp-consignor-1',
        title: '15% Escrow advance pending on BK-2026-0192',
        body: 'Complete ₹8,100 Razorpay deposit to authorize Chennai → Bengaluru dispatch.',
        category: 'ESCROW',
        targetUrl: '/bookings/bk-1/checkout',
        read: false,
        createdAt: hoursAgo(5),
      },
      {
        id: 'notif-3',
        role: 'CONSIGNOR',
        companyId: 'comp-consignor-1',
        title: 'Live telemetry ping at Davanagere Highway Junction',
        body: 'Vehicle KA 01 AG 9012 is 4 hrs 20 mins from Bengaluru destination gate.',
        category: 'TRIP',
        targetUrl: '/trips/trip-1',
        read: true,
        createdAt: hoursAgo(3),
      },
      {
        id: 'notif-4',
        role: 'TRANSPORTER',
        companyId: 'comp-transporter-1',
        title: 'Chassis re-rub requested for TN 09 CB 4510',
        body: 'Admin flagged 8th & 9th chassis characters due to rust glare.',
        category: 'KYC',
        targetUrl: '/transporter/vehicles/veh-4',
        read: false,
        createdAt: hoursAgo(12),
      },
      {
        id: 'notif-5',
        role: 'TRANSPORTER',
        companyId: 'comp-transporter-1',
        title: 'Driver DL validity expired for Karthik Rajan',
        body: 'Sarathi check flagged TN09••••5301 as expired; renew before dispatch.',
        category: 'KYC',
        targetUrl: '/transporter/drivers',
        read: false,
        createdAt: hoursAgo(16),
      },
      {
        id: 'notif-6',
        role: 'ADMIN',
        title: 'Dispute opened on BK-2026-0184',
        body: 'Bharat Steel Works reported transit delay & moisture staining on Jamshedpur → Kolkata.',
        category: 'DISPUTE',
        targetUrl: '/admin/disputes',
        read: false,
        createdAt: hoursAgo(6),
      },
      {
        id: 'notif-7',
        role: 'ADMIN',
        title: 'Sarathi DL manual review queued',
        body: 'Driver Mahesh Solanki (GJ01••••9412) requires name-variance review.',
        category: 'KYC',
        targetUrl: '/admin/kyc',
        read: false,
        createdAt: hoursAgo(10),
      },
    ],
    supportInquiries: [],
    reviews: [
      {
        id: 'rev-1',
        tripId: 'trip-seed-1',
        bookingId: 'bk-4',
        loadId: 'load-7',
        loadCode: 'GW-2026-00424',
        route: 'Mumbai → Ahmedabad',
        reviewerId: 'user-consignor-1',
        reviewerName: 'Bharat Steel Works Pvt. Ltd.',
        transporterCompanyId: 'comp-transporter-1',
        transporterName: 'Mahadev Roadways & Fleet',
        driverId: 'drv-1',
        driverName: 'Ramesh Yadav',
        transporterRating: 5,
        driverRating: 5,
        comment: 'Zero moisture damage, timely Kalamboli loading, and crisp signed POD uploaded within 20 minutes of gate exit.',
        tags: ['On-Time Gate Arrival', 'Intact Tarpaulin', 'Fast POD Upload'],
        createdAt: hoursAgo(90),
      },
      {
        id: 'rev-2',
        tripId: 'trip-seed-2',
        bookingId: 'bk-2',
        loadId: 'load-4',
        loadCode: 'GW-2026-00421',
        route: 'Pune → Bengaluru',
        reviewerId: 'user-consignor-1',
        reviewerName: 'Bharat Steel Works Pvt. Ltd.',
        transporterCompanyId: 'comp-transporter-1',
        transporterName: 'Mahadev Roadways & Fleet',
        driverId: 'drv-3',
        driverName: 'Prakash Gowda',
        transporterRating: 4.8,
        driverRating: 4.9,
        comment: 'Consistent NH-48 GPS telemetry updates and proactive weighbridge slip sharing.',
        tags: ['Live GPS Active', 'Cooperative Driver'],
        createdAt: hoursAgo(40),
      },
    ],
    routePreferences: [
      {
        companyId: 'comp-transporter-1',
        primaryOriginCity: 'Mumbai',
        primaryDestCity: 'Pune',
        originCities: ['Mumbai', 'Pune', 'Ahmedabad', 'Chennai'],
        destCities: ['Pune', 'Delhi', 'Bengaluru', 'Mumbai'],
        vehicleTypes: ['32ft Multi-Axle Open', '32ft Closed Container', '22ft Container Close'],
        browserPushEnabled: true,
        inAppAlertsEnabled: true,
        savedRoutes: [
          {
            id: 'sroute-seed-1',
            originCity: 'Mumbai',
            destCity: 'Pune',
            alertsEnabled: true,
            pushEnabled: true,
            includeReturnRoute: true,
            vehicleTypes: [],
            createdAt: hoursAgo(48),
          },
          {
            id: 'sroute-seed-2',
            originCity: 'Pune',
            destCity: 'Bengaluru',
            alertsEnabled: true,
            pushEnabled: true,
            includeReturnRoute: false,
            vehicleTypes: ['32ft Closed Container'],
            createdAt: hoursAgo(36),
          },
          {
            id: 'sroute-seed-3',
            originCity: 'Ahmedabad',
            destCity: 'Delhi',
            alertsEnabled: true,
            pushEnabled: false,
            includeReturnRoute: true,
            vehicleTypes: [],
            createdAt: hoursAgo(24),
          },
        ],
        updatedAt: hoursAgo(24),
      },
    ],
    negotiationMessages: [
      {
        id: 'nmsg-seed-1',
        loadId: 'load-1',
        transporterCompanyId: 'comp-transporter-1',
        transporterName: 'Mahadev Roadways & Fleet',
        senderId: 'user-transporter-1',
        senderName: 'Vikram Singh Rathore',
        senderRole: 'TRANSPORTER',
        kind: 'CHAT',
        text: 'Truck MH 12 PQ 2101 is empty near Kalamboli Yard — can report at Taloja Gate 2 by 07:30 AM with 4 coil cradles.',
        vehicleRegNo: 'MH 12 PQ 2101',
        createdAt: hoursAgo(7),
      },
      {
        id: 'nmsg-seed-2',
        loadId: 'load-1',
        transporterCompanyId: 'comp-transporter-1',
        transporterName: 'Mahadev Roadways & Fleet',
        senderId: 'user-consignor-1',
        senderName: 'Arjun Deshmukh',
        senderRole: 'CONSIGNOR',
        kind: 'CHAT',
        text: 'Confirmed cradle requirement. Please ensure Khalapur weighbridge slip is uploaded with POD.',
        createdAt: hoursAgo(4),
      },
      {
        id: 'nmsg-seed-3',
        loadId: 'load-2',
        transporterCompanyId: 'comp-transporter-1',
        transporterName: 'Mahadev Roadways & Fleet',
        senderId: 'user-transporter-1',
        senderName: 'Vikram Singh Rathore',
        senderRole: 'TRANSPORTER',
        kind: 'CHAT',
        text: 'Watertight 32ft Closed Container ready at Sanand GIDC. Can lock escrow at 15% advance.',
        vehicleRegNo: 'MH 43 BP 7721',
        createdAt: hoursAgo(3),
      },
    ],
    searchIntents: [
      { id: 'si-1', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Mumbai', destCity: 'Pune', vehicleType: '32ft Multi-Axle Open', minCapacityMt: 22, createdAt: hoursAgo(2) },
      { id: 'si-2', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Mumbai', destCity: 'Delhi', vehicleType: '32ft Closed Container', minCapacityMt: 18, createdAt: hoursAgo(4) },
      { id: 'si-3', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Mumbai', destCity: 'Bengaluru', vehicleType: '32ft Multi-Axle Open', minCapacityMt: 25, createdAt: hoursAgo(6) },
      { id: 'si-4', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Pune', destCity: 'Chennai', vehicleType: '32ft Closed Container', minCapacityMt: 18, createdAt: hoursAgo(3) },
      { id: 'si-5', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Ahmedabad', destCity: 'Delhi', vehicleType: '32ft Closed Container', minCapacityMt: 18, createdAt: hoursAgo(1) },
      { id: 'si-6', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Ahmedabad', destCity: 'Mumbai', vehicleType: '20ft Taurus Open', minCapacityMt: 16, createdAt: hoursAgo(5) },
      { id: 'si-7', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Surat', destCity: 'Hyderabad', vehicleType: '32ft Closed Container', minCapacityMt: 15, createdAt: hoursAgo(2) },
      { id: 'si-8', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Chennai', destCity: 'Bengaluru', vehicleType: '22ft Container Close', minCapacityMt: 14, createdAt: hoursAgo(7) },
      { id: 'si-9', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Bengaluru', destCity: 'Hyderabad', vehicleType: '32ft Closed Container', minCapacityMt: 18, createdAt: hoursAgo(4) },
      { id: 'si-10', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Delhi', destCity: 'Jaipur', vehicleType: '19ft Eicher Open', minCapacityMt: 9, createdAt: hoursAgo(3) },
      { id: 'si-11', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Jamshedpur', destCity: 'Kolkata', vehicleType: '32ft Multi-Axle Open', minCapacityMt: 24, createdAt: hoursAgo(5) },
      { id: 'si-12', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Nagpur', destCity: 'Mumbai', vehicleType: '32ft Multi-Axle Open', minCapacityMt: 25, createdAt: hoursAgo(8) },
      { id: 'si-13', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Indore', destCity: 'Ahmedabad', vehicleType: '32ft Closed Container', minCapacityMt: 18, createdAt: hoursAgo(6) },
      { id: 'si-14', consignorId: 'comp-consignor-1', consignorName: 'Bharat Steel Works Pvt. Ltd.', originCity: 'Durgapur', destCity: 'Kolkata', vehicleType: '32ft Multi-Axle Open', minCapacityMt: 25, createdAt: hoursAgo(9) },
    ],
    partnerTruckBids: [],
    partnerTruckBidMessages: [],
    payoutAccounts: [
      {
        id: 'pa-consignor-1',
        companyId: 'comp-consignor-1',
        companyName: 'Bharat Steel Works Pvt. Ltd.',
        role: 'CONSIGNOR',
        accountHolderName: 'Bharat Steel Works Pvt. Ltd.',
        bankName: 'ICICI Bank',
        accountNumberMasked: '••••7842',
        accountNumberLast4: '7842',
        ifsc: 'ICIC0000391',
        upiId: 'bharatsteel@icici',
        preferredMethod: 'BOTH',
        whatsappNumber: '+919820011223',
        mobileNumber: '+919820011223',
        verifiedByAdmin: true,
        verifiedAt: hoursAgo(120),
        updatedAt: hoursAgo(120),
      },
      {
        id: 'pa-transporter-1',
        companyId: 'comp-transporter-1',
        companyName: 'Mahadev Roadways & Fleet',
        role: 'TRANSPORTER',
        accountHolderName: 'Mahadev Roadways & Fleet',
        bankName: 'State Bank of India',
        accountNumberMasked: '••••3910',
        accountNumberLast4: '3910',
        ifsc: 'SBIN0004412',
        upiId: 'mahadevroadways@sbi',
        preferredMethod: 'BOTH',
        whatsappNumber: '+919821144556',
        mobileNumber: '+919821144556',
        verifiedByAdmin: true,
        verifiedAt: hoursAgo(120),
        updatedAt: hoursAgo(120),
      },
      {
        id: 'pa-transporter-3',
        companyId: 'comp-transporter-3',
        companyName: 'Sahyadri Express Carriers',
        role: 'TRANSPORTER',
        accountHolderName: 'Sahyadri Express Carriers',
        bankName: 'HDFC Bank',
        accountNumberMasked: '••••5518',
        accountNumberLast4: '5518',
        ifsc: 'HDFC0001204',
        upiId: 'sahyadricarriers@hdfcbank',
        preferredMethod: 'UPI',
        whatsappNumber: '+919824488990',
        mobileNumber: '+919824488990',
        verifiedByAdmin: true,
        verifiedAt: hoursAgo(100),
        updatedAt: hoursAgo(100),
      },
    ],
    platformSettlementConfig: {
      commissionMode: 'PERCENT',
      commissionPercent: 5,
      commissionFlatPaise: 150000,
      commissionApplyBase: 'AGREED_FREIGHT',
      adminCompanyName: 'Golden Wheels Roadlines Governance Escrow',
      adminWhatsappPhone: '+919810099001',
      adminSupportPhone: '+919810099001',
      adminUpiId: 'goldenwheels@okaxis',
      adminBankName: 'HDFC Bank',
      adminAccountHolder: 'Golden Wheels Roadlines Pvt. Ltd.',
      adminAccountMasked: '••••9901',
      adminIfsc: 'HDFC0000240',
      updatedAt: hoursAgo(120),
    },
  };
}

class Store {
  private state: DatabaseState;

  constructor() {
    this.state = this.load();
  }

  private load(): DatabaseState {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, 'utf8');
        const parsed = JSON.parse(raw) as Partial<DatabaseState>;
        const seed = createSeedState();

        // Backfill new collections & fields if loading a pre-existing DB file
        let changed = false;
        if (!Array.isArray(parsed.drivers)) {
          parsed.drivers = seed.drivers;
          changed = true;
        }
        if (!Array.isArray(parsed.notifications)) {
          parsed.notifications = seed.notifications;
          changed = true;
        }
        if (!Array.isArray(parsed.supportInquiries)) {
          parsed.supportInquiries = [];
          changed = true;
        }
        if (!Array.isArray(parsed.reviews)) {
          parsed.reviews = seed.reviews;
          changed = true;
        }
        if (!Array.isArray(parsed.routePreferences)) {
          parsed.routePreferences = seed.routePreferences;
          changed = true;
        } else {
          parsed.routePreferences = parsed.routePreferences.map((rp) => {
            if (!Array.isArray(rp.savedRoutes)) {
              changed = true;
              const seedMatch = seed.routePreferences.find((s) => s.companyId === rp.companyId);
              const fallbackRoutes =
                seedMatch?.savedRoutes ??
                (rp.primaryOriginCity && rp.primaryDestCity
                  ? [
                      {
                        id: `sroute-${rp.companyId}-1`,
                        originCity: rp.primaryOriginCity,
                        destCity: rp.primaryDestCity,
                        alertsEnabled: true,
                        pushEnabled: Boolean(rp.browserPushEnabled),
                        includeReturnRoute: true,
                        vehicleTypes: rp.vehicleTypes || [],
                        createdAt: rp.updatedAt || new Date().toISOString(),
                      },
                    ]
                  : []);
              return {
                ...rp,
                inAppAlertsEnabled: rp.inAppAlertsEnabled ?? true,
                savedRoutes: fallbackRoutes,
              };
            }
            return rp;
          });
        }
        if (Array.isArray(parsed.users)) {
          const existingUserIds = new Set(parsed.users.map((u) => u.id));
          for (const seedUser of seed.users) {
            if (!existingUserIds.has(seedUser.id)) {
              parsed.users.push(seedUser);
              changed = true;
            }
          }
        }
        if (Array.isArray(parsed.companies)) {
          const existingCompIds = new Set(parsed.companies.map((c) => c.id));
          for (const seedComp of seed.companies) {
            if (!existingCompIds.has(seedComp.id)) {
              parsed.companies.push(seedComp);
              changed = true;
            }
          }
        }
        if (Array.isArray(parsed.drivers)) {
          const existingDrvIds = new Set(parsed.drivers.map((d) => d.id));
          for (const seedDrv of seed.drivers) {
            if (!existingDrvIds.has(seedDrv.id)) {
              parsed.drivers.push(seedDrv);
              changed = true;
            }
          }
        }
        if (Array.isArray(parsed.vehicles)) {
          const seedVehMap = new Map(seed.vehicles.map((v) => [v.id, v]));
          parsed.vehicles = parsed.vehicles.map((v, idx) => {
            const sv = seedVehMap.get(v.id);
            const hasAvailability = typeof v.isAvailable === 'boolean';
            const hasOpStatus = Boolean(v.operationalStatus);
            const hasReqClass = Boolean(v.requiredDriverClass);
            const hasGps = typeof v.currentLat === 'number' && typeof v.currentLng === 'number';
            const hasOwnerPhone = Boolean(v.ownerPhone);
            if (!hasAvailability || !hasOpStatus || !hasReqClass || !hasGps || !hasOwnerPhone) {
              changed = true;
              const pair = CORRIDOR_PAIRS[idx % CORRIDOR_PAIRS.length];
              const latOffset = ((idx % 5) - 2) * 0.014;
              const lngOffset = (((idx * 3) % 5) - 2) * 0.014;
              const resolvedIsAvail = v.isAvailable ?? sv?.isAvailable ?? (v.kyc === 'APPROVED' && idx < 12);
              const resolvedOpStatus =
                v.operationalStatus ??
                sv?.operationalStatus ??
                (v.engagedBookingId ? 'IN_TRANSIT' : resolvedIsAvail ? 'AVAILABLE' : 'MAINTENANCE');
              return {
                ...v,
                ownerContactName: v.ownerContactName ?? sv?.ownerContactName ?? 'Vikram Singh Rathore',
                ownerPhone: v.ownerPhone ?? sv?.ownerPhone ?? '+919821144556',
                requiredDriverClass: v.requiredDriverClass ?? inferRequiredClass(v.category, v.capacityMt),
                vahanSource: v.vahanSource ?? sv?.vahanSource ?? 'Parivahan Vahan 4.0 Sandbox Registry',
                vahanConsentAt: v.vahanConsentAt ?? sv?.vahanConsentAt ?? v.createdAt,
                vahanCheckedAt: v.vahanCheckedAt ?? sv?.vahanCheckedAt ?? v.createdAt,
                parivahanSyncStatus: v.parivahanSyncStatus ?? sv?.parivahanSyncStatus ?? (v.vahanStatus === 'MATCHED' ? 'SYNCED' : 'PENDING'),
                parivahanLastSyncedAt: v.parivahanLastSyncedAt ?? sv?.parivahanLastSyncedAt,
                morthDriverSyncStatus: v.morthDriverSyncStatus ?? sv?.morthDriverSyncStatus ?? 'SYNCED',
                morthLastSyncedAt: v.morthLastSyncedAt ?? sv?.morthLastSyncedAt,
                driverId: v.driverId ?? sv?.driverId,
                isAvailable: resolvedIsAvail,
                operationalStatus: resolvedOpStatus,
                operationalStatusNote: v.operationalStatusNote ?? sv?.operationalStatusNote,
                availableCity: v.availableCity ?? sv?.availableCity ?? pair.city,
                preferredDest: v.preferredDest ?? sv?.preferredDest ?? pair.dest,
                availableFrom: v.availableFrom ?? sv?.availableFrom ?? daysFromNow(idx % 4),
                indicativeRatePaise: v.indicativeRatePaise ?? sv?.indicativeRatePaise ?? pair.rate,
                currentLat: v.currentLat ?? sv?.currentLat ?? Number((pair.lat + latOffset).toFixed(4)),
                currentLng: v.currentLng ?? sv?.currentLng ?? Number((pair.lng + lngOffset).toFixed(4)),
                currentLocationLabel: v.currentLocationLabel ?? sv?.currentLocationLabel ?? pair.label,
                gpsUpdatedAt: v.gpsUpdatedAt ?? sv?.gpsUpdatedAt ?? hoursAgo(2),
              };
            }
            return v;
          });
          const existingVehIds = new Set(parsed.vehicles.map((v) => v.id));
          for (const seedVeh of seed.vehicles) {
            if (
              (seedVeh.id === 'veh-6' || seedVeh.id.startsWith('veh-partner-')) &&
              !existingVehIds.has(seedVeh.id)
            ) {
              parsed.vehicles.push(seedVeh);
              changed = true;
            }
          }
        }
        if (Array.isArray(parsed.documents)) {
          const seedDocMap = new Map(seed.documents.map((d) => [d.id, d]));
          parsed.documents = parsed.documents.map((d) => {
            const sd = seedDocMap.get(d.id);
            if (sd?.expiresAt && !d.expiresAt) {
              changed = true;
              return { ...d, expiresAt: sd.expiresAt, companyId: d.companyId ?? sd.companyId };
            }
            return d;
          });
          const existingDocIds = new Set(parsed.documents.map((d) => d.id));
          for (const seedDoc of seed.documents) {
            if (!existingDocIds.has(seedDoc.id)) {
              parsed.documents.push(seedDoc);
              changed = true;
            }
          }
        }
        if (Array.isArray(parsed.loads)) {
          const seedLoadMap = new Map(seed.loads.map((l) => [l.id, l]));
          parsed.loads = parsed.loads.map((l) => {
            const sl = seedLoadMap.get(l.id);
            if (sl?.ewayBillNumber && !l.ewayBillNumber) {
              changed = true;
              return {
                ...l,
                ewayBillNumber: sl.ewayBillNumber,
                ewayBillStatus: sl.ewayBillStatus,
                ewayBillValidUntil: sl.ewayBillValidUntil,
                ewayBillCheckedAt: sl.ewayBillCheckedAt,
                ewayBillSource: sl.ewayBillSource,
                ewayBillNote: sl.ewayBillNote,
              };
            }
            return l;
          });
        }
        if (Array.isArray(parsed.trips)) {
          const existingTripIds = new Set(parsed.trips.map((t) => t.id));
          for (const seedTrip of seed.trips) {
            if (!existingTripIds.has(seedTrip.id)) {
              parsed.trips.push(seedTrip);
              changed = true;
            }
          }
        }
        if (Array.isArray(parsed.bookings)) {
          const vehMap = new Map((parsed.vehicles ?? seed.vehicles).map((v) => [v.id, v]));
          parsed.bookings = parsed.bookings.map((bk) => {
            const hasOwnerAccepted = typeof bk.ownerAccepted === 'boolean';
            const hasTransporterComp = Boolean(bk.transporterCompanyId);
            const hasDetention = typeof bk.detentionRatePerDayPaise === 'number';
            const hasFreeHours = typeof bk.freeLoadingHours === 'number';
            if (!hasOwnerAccepted || !hasTransporterComp || !hasDetention || !hasFreeHours) {
              changed = true;
              const veh = bk.vehicleId ? vehMap.get(bk.vehicleId) : undefined;
              return {
                ...bk,
                transporterCompanyId: bk.transporterCompanyId ?? veh?.ownerId ?? 'comp-transporter-1',
                ownerAccepted: hasOwnerAccepted ? bk.ownerAccepted : Boolean(bk.advancePaid),
                ownerAcceptedAt:
                  bk.ownerAcceptedAt ?? (bk.advancePaid ? bk.createdAt : undefined),
                detentionRatePerDayPaise: bk.detentionRatePerDayPaise ?? 250000,
                freeLoadingHours: bk.freeLoadingHours ?? 24,
              };
            }
            return bk;
          });
        }

        if (!Array.isArray(parsed.negotiationMessages)) {
          parsed.negotiationMessages = seed.negotiationMessages;
          changed = true;
        }
        if (!Array.isArray(parsed.searchIntents)) {
          parsed.searchIntents = seed.searchIntents;
          changed = true;
        }
        if (!Array.isArray(parsed.partnerTruckBids)) {
          parsed.partnerTruckBids = [];
          changed = true;
        }
        if (!Array.isArray(parsed.partnerTruckBidMessages)) {
          parsed.partnerTruckBidMessages = [];
          changed = true;
        }
        if (!Array.isArray(parsed.payoutAccounts)) {
          parsed.payoutAccounts = seed.payoutAccounts;
          changed = true;
        }
        if (!parsed.platformSettlementConfig) {
          parsed.platformSettlementConfig = seed.platformSettlementConfig;
          changed = true;
        }
        if (Array.isArray(parsed.bids)) {
          const usrCompMap = new Map(
            (parsed.users ?? seed.users).map((u) => [u.id, u.companyId])
          );
          parsed.bids = parsed.bids.map((b) => {
            const compId = b.transporterCompanyId ?? usrCompMap.get(b.transporterId);
            const needsExpiry = b.status === 'PENDING' && !b.expiresAt;
            const needsClauses =
              typeof b.detentionRatePerDayPaise !== 'number' ||
              typeof b.freeLoadingHours !== 'number';
            if ((compId && compId !== b.transporterCompanyId) || needsExpiry || needsClauses) {
              changed = true;
              return {
                ...b,
                transporterCompanyId: compId,
                validityHours: b.validityHours ?? 12,
                expiresAt: b.expiresAt ?? hoursFromNow(10),
                detentionRatePerDayPaise: b.detentionRatePerDayPaise ?? 250000,
                freeLoadingHours: b.freeLoadingHours ?? 24,
              };
            }
            return b;
          });
        }

        const hydrated = { ...seed, ...parsed } as DatabaseState;

        // Sync vehicle engagement for any vehicle assigned to an active paid booking
        const activePaidBookings = hydrated.bookings.filter((bk) => {
          if (!bk.advancePaid || !bk.vehicleId) return false;
          const ld = hydrated.loads.find((l) => l.id === bk.loadId);
          const tr = hydrated.trips.find((t) => t.bookingId === bk.id);
          if (ld && (ld.status === 'DELIVERED' || ld.status === 'CANCELLED')) return false;
          if (tr?.deliveredAt) return false;
          return true;
        });
        const engagedByVeh = new Map(activePaidBookings.map((bk) => [bk.vehicleId!, bk]));
        for (const v of hydrated.vehicles) {
          const bk = engagedByVeh.get(v.id);
          if (bk) {
            const ld = hydrated.loads.find((l) => l.id === bk.loadId);
            const routeStr = ld ? `${ld.originCity} → ${ld.destCity}` : v.engagedRoute;
            if (v.isAvailable !== false || v.engagedBookingId !== bk.id) {
              v.isAvailable = false;
              v.engagedBookingId = bk.id;
              v.engagedBookingCode = bk.code;
              v.engagedLoadId = bk.loadId;
              v.engagedLoadCode = ld?.code;
              v.engagedRoute = routeStr;
              v.engagedAt = v.engagedAt ?? bk.createdAt;
              changed = true;
            }
          }
        }

        if (changed) {
          this.persist(hydrated);
        }
        return hydrated;
      }
    } catch {
      // Fallback to fresh seed if corrupted
    }
    const seed = createSeedState();
    this.persist(seed);
    return seed;
  }

  private persist(state: DatabaseState) {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmp = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, DB_FILE);
  }

  read(): DatabaseState {
    return this.state;
  }

  transaction<T>(fn: (db: DatabaseState) => T): T {
    const clone = structuredClone(this.state);
    const result = fn(clone);
    this.state = clone;
    this.persist(this.state);
    return result;
  }
}

export const db = new Store();
