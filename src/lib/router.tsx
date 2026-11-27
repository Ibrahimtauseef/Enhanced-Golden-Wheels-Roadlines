import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

interface RouterContextValue {
  path: string;
  search: string;
  navigate: (to: string) => void;
}

const RouterContext = createContext<RouterContextValue>({
  path: '/',
  search: '',
  navigate: () => {},
});

function splitUrl(to: string): { pathname: string; search: string; hash: string } {
  const hashIdx = to.indexOf('#');
  const withoutHash = hashIdx >= 0 ? to.slice(0, hashIdx) : to;
  const hash = hashIdx >= 0 ? to.slice(hashIdx) : '';
  const qIdx = withoutHash.indexOf('?');
  const pathname = (qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash) || '/';
  const search = qIdx >= 0 ? withoutHash.slice(qIdx) : '';
  return { pathname, search, hash };
}

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const [path, setPath] = useState<string>(() => window.location.pathname || '/');
  const [search, setSearch] = useState<string>(() => window.location.search || '');

  useEffect(() => {
    const onPop = () => {
      setPath(window.location.pathname || '/');
      setSearch(window.location.search || '');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to: string) => {
    const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const { pathname, search: nextSearch, hash } = splitUrl(to);
    if (to !== currentFull) {
      window.history.pushState({}, '', to);
      setPath(pathname);
      setSearch(nextSearch);
    }
    if (hash) {
      const target = document.getElementById(hash.slice(1));
      if (target) {
        target.scrollIntoView({ behavior: 'smooth' });
        return;
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  return (
    <RouterContext.Provider value={{ path, search, navigate }}>
      {children}
    </RouterContext.Provider>
  );
}

export function useRouter() {
  return useContext(RouterContext);
}

export function Link({
  to,
  children,
  className,
  onClick,
}: {
  to: string;
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const { navigate } = useRouter();
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        e.preventDefault();
        onClick?.();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

export function matchRoute(pattern: string, currentPath: string): Record<string, string> | null {
  const cleanPattern = pattern.replace(/\/+$/, '') || '/';
  const cleanPath = currentPath.split('?')[0].replace(/\/+$/, '') || '/';
  const pParts = cleanPattern.split('/');
  const cParts = cleanPath.split('/');
  if (pParts.length !== cParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pParts.length; i++) {
    if (pParts[i].startsWith(':')) {
      params[pParts[i].slice(1)] = decodeURIComponent(cParts[i]);
    } else if (pParts[i] !== cParts[i]) {
      return null;
    }
  }
  return params;
}
