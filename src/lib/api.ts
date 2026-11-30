const TOKEN_STORAGE_KEY = 'gw_auth_token';

function readStoredToken(): string | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage.getItem(TOKEN_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

let inMemoryToken: string | null = readStoredToken();

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
  try {
    if (typeof window !== 'undefined') {
      if (token) {
        window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
      } else {
        window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // ignore storage errors in restricted environments
  }
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  const res = await fetch(`/api${path}`, {
    ...init,
    headers,
  });
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  let parsed: unknown = undefined;
  if (text && (contentType.includes('application/json') || text.trim().startsWith('{') || text.trim().startsWith('['))) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    if (parsed && typeof parsed === 'object' && 'message' in parsed && typeof (parsed as { message?: unknown }).message === 'string') {
      msg = (parsed as { message: string }).message;
    } else if (text && !text.trim().startsWith('<')) {
      msg = text.slice(0, 180);
    }
    throw new Error(msg);
  }
  if (parsed !== undefined) {
    return parsed as T;
  }
  if (!text) {
    return {} as T;
  }
  throw new Error('Server returned an unexpected non-JSON response. Please refresh and try again.');
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  const res = await fetch(`/api${path}`, { headers });
  if (!res.ok) {
    throw new Error('Download failed.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
