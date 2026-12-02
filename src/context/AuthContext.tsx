import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getAuthToken, setAuthToken } from '../lib/api';
import { useRouter } from '../lib/router';
import type { Company, Role, User } from '../types';

interface AuthContextValue {
  user: User | null;
  company: Company | null;
  loading: boolean;
  hydrating: boolean;
  loginDemo: (role: Role, redirectTo?: string) => Promise<void>;
  setSession: (token: string, user: User, company: Company) => void;
  markOtpVerified: (verifiedAt: string) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  company: null,
  loading: false,
  hydrating: false,
  loginDemo: async () => {},
  setSession: () => {},
  markOtpVerified: () => {},
  logout: () => {},
});

export function defaultHomeForRole(role: Role): string {
  if (role === 'CONSIGNOR') return '/consignor/dashboard';
  if (role === 'TRANSPORTER') return '/transporter/dashboard';
  if (role === 'SERVICE_PROVIDER') return '/service-provider/dashboard';
  return '/admin';
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [loading, setLoading] = useState(false);
  const [hydrating, setHydrating] = useState(() => Boolean(getAuthToken()));
  const { navigate } = useRouter();

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setHydrating(false);
      return;
    }
    let cancelled = false;
    api<{ user: User; company: Company | null }>('/auth/me')
      .then((res) => {
        if (cancelled) return;
        setUser(res.user);
        setCompany(res.company ?? null);
      })
      .catch(() => {
        if (cancelled) return;
        setAuthToken(null);
        setUser(null);
        setCompany(null);
      })
      .finally(() => {
        if (!cancelled) setHydrating(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setSession = useCallback((token: string, nextUser: User, nextCompany: Company) => {
    setAuthToken(token);
    setUser(nextUser);
    setCompany(nextCompany);
  }, []);

  const markOtpVerified = useCallback((verifiedAt: string) => {
    setUser((prev) => (prev ? { ...prev, otpVerifiedAt: verifiedAt } : prev));
  }, []);

  const loginDemo = useCallback(
    async (role: Role, redirectTo?: string) => {
      setLoading(true);
      try {
        const res = await api<{ token: string; user: User; company: Company }>('/auth/demo-signin', {
          method: 'POST',
          body: JSON.stringify({ role }),
        });
        setAuthToken(res.token);
        setUser(res.user);
        setCompany(res.company);
        navigate(redirectTo || defaultHomeForRole(res.user.role));
      } finally {
        setLoading(false);
      }
    },
    [navigate]
  );

  const logout = useCallback(() => {
    setAuthToken(null);
    setUser(null);
    setCompany(null);
    navigate('/');
  }, [navigate]);

  return (
    <AuthContext.Provider
      value={{ user, company, loading, hydrating, loginDemo, setSession, markOtpVerified, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
