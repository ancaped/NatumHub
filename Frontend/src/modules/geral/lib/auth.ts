/**
 * Autenticação local de operadores (sem Google/Firebase).
 */

import { apiJson } from './http';
import { loadConnectionConfig } from './connectionConfig';
import {
  setCachedModuleRegistry,
  type ModuleGroup,
} from './modules/registry';

const TOKEN_KEY = 'natum_auth_token';
const USER_KEY = 'natum_auth_user';

export interface AuthUser {
  id: string;
  displayName: string;
  role: string;
  photoURL: string;
  podeLogar: boolean;
  setorPrincipalId: string | null;
  setoresAtuacao: string[];
  modules: string[];
  permissions?: Record<string, 'view' | 'edit'>;
  isSupervisor: boolean;
}

export interface OperatorDetail {
  id: string;
  displayName: string;
  role: string;
  active: boolean;
  podeLogar: boolean;
  setorPrincipalId: string | null;
  setoresAtuacao: string[];
  modules: string[];
  permissions?: Record<string, 'view' | 'edit'>;
  hasPassword: boolean;
}

export interface SetorOperacional {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  modulosPadrao: string[];
}

export interface HubDevice {
  deviceId: string;
  label: string;
  lastIp?: string | null;
  lastSeen?: string | null;
  registeredBy?: string | null;
  registeredAt?: string | null;
}

export interface SetupStatus {
  needsSupervisorSetup: boolean;
  hasSupervisor: boolean;
}

export interface LoginResult {
  token: string;
  user: AuthUser;
  expiresAt: string;
}

function parsePermissions(raw: unknown): Record<string, 'view' | 'edit'> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, 'view' | 'edit'> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    out[k] = v === 'view' ? 'view' : 'edit';
  }
  return out;
}

function mapUser(raw: Record<string, unknown>): AuthUser {
  const modulesRaw = raw.modules ?? raw.module_keys;
  const modules = Array.isArray(modulesRaw) ? modulesRaw.map(String) : [];
  const role = String(raw.role ?? 'operador');
  const permissions = parsePermissions(raw.permissions);
  const setoresRaw = raw.setoresAtuacao ?? raw.setores_atuacao;
  const setorPrincipal = (raw.setorPrincipalId ?? raw.setor_principal_id) as string | null | undefined;
  return {
    id: String(raw.id ?? ''),
    displayName: String(raw.displayName ?? raw.display_name ?? ''),
    role,
    photoURL: String(raw.photoURL ?? raw.photo_url ?? ''),
    podeLogar: raw.podeLogar !== false && raw.pode_logar !== false,
    setorPrincipalId: setorPrincipal ? String(setorPrincipal) : null,
    setoresAtuacao: Array.isArray(setoresRaw) ? setoresRaw.map(String) : [],
    modules,
    permissions,
    isSupervisor: Boolean(raw.isSupervisor ?? raw.is_supervisor) || role === 'supervisor' || role === 'admin',
  };
}

function mapOperator(raw: Record<string, unknown>): OperatorDetail {
  const modulesRaw = raw.modules ?? [];
  const setoresRaw = raw.setoresAtuacao ?? raw.setores_atuacao;
  const setorPrincipal = (raw.setorPrincipalId ?? raw.setor_principal_id) as string | null | undefined;
  return {
    id: String(raw.id ?? ''),
    displayName: String(raw.displayName ?? raw.display_name ?? ''),
    role: String(raw.role ?? 'operador'),
    active: raw.active !== false,
    podeLogar: raw.podeLogar !== false && raw.pode_logar !== false,
    setorPrincipalId: setorPrincipal ? String(setorPrincipal) : null,
    setoresAtuacao: Array.isArray(setoresRaw) ? setoresRaw.map(String) : [],
    modules: Array.isArray(modulesRaw) ? modulesRaw.map(String) : [],
    permissions: parsePermissions(raw.permissions),
    hasPassword: Boolean(raw.hasPassword ?? raw.has_password),
  };
}

function mapDevice(raw: Record<string, unknown>): HubDevice {
  return {
    deviceId: String(raw.deviceId ?? raw.device_id ?? ''),
    label: String(raw.label ?? ''),
    lastIp: (raw.lastIp ?? raw.last_ip) as string | null | undefined,
    lastSeen: (raw.lastSeen ?? raw.last_seen) as string | null | undefined,
    registeredBy: (raw.registeredBy ?? raw.registered_by) as string | null | undefined,
    registeredAt: (raw.registeredAt ?? raw.registered_at) as string | null | undefined,
  };
}

