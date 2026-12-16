/**
 * Versão de teste online. Só liga quando a build pede `VITE_DEMO_MODE=true`
 * (`npm run build:demo`). A build da fábrica (`npm run build`) não define a
 * variável, então o cliente HTTP, o login e o ERP seguem iguais.
 */
export function isDemoMode(): boolean {
  return import.meta.env.VITE_DEMO_MODE === 'true';
}
