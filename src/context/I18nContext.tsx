import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type Language = 'en' | 'hi';

const TRANSLATIONS = {
  en: {
    'brand.name': 'Golden Wheels Roadlines',
    'brand.tagline': 'Institutional Freight & Escrow Exchange',
    'nav.marketRates': 'Market Rates',
    'nav.howItWorks': 'How It Works',
    'nav.roles': 'Roles',
    'nav.safetyKyc': 'Safety & KYC',
    'nav.contact': 'Contact',
    'nav.workspace': 'Workspace',
    'nav.helpCenter': 'Help Center',
    'nav.signOut': 'Sign Out',
    'nav.signInOtp': 'Sign In / OTP',
    'nav.activeRole': 'Active Role',
    'nav.switchRole': 'Switch Role / Account',

    'role.consignorDesk': 'Consignor Desk',
    'role.transporterPortal': 'Transporter Portal',
    'role.adminGovernance': 'Admin Governance',

    'nav.consignor.dashboard': 'Dashboard',
    'nav.consignor.postLoad': 'Post a Load',
    'nav.consignor.findTrucks': 'Find Trucks',
    'nav.consignor.liveTrips': 'Live Trips',

    'nav.transporter.operations': 'Operations',
    'nav.transporter.loadBoard': 'Find Loads',
    'nav.transporter.dispatch': 'Dispatch & Sync',
    'nav.transporter.fleet': 'Fleet & Docs',
    'nav.transporter.drivers': 'Drivers & DL',

    'nav.admin.commandDesk': 'Command Desk',
    'nav.admin.kyc': 'KYC & Permits',
    'nav.admin.documents': 'Document Management',
    'nav.admin.bulkFleet': 'Bulk Fleet',
    'nav.admin.disputes': 'Disputes',
    'nav.admin.escrow': 'Escrow Ledger',
    'nav.admin.archive': 'Archive Export',
    'nav.admin.certificate': 'Certificate',

    'common.printA4': 'Print A4 Summary',
    'common.generateQr': 'Generate QR Code',
    'common.placeBid': 'Place Bid',
    'common.counter': 'Counter',
    'common.accept': 'Accept',
    'common.reject': 'Reject',
    'common.viewDetails': 'View Details',
    'common.loading': 'Loading...',
    'common.close': 'Close',
    'common.save': 'Save',
    'common.approve': 'Approve',
    'common.upload': 'Upload',
    'common.detectGps': 'Detect Live GPS',
    'common.syncParivahan': 'Sync Parivahan',
    'common.syncMorth': 'Sync MoRTH',
    'common.within10km': 'Within 10 km',
    'common.sendQuotation': 'Send Bid Quotation',
    'invoice.downloadPdf': 'Download PDF Invoice',
    'invoice.previewBtn': 'View Tax Invoice',
    'invoice.sectionTitle': 'Automated GST Tax Invoice',
    'invoice.unlockedSub': 'Compiled automatically from locked freight rate, GSTINs, and verified POD.',
    'invoice.lockedSub': 'Unlocks automatically once delivery and signed POD are completed.',

    'landing.badge': 'Enterprise B2B Road Freight Marketplace · India',
    'landing.heroTitle': 'Move freight with confidence.',
    'landing.heroSubtitle':
      'Direct factory-to-fleet spot booking across India. Compare live corridor benchmarks, verify Vahan RC & Sarathi DL compliance, and release funds only against signed POD.',
    'landing.ctaPostLoad': 'Post a Load',
    'landing.ctaJoinConsignor': 'Join as Consignor (Factory)',
    'landing.ctaPostTruck': 'Post a Truck',
    'landing.ctaFindLoads': 'Join as Transporter',
    'landing.ctaBidLoads': 'Transporter: Bid on Loads',
    'landing.ctaDispatchFleet': 'Transporter: Dispatch Fleet',
    'landing.ctaFindTrucks': 'Find Available Trucks (10 km GPS)',
    'landing.ctaAdmin': 'Admin Governance Desk',
    'landing.groupServicePartner': 'Service Connect Partner (Garage / Mechanic / Parts)',
    'landing.servicePartnerSub':
      'Truck garages, mechanics, tyre & spare parts shops · Inspect, quote & invoice fleets',
    'landing.ctaJoinServicePartner': 'Join as Service Connect Partner',
    'landing.ctaServicePartnerPortal': 'Sign In: Inspect, Quote & Invoice Fleets',
    'landing.ctaServiceConnectHub': 'Service Connect (Live GPS & Repairs)',

    'login.title': 'Sign in to Golden Wheels Roadlines',
    'login.subtitle': 'Verify your Indian mobile number with a one-time passcode.',
    'login.registerTitle': 'Register on Golden Wheels Roadlines',
    'login.registerSubtitle':
      'Create your Consignor (Factory), Transporter (Fleet), or Service Connect Partner (Garage / Mechanic / Parts) account via mobile OTP.',

    'consignor.title': 'Factory Consignor Command Center',
    'consignor.subtitle': 'Post spot loads, track active bids, deposit bid-agreed escrow, and monitor POD delivery.',
    'consignor.postLoadBtn': 'Post New Load',
    'consignor.findTrucksBtn': 'Find Trucks Near Source',

    'transporter.title': 'Transporter Operations Command',
    'transporter.subtitle': 'Track active trips, corridor bids, fleet KYC readiness, and smart load matches.',
    'transporter.bidLoadsBtn': 'Find Loads',
    'transporter.dispatchBtn': 'Dispatch Fleet',
    'transporter.addVehicleBtn': 'Add Vehicle',
    'transporter.recommendedTitle': 'Recommended Loads for Your Fleet',
    'transporter.recommendedSubtitle': 'Matched using your verified truck body types, passing capacity, and corridor history.',

    'heatmap.title': 'Regional Market Heat Map',
    'heatmap.subtitle': 'Compare available spot loads against active transporters and fleet units across regions.',
    'heatmap.zoneView': 'Regional Zones',
    'heatmap.cityView': 'City Breakdown',
    'heatmap.availableLoads': 'Available Loads',
    'heatmap.activeTransporters': 'Active Transporters',
    'heatmap.readyTrucks': 'Fleet Trucks',
    'heatmap.highDemand': 'High Load Demand',
    'heatmap.balanced': 'Balanced Corridor',
    'heatmap.fleetSurplus': 'Fleet Surplus',
    'heatmap.browseLoads': 'Browse Loads',
    'heatmap.allRegions': 'All Regions',

    'loadBoard.title': 'Marketplace Live Load Board',
    'loadBoard.subtitle': 'Filter active factory spot loads across India and submit verified quotations.',

    'adminKyc.title': 'Admin KYC & Document Audit Hub',
    'adminKyc.subtitle': 'Inspect, upload, and verify Vahan RC, Sarathi DL, Permits, and POD records.',
    'adminDocs.title': 'Admin Document Management',
    'adminDocs.subtitle': 'Centralized KYC document review queue for driver licences, Vahan RC, permits, and vehicle compliance.',

    'status.OPEN': 'Open',
    'status.NEGOTIATING': 'Negotiating',
    'status.BOOKED': 'Booked',
    'status.IN_TRANSIT': 'In Transit',
    'status.DELIVERED': 'Delivered',
    'status.DISPUTED': 'Disputed',
    'status.DRAFT': 'Draft',
    'status.CANCELLED': 'Cancelled',
    'status.PENDING': 'Pending',
    'status.IN_REVIEW': 'In Review',
    'status.APPROVED': 'Approved',
    'status.REJECTED': 'Rejected',
    'status.ACCEPTED': 'Accepted',
    'status.COUNTERED': 'Countered',
    'status.WITHDRAWN': 'Withdrawn',
    'status.VERIFIED': 'Verified',
    'status.DEPOSIT': 'Escrow Deposit',
    'status.RELEASE': 'Released',
    'status.REFUND': 'Refunded',
    'status.RESOLVED': 'Resolved',
    'status.UNDER_REVIEW': 'Under Review',
  },
  hi: {
    'brand.name': 'गोल्डन व्हील्स रोडलाइन्स',
    'brand.tagline': 'संस्थागत फ्रेट और एस्क्रो एक्सचेंज',
    'nav.marketRates': 'मार्केट रेट्स',
    'nav.howItWorks': 'यह कैसे काम करता है',
    'nav.roles': 'भूमिकाएँ',
    'nav.safetyKyc': 'सुरक्षा और KYC',
    'nav.contact': 'संपर्क',
    'nav.workspace': 'कार्यक्षेत्र',
    'nav.helpCenter': 'सहायता केंद्र',
    'nav.signOut': 'लॉग आउट',
    'nav.signInOtp': 'साइन इन / OTP',
    'nav.activeRole': 'सक्रिय भूमिका',
    'nav.switchRole': 'भूमिका / खाता बदलें',

    'role.consignorDesk': 'कंसाइनर डेस्क (फैक्ट्री)',
    'role.transporterPortal': 'ट्रांसपोर्टर पोर्टल',
    'role.adminGovernance': 'एडमिन गवर्नेंस',

    'nav.consignor.dashboard': 'डैशबोर्ड',
    'nav.consignor.postLoad': 'लोड पोस्ट करें',
    'nav.consignor.findTrucks': 'ट्रक खोजें',
    'nav.consignor.liveTrips': 'लाइव ट्रिप्स',

    'nav.transporter.operations': 'संचालन',
    'nav.transporter.loadBoard': 'लोड खोजें',
    'nav.transporter.dispatch': 'डिस्पैच और सिंक',
    'nav.transporter.fleet': 'फ्लीट और दस्तावेज़',
    'nav.transporter.drivers': 'ड्राइवर और DL',

    'nav.admin.commandDesk': 'कमांड डेस्क',
    'nav.admin.kyc': 'KYC और परमिट',
    'nav.admin.documents': 'दस्तावेज़ प्रबंधन',
    'nav.admin.bulkFleet': 'बल्क फ्लीट',
    'nav.admin.disputes': 'विवाद',
    'nav.admin.escrow': 'एस्क्रो लेजर',
    'nav.admin.archive': 'आर्काइव एक्सपोर्ट',
    'nav.admin.certificate': 'प्रमाणपत्र',

    'common.printA4': 'A4 सारांश प्रिंट करें',
    'common.generateQr': 'QR कोड बनाएं',
    'common.placeBid': 'बोली लगाएं',
    'common.counter': 'काउंटर ऑफर',
    'common.accept': 'स्वीकार करें',
    'common.reject': 'अस्वीकार करें',
    'common.viewDetails': 'विवरण देखें',
    'common.loading': 'लोड हो रहा है...',
    'common.close': 'बंद करें',
    'common.save': 'सहेजें',
    'common.approve': 'मंजूर करें',
    'common.upload': 'अपलोड करें',
    'common.detectGps': 'लाइव GPS खोजें',
    'common.syncParivahan': 'परिवहन सिंक करें',
    'common.syncMorth': 'MoRTH सिंक करें',
    'common.within10km': '10 किमी के भीतर',
    'common.sendQuotation': 'बिड कोटेशन भेजें',
    'invoice.downloadPdf': 'PDF चालान डाउनलोड करें',
    'invoice.previewBtn': 'टैक्स इनवॉइस देखें',
    'invoice.sectionTitle': 'स्वचालित GST टैक्स इनवॉइस',
    'invoice.unlockedSub': 'लॉक्ड फ्रेट रेट, GSTIN और सत्यापित POD से स्वचालित रूप से तैयार।',
    'invoice.lockedSub': 'डिलीवरी और हस्ताक्षरित POD पूरा होने पर स्वचालित रूप से अनलॉक होगा।',

    'landing.badge': 'एंटरप्राइज B2B रोड फ्रेट मार्केटप्लेस · भारत',
    'landing.heroTitle': 'एस्क्रो सुरक्षा के साथ संस्थागत माल ढुलाई बुकिंग',
    'landing.heroSubtitle':
      'पूरे भारत में फैक्ट्री से सीधे ट्रक बुकिंग। लाइव कॉरिडोर रेट की तुलना करें, वाहन RC व सारथी DL सत्यापन देखें और POD मिलने पर भुगतान जारी करें।',
    'landing.ctaPostLoad': 'लोड पोस्ट करें',
    'landing.ctaJoinConsignor': 'कंसाइनर (फैक्ट्री) के रूप में जुड़ें',
    'landing.ctaPostTruck': 'ट्रक पोस्ट करें',
    'landing.ctaFindLoads': 'ट्रांसपोर्टर के रूप में जुड़ें',
    'landing.ctaBidLoads': 'ट्रांसपोर्टर: लोड पर बोली लगाएं',
    'landing.ctaDispatchFleet': 'ट्रांसपोर्टर: फ्लीट डिस्पैच',
    'landing.ctaFindTrucks': 'ट्रक खोजें (10 किमी GPS)',
    'landing.ctaAdmin': 'एडमिन गवर्नेंस डेस्क',
    'landing.groupServicePartner': 'सर्विस कनेक्ट पार्टनर (गैराज / मैकेनिक / स्पेयर पार्ट्स)',
    'landing.servicePartnerSub':
      'ट्रक गैराज, मैकेनिक, टायर व स्पेयर पार्ट्स शॉप · फ्लीट निरीक्षण, कोटेशन और GST इनवॉइस',
    'landing.ctaJoinServicePartner': 'सर्विस कनेक्ट पार्टनर बनें',
    'landing.ctaServicePartnerPortal': 'साइन इन: निरीक्षण, कोट और इनवॉइस',
    'landing.ctaServiceConnectHub': 'सर्विस कनेक्ट (लाइव GPS और रिपेयर)',

    'login.title': 'गोल्डन व्हील्स रोडलाइंस में साइन इन करें',
    'login.subtitle': 'फ़ोन OTP सत्यापन या त्वरित डेमो भूमिका चयन।',
    'login.registerTitle': 'गोल्डन व्हील्स रोडलाइंस पर पंजीकरण करें',
    'login.registerSubtitle':
      'मोबाइल OTP से कंसाइनर (फैक्ट्री), ट्रांसपोर्टर (फ्लीट) या सर्विस कनेक्ट पार्टनर (गैराज / मैकेनिक / पार्ट्स) खाता बनाएं।',

    'consignor.title': 'फैक्ट्री कंसाइनर कमांड सेंटर',
    'consignor.subtitle': 'स्पॉट लोड पोस्ट करें, बोलियां देखें, बिडिंग में तय एस्क्रो जमा करें और POD डिलीवरी ट्रैक करें।',
    'consignor.postLoadBtn': 'नया लोड पोस्ट करें',
    'consignor.findTrucksBtn': 'नज़दीकी ट्रक खोजें',

    'transporter.title': 'ट्रांसपोर्टर संचालन और फ्लीट कमांड',
    'transporter.subtitle': 'लाइव कॉरिडोर बोलियाँ, स्वचालित लोड सुझाव और KYC-सत्यापित डिस्पैच प्रबंधित करें।',
    'transporter.bidLoadsBtn': 'लोड खोजें और बोली लगाएं',
    'transporter.dispatchBtn': 'फ्लीट डिस्पैच',
    'transporter.addVehicleBtn': 'वाहन जोड़ें',
    'transporter.recommendedTitle': 'आपके फ्लीट के लिए अनुशंसित लोड',
    'transporter.recommendedSubtitle': 'आपकी ट्रक बॉडी, क्षमता और हाल के रूट इतिहास के आधार पर स्वचालित मिलान।',

    'heatmap.title': 'क्षेत्रीय मार्केट हीट मैप',
    'heatmap.subtitle': 'विभिन्न क्षेत्रों में उपलब्ध लोड बनाम सक्रिय ट्रांसपोर्टरों की तुलना कर रूट रणनीति बनाएं।',
    'heatmap.zoneView': 'क्षेत्रीय ज़ोन',
    'heatmap.cityView': 'शहरवार विवरण',
    'heatmap.availableLoads': 'उपलब्ध लोड',
    'heatmap.activeTransporters': 'सक्रिय ट्रांसपोर्टर',
    'heatmap.readyTrucks': 'फ्लीट ट्रक',
    'heatmap.highDemand': 'उच्च लोड मांग',
    'heatmap.balanced': 'संतुलित कॉरिडोर',
    'heatmap.fleetSurplus': 'अधिक फ्लीट उपलब्ध',
    'heatmap.browseLoads': 'लोड देखें',
    'heatmap.allRegions': 'सभी क्षेत्र',

    'loadBoard.title': 'मार्केटप्लेस लाइव लोड बोर्ड',
    'loadBoard.subtitle': 'पूरे भारत के सक्रिय फैक्ट्री लोड फ़िल्टर करें और सत्यापित कोटेशन भेजें।',

    'adminKyc.title': 'एडमिन KYC और दस्तावेज़ ऑडिट हब',
    'adminKyc.subtitle': 'वाहन RC, सारथी DL, परमिट और POD दस्तावेज़ देखें, अपलोड करें और सत्यापित करें।',
    'adminDocs.title': 'एडमिन दस्तावेज़ प्रबंधन',
    'adminDocs.subtitle': 'ड्राइवर लाइसेंस, वाहन RC, परमिट और वाहन अनुपालन के लंबित KYC दस्तावेज़ों की केंद्रीकृत समीक्षा करें।',

    'status.OPEN': 'खुला है',
    'status.NEGOTIATING': 'बातचीत जारी',
    'status.BOOKED': 'बुक हो गया',
    'status.IN_TRANSIT': 'रास्ते में',
    'status.DELIVERED': 'डिलीवर हो गया',
    'status.DISPUTED': 'विवादित',
    'status.DRAFT': 'ड्राफ्ट',
    'status.CANCELLED': 'रद्द',
    'status.PENDING': 'लंबित',
    'status.IN_REVIEW': 'समीक्षा में',
    'status.APPROVED': 'स्वीकृत',
    'status.REJECTED': 'अस्वीकृत',
    'status.ACCEPTED': 'स्वीकार',
    'status.COUNTERED': 'काउंटर ऑफर',
    'status.WITHDRAWN': 'वापस लिया',
    'status.VERIFIED': 'सत्यापित',
    'status.DEPOSIT': 'एस्क्रो जमा',
    'status.RELEASE': 'भुगतान जारी',
    'status.REFUND': 'रिफंड',
    'status.RESOLVED': 'सुलझाया गया',
    'status.UNDER_REVIEW': 'समीक्षाधीन',
  },
} as const;

export type TranslationKey = keyof typeof TRANSLATIONS.en;

interface I18nContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  toggleLang: () => void;
  t: (key: TranslationKey | string, fallback?: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'en',
  setLang: () => {},
  toggleLang: () => {},
  t: (key, fallback) => fallback ?? key,
});

const STORAGE_KEY = 'gw_lang';

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Language>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      return saved === 'hi' ? 'hi' : 'en';
    } catch {
      return 'en';
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // ignore storage errors
    }
    document.documentElement.lang = lang === 'hi' ? 'hi' : 'en';
  }, [lang]);

  const setLang = useCallback((next: Language) => {
    setLangState(next);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => (prev === 'en' ? 'hi' : 'en'));
  }, []);

  const t = useCallback(
    (key: TranslationKey | string, fallback?: string) => {
      const dict = TRANSLATIONS[lang] as Record<string, string>;
      const enDict = TRANSLATIONS.en as Record<string, string>;
      return dict[key] ?? enDict[key] ?? fallback ?? key;
    },
    [lang]
  );

  return (
    <I18nContext.Provider value={{ lang, setLang, toggleLang, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