function mapSetor(raw: Record<string, unknown>): SetorOperacional {
  const modsRaw = raw.modulosPadrao ?? raw.modulos_padrao;
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    sortOrder: Number(raw.sortOrder ?? raw.sort_order ?? 0),
    active: raw.active !== false,
    modulosPadrao: Array.isArray(modsRaw) ? modsRaw.map(String) : [],
  };
}

function deviceContext() {
  const cfg = loadConnectionConfig();
  return {
    deviceId: cfg.deviceId,
    deviceLabel: cfg.deviceLabel,
  };
}

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function getAuthUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthUser;
    return { ...parsed, modules: parsed.modules ?? [] };
  } catch {
    return null;
  }
}

export function clearAuthSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem('localUser');
}

export function saveAuthSession(token: string, user: AuthUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export async function fetchSetupStatus(): Promise<SetupStatus> {
  const raw = await apiJson<Record<string, unknown>>('/auth/setup-status', {
    skipAuth: true,
  } as RequestInit & { skipAuth?: boolean });
  return {
    needsSupervisorSetup: Boolean(raw.needsSupervisorSetup ?? raw.needs_supervisor_setup),
    hasSupervisor: Boolean(raw.hasSupervisor ?? raw.has_supervisor),
  };
}

export async function setupSupervisor(data: {
  displayName: string;
  password: string;
}): Promise<LoginResult> {
  const { deviceId, deviceLabel } = deviceContext();
  const res = await apiJson<{
    token: string;
    user: Record<string, unknown>;
    expiresAt?: string;
    expires_at?: string;
  }>('/auth/setup-supervisor', {
    method: 'POST',
    body: JSON.stringify({
      displayName: data.displayName.trim(),
      password: data.password,
      deviceId,
      deviceLabel,
    }),
    skipAuth: true,
  } as RequestInit & { skipAuth?: boolean });

  const user = mapUser(res.user);
  saveAuthSession(res.token, user);
  return {
    token: res.token,
    user,
    expiresAt: res.expiresAt ?? res.expires_at ?? '',
  };
}

export async function fetchModuleRegistry(): Promise<ModuleGroup[]> {
  const groups = await apiJson<ModuleGroup[]>('/auth/modules/registry');
  setCachedModuleRegistry(groups);
  return groups;
}

export async function fetchSetores(incluirInativos = false): Promise<SetorOperacional[]> {
  const q = incluirInativos ? '?incluirInativos=true' : '';
  const list = await apiJson<Array<Record<string, unknown>>>(`/auth/setores${q}`);
  return list.map(mapSetor);
}

export async function updateSetor(
  id: string,
  data: {
    name?: string;
    active?: boolean;
    modulosPadrao?: string[];
    confirmar?: boolean;
  }
): Promise<Record<string, unknown>> {
  const q = data.confirmar ? '?confirmar=true' : '';
  return apiJson<Record<string, unknown>>(`/auth/setores/${encodeURIComponent(id)}${q}`, {
    method: 'PUT',
    body: JSON.stringify({
      name: data.name,
      active: data.active,
      modulosPadrao: data.modulosPadrao,
      confirmar: data.confirmar ?? false,
    }),
  });
}

export async function fetchOperatorsManage(): Promise<OperatorDetail[]> {
  const list = await apiJson<Array<Record<string, unknown>>>('/auth/operators/manage');
  return list.map(mapOperator);
}

export async function fetchDevicesManage(): Promise<HubDevice[]> {
  const list = await apiJson<Array<Record<string, unknown>>>('/auth/devices/manage');
  return list.map(mapDevice);
}

export async function updateDeviceManage(
  deviceId: string,
  data: {
    label?: string;
    supervisorPassword: string;
  }
): Promise<HubDevice> {
  const raw = await apiJson<Record<string, unknown>>(`/auth/devices/manage/${encodeURIComponent(deviceId)}`, {
    method: 'PUT',
    body: JSON.stringify({
      label: data.label,
      supervisorPassword: data.supervisorPassword,
    }),
  });
  return mapDevice(raw);
}

export async function createOperator(data: {
  displayName: string;
  role: string;
  podeLogar?: boolean;
  setorPrincipalId?: string | null;
  setoresAtuacao?: string[];
  modules: string[];
  permissions?: Record<string, 'view' | 'edit'>;
  password?: string;
}): Promise<OperatorDetail> {
  const raw = await apiJson<Record<string, unknown>>('/auth/operators/manage', {
    method: 'POST',
    body: JSON.stringify({
      displayName: data.displayName.trim(),
      role: data.role,
      podeLogar: data.podeLogar ?? true,
      setorPrincipalId: data.setorPrincipalId ?? null,
      setoresAtuacao: data.setoresAtuacao ?? [],
      modules: data.modules,
      permissions: data.permissions,
      password: data.password,
    }),
  });
  return mapOperator(raw);
}

export async function updateOperator(
  id: string,
  data: {
    displayName: string;
    role: string;
    active: boolean;
    podeLogar?: boolean;
    setorPrincipalId?: string | null;
    setoresAtuacao?: string[];
    modules: string[];
    permissions?: Record<string, 'view' | 'edit'>;
    password?: string;
    supervisorPassword?: string;
  }
): Promise<OperatorDetail> {
  const raw = await apiJson<Record<string, unknown>>(`/auth/operators/manage/${id}`, {
    method: 'PUT',
    body: JSON.stringify({
      displayName: data.displayName.trim(),
      role: data.role,
      active: data.active,
      podeLogar: data.podeLogar ?? true,
      setorPrincipalId: data.setorPrincipalId ?? null,
      setoresAtuacao: data.setoresAtuacao ?? [],
      modules: data.modules,
      permissions: data.permissions,
      password: data.password,
      supervisorPassword: data.supervisorPassword,
    }),
  });
  return mapOperator(raw);
}

export async function deleteOperator(id: string, motivo: string): Promise<void> {
  await apiJson(`/auth/operators/manage/${encodeURIComponent(id)}?motivo=${encodeURIComponent(motivo)}`, {
    method: 'DELETE',
  });
}

export async function loginOperator(displayName: string, password: string): Promise<LoginResult> {
  const { deviceId, deviceLabel } = deviceContext();
  const res = await apiJson<{
    token: string;
    user: Record<string, unknown>;
    expiresAt?: string;
    expires_at?: string;
  }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      displayName: displayName.trim(),
      password,
      deviceId,
      deviceLabel,
    }),
    skipAuth: true,
  } as RequestInit & { skipAuth?: boolean });

  const user = mapUser(res.user);
  saveAuthSession(res.token, user);
  return {
    token: res.token,
    user,
    expiresAt: res.expiresAt ?? res.expires_at ?? '',
  };
}

