import { demoResponse } from './router';

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function isApiRequest(raw: string): boolean {
  try {
    const url = new URL(raw, window.location.origin);
    return url.pathname === '/api' || url.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

/**
 * Troca o `fetch` do navegador só para `/api/*`. O restante (arquivos do Vite,
 * fontes, imagens) segue para a rede. A fábrica não chama isto.
 */
export function installDemoFetch(): void {
  if (typeof window === 'undefined') return;
  const marcado = window as Window & { __nexusDemoFetch?: boolean };
  if (marcado.__nexusDemoFetch) return;
  marcado.__nexusDemoFetch = true;

  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = requestUrl(input);
    if (!isApiRequest(raw)) return original(input, init);
    const method = (
      init?.method ||
      (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const body = demoResponse(method, raw);
    return new Response(JSON.stringify(body ?? null), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  };
}
