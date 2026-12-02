import { ArrowRight, Building2, Gavel, Send, ShieldCheck, Truck, Wrench } from 'lucide-react';
import { PublicHeader } from '../components/AppShell';
import { isRedirectAllowedForRole, OtpAuthCard, type AuthMode } from '../components/OtpAuthCard';
import { useToast } from '../components/ToastContext';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../lib/router';
import type { Role } from '../types';

const REASON_MESSAGES: Record<string, string> = {
  'post-truck':
    'Sign in or register as a Transporter (Truck Owner / Fleet) to post and verify your truck.',
  'post-load':
    'Sign in or register as a Consignor (Factory / Shipper) to publish a new cargo load.',
  'join-transporter':
    'Register as a Transporter (Truck Owner / Fleet) with your mobile OTP to browse and bid on live loads.',
  'bid-loads':
    'Sign in or register as a Transporter to view the live load board and submit quotations.',
  dispatch:
    'Sign in or register as a Transporter to assign verified trucks and drivers for dispatch.',
  'find-trucks':
    'Sign in or register as a Consignor (Factory / Shipper) to search available trucks within 10 km GPS.',
  'service-partner':
    'Sign in or register as a Service Connect Partner (Truck garage, mechanic, tyre & spare parts shop) to inspect, quote & invoice fleets.',
  'service-connect-fleet':
    'Sign in or register as a Transporter (Truck Owner / Fleet) to view live GPS telemetry, nearby workshops, and fleet repair jobs.',
  admin:
    'Sign in with an authorized Admin Governance mobile number (e.g. 9810099001) to open the Admin Desk.',
};

export function LoginPage() {
  const { loginDemo } = useAuth();
  const { search } = useRouter();
  const { pushToast } = useToast();

  const params = new URLSearchParams(search);
  const rawMode = params.get('mode');
  const rawRole = params.get('role');
  const rawRedirect = params.get('redirect') || undefined;
  const rawReason = params.get('reason') || '';

  const initialMode: AuthMode = rawMode === 'register' ? 'register' : 'login';
  const initialRole: Role =
    rawRole === 'ADMIN'
      ? 'ADMIN'
      : rawRole === 'SERVICE_PROVIDER'
      ? 'SERVICE_PROVIDER'
      : rawRole === 'TRANSPORTER'
      ? 'TRANSPORTER'
      : 'CONSIGNOR';

  const contextBanner =
    REASON_MESSAGES[rawReason] ||
    (rawRedirect
      ? 'Sign in or register with your mobile number via OTP to continue.'
      : undefined);

  const quickLogin = async (targetRole: Role, explicitDest?: string) => {
    try {
      const dest =
        explicitDest ??
        (isRedirectAllowedForRole(rawRedirect, targetRole) ? rawRedirect : undefined);
      await loginDemo(targetRole, dest);
      pushToast(`Signed in to ${targetRole} workspace`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#f7f9fc]">
      <PublicHeader />

      <main className="flex-1 max-w-[1040px] mx-auto w-full px-4 sm:px-8 py-4 sm:py-10 pb-28 sm:pb-10 grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
        {/* OTP Sign-In & Registration Panel */}
        <div className="lg:col-span-7">
          <OtpAuthCard
            initialMode={initialMode}
            initialRole={initialRole}
            redirectTo={rawRedirect}
            contextBanner={contextBanner}
          />
        </div>

        {/* Role Sandbox Switcher */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-[#e0e3e6] rounded-xl p-6">
            <h2 className="font-display text-base font-bold text-[#001633]">
              Quick Role Access (Evaluation Sandbox)
            </h2>
            <p className="mt-1 text-xs text-[#44474e]">
              Jump directly into any of the four role workspaces with pre-seeded Indian freight &amp;
              workshop records.
            </p>

            <div className="mt-4 space-y-3">
              <button
                type="button"
                onClick={() => void quickLogin('CONSIGNOR')}
                className="w-full p-3.5 rounded-lg border border-[#e0e3e6] hover:border-[#001633] hover:bg-[#f7f9fc] flex items-center justify-between text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <Building2 className="w-5 h-5 text-[#001633] shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-[#001633]">
                      Consignor (Factory)
                    </div>
                    <div className="text-xs text-[#44474e]">Bharat Steel Works Pvt. Ltd.</div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#3e608b]" />
              </button>

              <div className="rounded-lg border border-[#e0e3e6] overflow-hidden">
                <button
                  type="button"
                  onClick={() => void quickLogin('TRANSPORTER')}
                  className="w-full p-3.5 hover:bg-[#f7f9fc] flex items-center justify-between text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <Truck className="w-5 h-5 text-[#3e608b] shrink-0" />
                    <div>
                      <div className="text-sm font-semibold text-[#001633]">Transporter</div>
                      <div className="text-xs text-[#44474e]">
                        Bid on loads &amp; dispatch fleet · Mahadev Roadways &amp; Fleet
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#3e608b]" />
                </button>
                <div className="px-3.5 py-2 bg-[#f7f9fc] border-t border-[#e0e3e6] flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void quickLogin('TRANSPORTER', '/transporter/loads')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#c4c6cf] bg-white hover:border-[#001633] text-xs font-semibold text-[#001633] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Gavel className="w-3.5 h-3.5 text-[#da7912]" />
                    <span>Bid on Loads</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void quickLogin('TRANSPORTER', '/transporter/dispatch')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#c4c6cf] bg-white hover:border-[#001633] text-xs font-semibold text-[#001633] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5 text-[#3e608b]" />
                    <span>Dispatch Fleet</span>
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void quickLogin('SERVICE_PROVIDER')}
                className="w-full p-3.5 rounded-lg border border-[#ffb77d] bg-[#fff3e6]/45 hover:border-[#9e5305] hover:bg-[#fff3e6]/80 flex items-center justify-between text-left transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-3">
                  <Wrench className="w-5 h-5 text-[#9e5305] shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-[#001633]">
                      Service Connect Partner (Garage / Mechanic / Parts)
                    </div>
                    <div className="text-xs text-[#44474e]">
                      Truck garages, mechanics, tyre &amp; spare parts shops · Inspect, quote &amp; invoice fleets
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#9e5305] shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => void quickLogin('ADMIN')}
                className="w-full p-3.5 rounded-lg border border-[#e0e3e6] hover:border-[#001633] hover:bg-[#f7f9fc] flex items-center justify-between text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <ShieldCheck className="w-5 h-5 text-[#218653] shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-[#001633]">Admin Governance</div>
                    <div className="text-xs text-[#44474e]">Golden Wheels Governance Desk</div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#3e608b]" />
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
