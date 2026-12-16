import { installDemoFetch } from './install';
import { seedDemoSession } from './session';

/** Chamado só pela entrada quando `VITE_DEMO_MODE=true`. A build da fábrica não importa este arquivo. */
export function bootDemo(): void {
  installDemoFetch();
  seedDemoSession();
}