export async function logoutOperator(): Promise<void> {
  const token = getAuthToken();
  try {
    if (token) {
      await apiJson('/auth/logout', { method: 'POST' });
    }
  } catch {
    // offline — limpa local mesmo assim
  }
  clearAuthSession();
}

export async function validateSession(): Promise<AuthUser | null> {
  const token = getAuthToken();
  if (!token) return null;

  try {
    const raw = await apiJson<Record<string, unknown>>('/auth/me');
    const user = mapUser(raw);
    saveAuthSession(token, user);
    return user;
  } catch {
    clearAuthSession();
    return null;
  }
}

export function isSupervisor(user: AuthUser | null): boolean {
  if (!user) return false;
  if (user.isSupervisor) return true;
  const r = user.role?.toLowerCase();
  return r === 'supervisor' || r === 'admin';
}

/** @deprecated Use isSupervisor */
export function isAdmin(user: AuthUser | null): boolean {
  return isSupervisor(user);
}

export function canSeeFeedbacks(user: AuthUser | null): boolean {
  return isSupervisor(user);
}

/** Verifica se o usuário tem permissão para visualizar o módulo */
export function canView(user: AuthUser | null, moduleKey: string): boolean {
  if (!user) return false;
  if (isSupervisor(user)) return true;
  return user.modules.includes(moduleKey);
}

/** Verifica se o usuário tem permissão para editar/alterar dados no módulo */
export function canEdit(user: AuthUser | null, moduleKey: string): boolean {
  if (!user) return false;
  if (isSupervisor(user)) return true;
  if (!user.modules.includes(moduleKey)) return false;
  return user.permissions?.[moduleKey] !== 'view';
}
