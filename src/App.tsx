import React, { useEffect, useState } from 'react';
import { AdminQuickMenu } from './components/AdminQuickMenu';
import { PublicHeader } from './components/AppShell';
import { OtpAuthCard } from './components/OtpAuthCard';
import { ToastProvider } from './components/ToastContext';
import { TransporterFleetPushService } from './components/TransporterFleetPushService';
import { AuthProvider, defaultHomeForRole, useAuth } from './context/AuthContext';
import { I18nProvider } from './context/I18nContext';
import { Link, matchRoute, RouterProvider, useRouter } from './lib/router';
import { AdminArchivePage } from './pages/AdminArchivePage';
import { AdminCertificatePage } from './pages/AdminCertificatePage';
import { AdminDisputesPage } from './pages/AdminDisputesPage';
import { AdminDocumentsPage } from './pages/AdminDocumentsPage';
import { AdminEscrowPage } from './pages/AdminEscrowPage';
import { AdminFleetPage } from './pages/AdminFleetPage';
import { AdminKycPage } from './pages/AdminKycPage';
import { AdminOverviewPage } from './pages/AdminOverviewPage';
import { AdminServiceConnectPage } from './pages/AdminServiceConnectPage';
import { AdminVehicleAuditPage } from './pages/AdminVehicleAuditPage';
import { BidManagementPage } from './pages/BidManagementPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { ConsignorDashboard } from './pages/ConsignorDashboard';
import { DispatchPage } from './pages/DispatchPage';
import { DriverGatePassPage } from './pages/DriverGatePassPage';
import { DriversPage } from './pages/DriversPage';
import { FindTrucksPage } from './pages/FindTrucksPage';
import { FleetPage } from './pages/FleetPage';
import { LandingPage } from './pages/LandingPage';
import { LoadBoardPage } from './pages/LoadBoardPage';
import { LoginPage } from './pages/LoginPage';
import { NegotiationPage } from './pages/NegotiationPage';
import { PostLoadPage } from './pages/PostLoadPage';
import { ServiceConnectHubPage } from './pages/ServiceConnectHubPage';
import { ServiceProviderDashboard } from './pages/ServiceProviderDashboard';
import { TransporterDashboard } from './pages/TransporterDashboard';
import { TripTrackingPage } from './pages/TripTrackingPage';
import { VehicleDetailPage } from './pages/VehicleDetailPage';
import type { Role } from './types';

