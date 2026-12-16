import { saveAuthSession, type AuthUser } from '../auth';
import { MODULE_KEYS } from '../modules/registry';

const modulos = Object.values(MODULE_KEYS);

/** Operador fictício da versão de teste. Não é uma pessoa da fábrica. */
export const DEMO_USER: AuthUser = {
  id: 'demo-visitante',
  displayName: 'Visitante de teste',
  role: 'supervisor',
  photoURL: '',
  podeLogar: true,
  setorPrincipalId: null,
  setoresAtuacao: [],
  modules: modulos,
  permissions: Object.fromEntries(modulos.map((k) => [k, 'edit' as const])),
  isSupervisor: true,
};

export const DEMO_TOKEN = 'demo-teste-local';

export function seedDemoSession(): void {
  saveAuthSession(DEMO_TOKEN, DEMO_USER);
}
