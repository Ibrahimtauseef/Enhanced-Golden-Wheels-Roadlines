import React, { useMemo, useState } from 'react';
import {
  Bot,
  Headphones,
  HelpCircle,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Search,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';

interface FaqItem {
  id: string;
  category: 'BIDDING' | 'TRUCKS' | 'ESCROW' | 'KYC';
  qEn: string;
  aEn: string;
  qHi: string;
  aHi: string;
}

const FAQS: FaqItem[] = [
  {
    id: 'faq-1',
    category: 'BIDDING',
    qEn: 'How does live load bidding and counteroffer negotiation work?',
    aEn: 'Consignors publish spot loads with an estimated budget. Approved transporters submit bids or counteroffers in real time with a custom escrow advance % (1%–100%, default 15%). Once accepted, that percentage locks into the Booking for escrow deposit.',
    qHi: 'लाइव लोड बिडिंग और काउंटरऑफर बातचीत कैसे काम करती है?',
    aHi: 'कंसाइनर अनुमानित बजट के साथ स्पॉट लोड पोस्ट करते हैं। सत्यापित ट्रांसपोर्टर रियल-टाइम में बोली या काउंटरऑफर के साथ एस्क्रो एडवांस % तय करते हैं। बोली स्वीकार होने पर वही % बुकिंग में लॉक हो जाता है।',
  },
  {
    id: 'faq-2',
    category: 'TRUCKS',
    qEn: 'How do I register a truck with Owner, Driver, Parivahan & MoRTH sync?',
    aEn: 'Go to Fleet & Docs → Add Vehicle. Enter Truck Owner Name & Mobile (+91), Driver Name & Mobile (+91), Vehicle Reg No, and Current GPS City (or click Detect GPS). You can sync vehicle RC via Parivahan and Driver DL via MoRTH Sarathi directly from Vehicle Details.',
    qHi: 'मालिक, ड्राइवर, परिवहन और MoRTH सिंक के साथ ट्रक कैसे पंजीकृत करें?',
    aHi: 'फ्लीट और दस्तावेज़ → नया वाहन जोड़ें पर जाएं। ट्रक मालिक का नाम व मोबाइल, ड्राइवर का नाम व मोबाइल, रजिस्ट्रेशन नंबर और लाइव GPS स्थान दर्ज करें। वाहन विवरण से परिवहन व सारथी सिंक तुरंत करें।',
  },
  {
    id: 'faq-3',
    category: 'TRUCKS',
    qEn: 'How does the 10 km GPS truck matching algorithm work?',
    aEn: 'When a consignor posts a load or searches Find Trucks, Golden Wheels computes live Haversine GPS distance from the source loading city against all registered KYC-approved trucks and highlights trucks parked within 10 km for instant direct bid quotation.',
    qHi: '10 किमी GPS ट्रक मैचिंग एल्गोरिदम कैसे काम करता है?',
    aHi: 'जब कंसाइनर लोड पोस्ट करता है या ट्रक खोजता है, तो गोल्डन व्हील्स लाइव GPS लोकेशन के आधार पर लोडिंग शहर के 10 किमी दायरे में मौजूद KYC-सत्यापित ट्रकों को तुरंत दिखाता है।',
  },
  {
    id: 'faq-4',
    category: 'ESCROW',
    qEn: 'How is the bid-agreed escrow advance & POD balance protected?',
    aEn: 'During bidding, both sides agree on an escrow advance percentage (1%–100%, default 15%). The consignor deposits that advance via Razorpay (verified by HMAC-SHA256 webhook) before dispatch, and the remaining balance is released after signed POD verification.',
    qHi: 'एस्क्रो में तय एडवांस और POD बैलेंस कैसे सुरक्षित रहता है?',
    aHi: 'बिडिंग के समय तय एडवांस प्रतिशत (1%–100%, डिफ़ॉल्ट 15%) कंसाइनर Razorpay द्वारा एस्क्रो में जमा करता है। डिलीवरी के बाद हस्ताक्षरित POD और विवाद जांच पूरी होने पर ही शेष राशि जारी होती है।',
  },
  {
    id: 'faq-5',
    category: 'KYC',
    qEn: 'What documents are required for Vahan RC and Sarathi DL clearance?',
    aEn: 'Transporters require valid Vahan RC (owner-matched), National Permit, Insurance, PUC, Chassis Pencil-Rub verification, and a Sarathi-verified Driver DL covering the vehicle class (TRANS / HMV / TRAILER).',
    qHi: 'वाहन RC और सारथी DL स्वीकृति के लिए कौन से दस्तावेज़ चाहिए?',
    aHi: 'वैध वाहन RC, नेशनल परमिट, बीमा, PUC, चेसिस पेंसिल-रब सत्यापन और ट्रक श्रेणी (HMV/TRAILER) के अनुरूप सारथी-सत्यापित ड्राइवर DL आवश्यक है।',
  },
];

interface ChatMsg {
  role: 'user' | 'assistant';
  text: string;
}

export function HelpCenterModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const [tab, setTab] = useState<'faq' | 'contact' | 'chat'>('faq');
  const [search, setSearch] = useState('');
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      role: 'assistant',
      text:
        lang === 'hi'
          ? 'नमस्ते! मैं गोल्डन व्हील्स सहायता सहायक हूँ। लोड बिडिंग, 10 किमी GPS ट्रक मिलान, या ट्रक रजिस्ट्रेशन व परिवहन सिंक के बारे में पूछें।'
          : 'Hello! I am the Golden Wheels Help Assistant. Ask me about load bidding, 10 km GPS truck matching, variable escrow advance deposits, or truck registration & Parivahan sync.',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState('');

  const filteredFaqs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return FAQS;
    return FAQS.filter(
      (f) =>
        f.qEn.toLowerCase().includes(q) ||
        f.aEn.toLowerCase().includes(q) ||
        f.qHi.toLowerCase().includes(q) ||
        f.aHi.toLowerCase().includes(q)
    );
  }, [search]);

  if (!open) return null;

  const sendChat = async (promptText?: string) => {
    const text = (promptText ?? input).trim();
    if (!text || sending) return;
    setChatError('');
    const nextHistory = [...messages, { role: 'user' as const, text }];
    setMessages(nextHistory);
    if (!promptText) setInput('');
    setSending(true);
    try {
      const res = await api<{ reply: string }>('/help/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: text,
          language: lang,
          history: messages.slice(-6),
        }),
      });
      setMessages((prev) => [...prev, { role: 'assistant', text: res.reply }]);
    } catch (err) {
      setChatError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const quickPrompts =
    lang === 'hi'
      ? [
          'लोड पर बोली कैसे लगाएं?',
          'नया ट्रक, मालिक व ड्राइवर नंबर कैसे जोड़ें?',
          'परिवहन और सारथी सिंक कैसे करें?',
          'एस्क्रो एडवांस % और POD भुगतान कैसे काम करता है?',
        ]
      : [
          'How do I place a bid on a load?',
          'How to register a truck with owner & driver phone?',
          'How does 10 km GPS matching find nearby trucks?',
          'How do Parivahan RC & MoRTH Sarathi sync work?',
        ];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#001633]/60 flex items-center justify-center p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label="Golden Wheels Help Center"
    >
      <div className="bg-white border border-[#e0e3e6] rounded-xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 bg-[#001633] text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HelpCircle className="w-5 h-5 text-[#afc7f3]" />
            <div>
              <h2 className="font-display text-base font-bold">
                {lang === 'hi' ? 'गोल्डन व्हील्स सहायता केंद्र' : 'Golden Wheels Help Center'}
              </h2>
              <p className="text-[11px] text-[#d5e3ff]">
                {lang === 'hi'
                  ? 'अक्सर पूछे जाने वाले प्रश्न, 24×7 सहायता डेस्क और त्वरित चैटबॉट'
                  : 'FAQs, 24×7 Freight Support Desk & AI Dispatch Assistant'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help center"
            className="p-1.5 rounded-lg bg-[#102b4e] hover:bg-[#1a3a66] text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 py-2.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('faq')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'faq'
                ? 'bg-[#001633] text-white'
                : 'bg-white border border-[#e0e3e6] text-[#44474e] hover:text-[#001633]'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'सामान्य प्रश्न (FAQs)' : 'FAQs'}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('chat')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'chat'
                ? 'bg-[#001633] text-white'
                : 'bg-white border border-[#e0e3e6] text-[#44474e] hover:text-[#001633]'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'सहायता चैटबॉट' : 'Support Chatbot'}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('contact')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'contact'
                ? 'bg-[#001633] text-white'
                : 'bg-white border border-[#e0e3e6] text-[#44474e] hover:text-[#001633]'
            }`}
          >
            <Headphones className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'संपर्क और हेल्पलाइन' : 'Support Contacts'}</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'faq' && (
            <div className="space-y-4">
              <div className="relative">
                <Search className="w-4 h-4 text-[#74777f] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={
                    lang === 'hi'
                      ? 'लोड बिडिंग, ट्रक रजिस्ट्रेशन, KYC खोजें...'
                      : 'Search load bidding, truck registration, Parivahan, escrow...'
                  }
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#c4c6cf] text-sm focus:outline-none focus:border-[#001633]"
                />
              </div>

              <div className="space-y-3">
                {filteredFaqs.map((faq) => (
                  <div
                    key={faq.id}
                    className="p-4 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-1.5"
                  >
                    <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                      {faq.category}
                    </div>
                    <h3 className="text-sm font-bold text-[#001633]">
                      {lang === 'hi' ? faq.qHi : faq.qEn}
                    </h3>
                    <p className="text-xs text-[#44474e] leading-relaxed">
                      {lang === 'hi' ? faq.aHi : faq.aEn}
                    </p>
                  </div>
                ))}
                {filteredFaqs.length === 0 && (
                  <div className="p-6 text-center text-xs text-[#74777f]">
                    {lang === 'hi'
                      ? 'कोई मिलता-जुलता प्रश्न नहीं मिला। चैटबॉट टैब से पूछें।'
                      : 'No matching FAQ found. Switch to the Support Chatbot tab to ask directly.'}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'contact' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                    <Phone className="w-4 h-4 text-[#3e608b]" />
                    <span>24×7 Highway Dispatch Desk</span>
                  </div>
                  <div className="font-mono text-base font-bold text-[#001633] tabular-nums">
                    1800-209-4488 / +91 22 4890 7700
                  </div>
                  <p className="text-xs text-[#44474e]">
                    Hindi, English, Marathi & Gujarati freight dispatch & emergency breakdown desk.
                  </p>
                </div>

                <div className="p-4 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                    <Mail className="w-4 h-4 text-[#3e608b]" />
                    <span>Escrow, KYC & Claims Email</span>
                  </div>
                  <div className="font-mono text-sm font-bold text-[#001633]">
                    desk@goldenwheels.in
                  </div>
                  <p className="text-xs text-[#44474e]">
                    SLA: 2 hours for live trip disputes & Vahan/Sarathi document escalations.
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-lg border border-[#e0e3e6] bg-white space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                  <MapPin className="w-4 h-4 text-[#3e608b]" />
                  <span>National Operations & Compliance HQ</span>
                </div>
                <p className="text-xs text-[#44474e]">
                  Golden Wheels Roadlines Pvt. Ltd., Plot 44, Kalamboli Logistics Park, Navi Mumbai — 410218, Maharashtra.
                </p>
                <div className="pt-1 flex items-center gap-2 text-xs text-[#218653] font-semibold">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Grievance Redressal Officer · Mon–Sat 09:00–20:00 IST</span>
                </div>
              </div>
            </div>
          )}

          {tab === 'chat' && (
            <div className="flex flex-col h-[420px]">
              <div className="flex flex-wrap gap-1.5 mb-3">
                {quickPrompts.map((qp) => (
                  <button
                    key={qp}
                    type="button"
                    onClick={() => void sendChat(qp)}
                    className="px-2.5 py-1 rounded border border-[#c4c6cf] bg-[#f7f9fc] hover:bg-[#d5e3ff]/50 text-[11px] font-medium text-[#001633] cursor-pointer"
                  >
                    {qp}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto space-y-2.5 p-3 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc]">
                {messages.map((m, i) => (
                  <div
                    key={i}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-line ${
                        m.role === 'user'
                          ? 'bg-[#001633] text-white'
                          : 'bg-white border border-[#e0e3e6] text-[#191c1e]'
                      }`}
                    >
                      {m.text}
                    </div>
                  </div>
                ))}
                {sending && (
                  <div className="text-xs text-[#74777f] italic px-2">
                    {lang === 'hi' ? 'उत्तर तैयार किया जा रहा है...' : 'Drafting answer...'}
                  </div>
                )}
              </div>

              {chatError && (
                <div className="mt-2 px-3 py-2 rounded-lg bg-[#ffdad6] border border-[#f2b8b5] text-xs text-[#ba1a1a]">
                  {chatError}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendChat();
                }}
                className="mt-3 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    lang === 'hi'
                      ? 'लोड बिडिंग या ट्रक रजिस्ट्रेशन से जुड़ा सवाल लिखें...'
                      : 'Ask about load bidding, truck registration, or GPS matching...'
                  }
                  className="flex-1 px-3 py-2 rounded-lg border border-[#c4c6cf] text-sm focus:outline-none focus:border-[#001633]"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'भेजें' : 'Send'}</span>
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