function ProtectedRoute({
  allowedRoles,
  children,
}: {
  allowedRoles: Role[];
  children: React.ReactNode;
}) {
  const { user, hydrating } = useAuth();
  const { path, search } = useRouter();
  const fullTarget = `${path}${search}`;

  if (hydrating) {
    return (
      <div className="min-h-screen flex flex-col bg-[#f7f9fc]">
        <PublicHeader />
        <div className="flex-1 flex items-center justify-center p-6 text-sm text-[#44474e]">
          Restoring authenticated workspace...
        </div>
      </div>
    );
  }

  if (!user) {
    const defaultRole: Role =
      allowedRoles.length === 1 && allowedRoles[0] === 'ADMIN'
        ? 'ADMIN'
        : allowedRoles.includes('SERVICE_PROVIDER')
        ? 'SERVICE_PROVIDER'
        : allowedRoles.includes('TRANSPORTER')
        ? 'TRANSPORTER'
        : 'CONSIGNOR';

    return (
      <div className="min-h-screen flex flex-col bg-[#f7f9fc]">
        <PublicHeader />
        <div className="flex-1 flex items-center justify-center p-4 py-8">
          <div className="max-w-xl w-full space-y-3">
            <OtpAuthCard
              initialMode="login"
              initialRole={defaultRole}
              redirectTo={fullTarget}
              contextBanner={`Sign in or register as ${allowedRoles.join(' / ')} via mobile OTP to continue to ${path}.`}
            />
            <div className="text-center">
              <Link
                to={`/login?role=${defaultRole}&redirect=${encodeURIComponent(fullTarget)}`}
                className="text-xs font-semibold text-[#3e608b] hover:underline"
              >
                Open full Login &amp; Sandbox Role Switcher →
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!allowedRoles.includes(user.role)) {
    return (
      <div className="min-h-screen flex flex-col bg-[#f7f9fc]">
        <PublicHeader />
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="bg-white border border-[#f2b8b5] rounded-xl p-6 max-w-md w-full space-y-4">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#ba1a1a]">
              403 · Access Restricted
            </div>
            <h1 className="font-display text-xl font-bold text-[#001633]">
              Role Permission Mismatch
            </h1>
            <p className="text-sm text-[#44474e]">
              You are signed in as <strong>{user.role}</strong>, but this route is restricted to{' '}
              <strong>{allowedRoles.join(' / ')}</strong>.
            </p>
            <Link
              to={defaultHomeForRole(user.role)}
              className="inline-block px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold"
            >
              Return to My Workspace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

function AppRoutes() {
  const { path } = useRouter();

  if (path === '/' || path === '') return <LandingPage />;
  if (path === '/login') return <LoginPage />;
  const driverPassMatch = matchRoute('/driver-pass/:token', path);
  if (driverPassMatch) {
    return <DriverGatePassPage token={driverPassMatch.token} />;
  }
  if (path === '/bids') {
    return (
      <ProtectedRoute allowedRoles={['CONSIGNOR', 'TRANSPORTER', 'ADMIN']}>
        <BidManagementPage />
      </ProtectedRoute>
    );
  }

  // Consignor routes
  if (path === '/consignor/dashboard') {
    return (
      <ProtectedRoute allowedRoles={['CONSIGNOR']}>
        <ConsignorDashboard />
      </ProtectedRoute>
    );
  }
  if (path === '/consignor/post-load') {
    return (
      <ProtectedRoute allowedRoles={['CONSIGNOR']}>
        <PostLoadPage />
      </ProtectedRoute>
    );
  }
  if (path === '/consignor/trucks') {
    return (
      <ProtectedRoute allowedRoles={['CONSIGNOR', 'TRANSPORTER', 'ADMIN']}>
        <FindTrucksPage />
      </ProtectedRoute>
    );
  }
  const consignorLoadMatch = matchRoute('/consignor/loads/:id', path);
  if (consignorLoadMatch) {
    return (
      <ProtectedRoute allowedRoles={['CONSIGNOR', 'TRANSPORTER', 'ADMIN']}>
        <NegotiationPage loadId={consignorLoadMatch.id} />
      </ProtectedRoute>
    );
  }
  const negotiateMatch = matchRoute('/loads/:id/negotiate', path);
  if (negotiateMatch) {
    return (
      <ProtectedRoute allowedRoles={['CONSIGNOR', 'TRANSPORTER', 'ADMIN']}>
        <NegotiationPage loadId={negotiateMatch.id} />
      </ProtectedRoute>
    );
  }
  const checkoutMatch = matchRoute('/bookings/:id/checkout', path);
  if (checkoutMatch) {
    return (
      <ProtectedRoute allowedRoles={['CONSIGNOR']}>
        <CheckoutPage bookingId={checkoutMatch.id} />
      </ProtectedRoute>
    );
  }
  const tripMatch = matchRoute('/trips/:id', path);
  if (tripMatch) {
    return (
      <ProtectedRoute allowedRoles={['CONSIGNOR', 'TRANSPORTER', 'ADMIN']}>
        <TripTrackingPage tripId={tripMatch.id} />
      </ProtectedRoute>
    );
  }

  // Transporter routes
  if (path === '/transporter/loads') {
    return (
      <ProtectedRoute allowedRoles={['TRANSPORTER']}>
        <LoadBoardPage />
      </ProtectedRoute>
    );
  }
  if (path === '/transporter/dashboard') {
    return (
      <ProtectedRoute allowedRoles={['TRANSPORTER']}>
        <TransporterDashboard />
      </ProtectedRoute>
    );
  }
  if (path === '/transporter/dispatch') {
    return (
      <ProtectedRoute allowedRoles={['TRANSPORTER']}>
        <DispatchPage />
      </ProtectedRoute>
    );
  }
  if (path === '/transporter/drivers') {
    return (
      <ProtectedRoute allowedRoles={['TRANSPORTER', 'ADMIN']}>
        <DriversPage />
      </ProtectedRoute>
    );
  }
  if (path === '/transporter/vehicles') {
    return (
      <ProtectedRoute allowedRoles={['TRANSPORTER']}>
        <FleetPage />
      </ProtectedRoute>
    );
  }
  const transporterVehicleMatch = matchRoute('/transporter/vehicles/:id', path);
  if (transporterVehicleMatch) {
    return (
      <ProtectedRoute allowedRoles={['TRANSPORTER', 'ADMIN']}>
        <VehicleDetailPage vehicleId={transporterVehicleMatch.id} />
      </ProtectedRoute>
    );
  }

  if (path === '/service-connect') {
    return (
      <ProtectedRoute allowedRoles={['TRANSPORTER', 'ADMIN']}>
        <ServiceConnectHubPage />
      </ProtectedRoute>
    );
  }
  if (path === '/service-provider/dashboard') {
    return (
      <ProtectedRoute allowedRoles={['SERVICE_PROVIDER', 'ADMIN']}>
        <ServiceProviderDashboard />
      </ProtectedRoute>
    );
  }

  // Admin routes
  if (path === '/admin') {
    return (
      <ProtectedRoute allowedRoles={['ADMIN']}>
        <AdminOverviewPage />
      </ProtectedRoute>
    );
  }
  if (path === '/admin/service-connect') {
    return (
      <ProtectedRoute allowedRoles={['ADMIN']}>
        <AdminServiceConnectPage />
      </ProtectedRoute>
    );
  }
  if (path === '/admin/kyc') {
    return (
      <ProtectedRoute allowedRoles={['ADMIN']}>
        <AdminKycPage />
      </ProtectedRoute>
    );
  }
  if (path === '/admin/documents') {
    return (
      <ProtectedRoute allowedRoles={['ADMIN']}>
        <AdminDocumentsPage />
      </ProtectedRoute>
    );
  }
  const adminVehicleMatch = matchRoute('/admin/vehicles/:id', path);
  if (adminVehicleMatch) {
    return (
      <ProtectedRoute allowedRoles={['ADMIN']}>
        <AdminVehicleAuditPage vehicleId={adminVehicleMatch.id} />
      </ProtectedRoute>
    );
  }
  if (path === '/admin/fleet') {
    return (
      <ProtectedRoute allowedRoles={['ADMIN']}>
        <AdminFleetPage />
      </ProtectedRoute>
    );
  }
  if (path === '/admin/disputes') {
    return (
      <ProtectedRoute allowedRoles={['ADMIN']}>
        <AdminDisputesPage />
      </ProtectedRoute>
    );
  }
  if (path === '/admin/escrow') {
    return (
      <ProtectedRoute allowedRoles={['ADMIN']}>
        <AdminEscrowPage />
      </ProtectedRoute>
    );
  }
  if (path === '/admin/archive') {
    return (
      <ProtectedRoute allowedRoles={['ADMIN']}>
        <AdminArchivePage />
      </ProtectedRoute>
    );
  }
  const certMatch = matchRoute('/admin/certificates/:batch', path);
  if (certMatch) {
    return (
      <ProtectedRoute allowedRoles={['ADMIN']}>
        <AdminCertificatePage batchCode={certMatch.batch} />
      </ProtectedRoute>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#f7f9fc]">
      <PublicHeader />
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
        <div className="font-mono text-xs text-[#3e608b]">404</div>
        <h1 className="font-display text-2xl font-bold text-[#001633]">Page Not Found</h1>
        <p className="text-sm text-[#44474e]">
          The requested route <code className="font-mono">{path}</code> does not exist.
        </p>
        <Link
          to="/"
          className="px-4 py-2 rounded-lg bg-[#001633] text-white text-sm font-semibold"
        >
          Return Home
        </Link>
      </div>
    </div>
  );
}

export default function App() {
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  return (
    <RouterProvider>
      <I18nProvider>
        <ToastProvider>
          <AuthProvider>
            {mapsQuotaExceeded && (
              <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm no-print">
                <span>
                  Google Maps Platform quota reached. If you are the app owner, visit{' '}
                  <a
                    href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline font-semibold text-amber-950 hover:text-amber-800"
                  >
                    maps developer site
                  </a>{' '}
                  for instructions to update your account.
                </span>
              </div>
            )}
            <AppRoutes />
            <TransporterFleetPushService />
            <AdminQuickMenu />
          </AuthProvider>
        </ToastProvider>
      </I18nProvider>
    </RouterProvider>
  );
}
