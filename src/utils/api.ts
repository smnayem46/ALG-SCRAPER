/**
 * Safe JSON fetching utility that avoids crashing on HTML error responses (404/500/Vite fallback)
 */
export async function safeFetchJson<T = any>(
  input: RequestInfo | URL,
  init?: RequestInit,
  fallback: T = null as unknown as T
): Promise<T> {
  try {
    const res = await fetch(input, init);
    if (!res.ok) {
      return fallback;
    }
    const contentType = res.headers.get('content-type');
    if (contentType && !contentType.includes('application/json') && !contentType.includes('text/plain')) {
      return fallback;
    }
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('<')) {
      return fallback;
    }
    return JSON.parse(trimmed) as T;
  } catch (_err) {
    return fallback;
  }
}
