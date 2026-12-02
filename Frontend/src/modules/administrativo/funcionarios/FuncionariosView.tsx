import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Loader2, RefreshCw, Search, Users, Circle, Plus, Building2, ShieldCheck,
} from 'lucide-react';
import { apiJson } from '../../geral/lib/http';
import { cn } from '../../geral/lib/utils';
import Drawer from '../../geral/components/ui/Drawer';
import { useSetoresOficiais } from '../../geral/components/ui/SeletorColaborador';

export interface Funcionario {
  operatorId: string;
  displayName: string;
  role: string;
  active: boolean;
  podeLogar: boolean;
  setorPrincipalId?: string | null;
  setoresAtuacao: string[];
  fullName: string;
  cpf?: string | null;
  phone?: string | null;
  email?: string | null;
  birthDate?: string | null;
  hireDate?: string | null;
  addressStreet?: string | null;
  addressNumber?: string | null;
  addressComplement?: string | null;
  addressNeighborhood?: string | null;
  addressCity?: string | null;
  addressState?: string | null;
  addressZip?: string | null;
  notes?: string | null;
  updatedAt?: string | null;
  lastSessionAt?: string | null;
  sessionActive: boolean;
  modules: string[];
}

interface ActivityEvent {
  id: string;
  createdAt: string;
  action: string;
  summary: string;
  moduleKey?: string | null;
  requestPath?: string | null;
}

interface ProfileForm {
  displayName: string;
  podeLogar: boolean;
  setorPrincipalId: string;
  setoresAtuacao: string[];
  fullName: string;
  cpf: string;
  phone: string;
  email: string;
  birthDate: string;
  hireDate: string;
  addressStreet: string;
  addressNumber: string;
  addressComplement: string;
  addressNeighborhood: string;
  addressCity: string;
  addressState: string;
  addressZip: string;
  notes: string;
}

function emptyForm(): ProfileForm {
  return {
    displayName: '',
    podeLogar: false,
    setorPrincipalId: '',
    setoresAtuacao: [],
    fullName: '',
    cpf: '',
    phone: '',
    email: '',
    birthDate: '',
    hireDate: '',
    addressStreet: '',
    addressNumber: '',
    addressComplement: '',
    addressNeighborhood: '',
    addressCity: '',
    addressState: '',
    addressZip: '',
    notes: '',
  };
}

function toForm(f: Funcionario): ProfileForm {
  return {
    displayName: f.displayName || '',
    podeLogar: f.podeLogar ?? true,
    setorPrincipalId: f.setorPrincipalId || '',
    setoresAtuacao: Array.isArray(f.setoresAtuacao) ? f.setoresAtuacao : [],
    fullName: f.fullName || '',
    cpf: f.cpf || '',
    phone: f.phone || '',
    email: f.email || '',
    birthDate: f.birthDate || '',
    hireDate: f.hireDate || '',
    addressStreet: f.addressStreet || '',
    addressNumber: f.addressNumber || '',
    addressComplement: f.addressComplement || '',
    addressNeighborhood: f.addressNeighborhood || '',
    addressCity: f.addressCity || '',
    addressState: f.addressState || '',
    addressZip: f.addressZip || '',
    notes: f.notes || '',
  };
}

function Field({
  label, value, onChange, type = 'text', className, placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  className?: string;
  placeholder?: string;
}) {
  return (
    <label className={cn('block space-y-1', className)}>
      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zinc-900"
      />
    </label>
  );
}

interface Props {
  onBackToHub: () => void;
}

export default function FuncionariosView({ onBackToHub: _ }: Props) {
  const [rows, setRows] = useState<Funcionario[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Funcionario | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const setoresOficiais = useSetoresOficiais();
  const nomeSetor = useCallback(
    (id?: string | null) => setoresOficiais.find((s) => s.id === id)?.name || id || '',
    [setoresOficiais],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiJson<Funcionario[]>('/administrativo/funcionarios');
      setRows(Array.isArray(data) ? data : []);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar funcionários');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openDrawer = async (f: Funcionario) => {
    setCreatingNew(false);
    setSelected(f);
    setForm(toForm(f));
    setActivity([]);
    try {
      const ev = await apiJson<ActivityEvent[]>(
        `/administrativo/funcionarios/${encodeURIComponent(f.operatorId)}/activity?limit=30`,
      );
      setActivity(Array.isArray(ev) ? ev : []);
    } catch {
      setActivity([]);
    }
  };

  const openNewColaborador = () => {
    setSelected(null);
    setCreatingNew(true);
    setForm(emptyForm());
    setActivity([]);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.displayName, r.fullName, r.cpf, r.email, r.phone, r.role, ...r.setoresAtuacao.map(nomeSetor)]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [rows, search, nomeSetor]);

  const toggleSetor = (sectorId: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const tem = prev.setoresAtuacao.includes(sectorId);
      const next = tem
        ? prev.setoresAtuacao.filter((id) => id !== sectorId)
        : [...prev.setoresAtuacao, sectorId];
      const nextPrincipal =
        tem && prev.setorPrincipalId === sectorId ? next[0] || '' : prev.setorPrincipalId;
      return { ...prev, setoresAtuacao: next, setorPrincipalId: nextPrincipal };
    });
  };

  const setSetorPrincipal = (sectorId: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const nextSetores =
        sectorId && !prev.setoresAtuacao.includes(sectorId)
          ? [sectorId, ...prev.setoresAtuacao]
          : prev.setoresAtuacao;
      return { ...prev, setorPrincipalId: sectorId, setoresAtuacao: nextSetores };
    });
  };

  const save = async () => {
    if (!form) return;
    if (creatingNew && !form.displayName.trim()) {
      setMsg({ text: 'Informe o nome de exibição do colaborador.', type: 'error' });
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      if (creatingNew) {
        const created = await apiJson<Funcionario>('/administrativo/funcionarios', {
          method: 'POST',
          body: JSON.stringify({
            displayName: form.displayName.trim(),
            podeLogar: form.podeLogar,
            setorPrincipalId: form.setorPrincipalId || null,
            setoresAtuacao: form.setoresAtuacao,
            fullName: form.fullName.trim() || form.displayName.trim(),
            cpf: form.cpf.trim() || null,
            phone: form.phone.trim() || null,
            email: form.email.trim() || null,
            notes: form.notes.trim() || null,
          }),
        });
        setCreatingNew(false);
        setSelected(created);
        setForm(toForm(created));
        setMsg({ text: 'Colaborador cadastrado.', type: 'success' });
      } else if (selected) {
        const updated = await apiJson<Funcionario>(
          `/administrativo/funcionarios/${encodeURIComponent(selected.operatorId)}`,
          {
            method: 'PUT',
            body: JSON.stringify(form),
          },
        );
        setSelected(updated);
        setForm(toForm(updated));
        setMsg({ text: 'Perfil e setores atualizados.', type: 'success' });
      }
      await load();
    } catch (e: unknown) {
      setMsg({
        text: e instanceof Error ? e.message : 'Erro ao salvar',
        type: 'error',
      });
    } finally {
      setSaving(false);
      setTimeout(() => setMsg(null), 3500);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-50 flex flex-col">
      <header className="bg-white border-b border-zinc-200 px-4 sm:px-6 py-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <Users className="h-5 w-5 text-zinc-700" />
          <h1 className="text-lg font-bold text-zinc-900">Funcionários e Colaboradores</h1>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3 py-2 text-xs font-bold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar
          </button>
          <button
            type="button"
            onClick={openNewColaborador}
            className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-zinc-800 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Colaborador
          </button>
        </div>
      </header>

      <main className="flex-1 p-3 sm:p-6 max-w-6xl mx-auto w-full space-y-4">
        <p className="text-sm text-zinc-500">
          Cadastro único de colaboradores (com ou sem login) e setores de atuação usados nos módulos do Nexus.
        </p>

        {msg && (
          <div
            className={cn(
              'rounded-xl border px-4 py-3 text-sm font-bold',
              msg.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800',
            )}
          >
            {msg.text}
          </div>
        )}

        <div className="flex items-center gap-2 bg-white border border-zinc-200 rounded-xl px-3 py-2 max-w-md">
          <Search className="h-4 w-4 text-zinc-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar nome, setor, CPF, e-mail…"
            className="flex-1 text-sm bg-transparent border-none focus:outline-none"
          />
        </div>

        {loading ? (
          <div className="flex items-center gap-2 text-sm text-zinc-500 py-10">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando…
          </div>
        ) : error ? (
          <p className="text-sm text-rose-700 bg-rose-50 border border-rose-100 rounded-xl px-4 py-3">{error}</p>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="space-y-2 md:hidden">
              {filtered.map((f) => (
                <button
                  key={f.operatorId}
                  type="button"
                  onClick={() => void openDrawer(f)}
                  className="w-full text-left bg-white border border-zinc-200 rounded-2xl p-4 space-y-2 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-zinc-900 truncate">{f.displayName}</p>
                      {f.fullName && f.fullName !== f.displayName && (
                        <p className="text-xs text-zinc-500 truncate">{f.fullName}</p>
                      )}
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                        f.podeLogar
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-zinc-100 text-zinc-600 border border-zinc-200',
                      )}
                    >
                      {f.podeLogar ? 'Login ativo' : 'Sem login'}
                    </span>
                  </div>
                  {f.setoresAtuacao.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {f.setoresAtuacao.map((sid) => (
                        <span
                          key={sid}
                          className="rounded-md bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-700"
                        >
                          {nomeSetor(sid)}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              ))}
              {filtered.length === 0 && (
                <p className="text-center text-sm text-zinc-500 py-8">Nenhum colaborador encontrado.</p>
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block bg-white border border-zinc-200 rounded-2xl overflow-hidden shadow-sm">
              <table className="w-full text-sm">
                <thead className="bg-zinc-50 text-left text-[10px] uppercase tracking-wide text-zinc-500">
                  <tr>
                    <th className="px-4 py-3">Sessão</th>
                    <th className="px-4 py-3">Colaborador</th>
                    <th className="px-4 py-3">Nome completo</th>
                    <th className="px-4 py-3">Setores</th>
                    <th className="px-4 py-3">Acesso</th>
                    <th className="px-4 py-3">Contato</th>
                    <th className="px-4 py-3">Última sessão</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((f) => (
                    <tr
                      key={f.operatorId}
                      onClick={() => void openDrawer(f)}
                      className="border-t border-zinc-50 hover:bg-zinc-50 cursor-pointer"
                    >
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 text-[10px] font-bold uppercase',
                            f.sessionActive ? 'text-emerald-700' : 'text-zinc-400',
                          )}
                        >
                          <Circle className={cn('h-2 w-2 fill-current', f.sessionActive ? 'text-emerald-500' : 'text-zinc-300')} />
                          {f.sessionActive ? 'Online' : 'Off'}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold text-zinc-900">{f.displayName}</td>
                      <td className="px-4 py-3 text-zinc-700">{f.fullName || '—'}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {f.setoresAtuacao.length > 0 ? (
                            f.setoresAtuacao.map((sid) => (
                              <span
                                key={sid}
                                className={cn(
                                  'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                                  sid === f.setorPrincipalId
                                    ? 'bg-zinc-900 text-white'
                                    : 'bg-zinc-100 text-zinc-700',
                                )}
                              >
                                {nomeSetor(sid)}
                              </span>
                            ))
                          ) : (
                            <span className="text-xs text-zinc-400">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[10px] font-bold',
                            f.podeLogar
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-zinc-100 text-zinc-600 border border-zinc-200',
                          )}
                        >
                          {f.podeLogar ? `${f.role} · Login` : 'Sem login'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-600">
                        {[f.phone, f.email].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-500 whitespace-nowrap">
                        {f.lastSessionAt
                          ? new Date(f.lastSessionAt.includes('T') ? f.lastSessionAt : `${f.lastSessionAt}Z`).toLocaleString('pt-BR')
                          : '—'}
                      </td>
                    </tr>
                  ))}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-sm text-zinc-500">
                        Nenhum colaborador encontrado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>

      {(selected || creatingNew) && form && (
        <Drawer
          onClose={() => {
            setSelected(null);
            setCreatingNew(false);
          }}
          title={creatingNew ? 'Novo Colaborador' : selected!.displayName}
          subtitle={
            creatingNew
              ? 'Cadastro em hub_operators para atuação nos setores'
              : `${selected!.role} · ${selected!.active ? 'ativo' : 'inativo'} · ${selected!.modules.length} módulos`
          }
          size="lg"
          footer={
            <>
              <button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setCreatingNew(false);
                }}
                className="px-4 py-2 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-650 hover:bg-zinc-50 cursor-pointer"
              >
                Fechar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="px-4 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {creatingNew ? 'Cadastrar colaborador' : 'Salvar perfil'}
              </button>
            </>
          }
        >
          <div className="space-y-5">
            {/* Atuação e Acesso */}
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 space-y-3">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-600">
                <Building2 className="h-3.5 w-3.5" /> Setores de atuação e login
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field
                  label="Nome de exibição *"
                  value={form.displayName}
                  onChange={(v) => setForm((p) => (p ? { ...p, displayName: v } : p))}
                  placeholder="Ex: Maria (Kits)"
                />
                <label className="block space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                    Setor principal
                  </span>
                  <select
                    value={form.setorPrincipalId}
                    onChange={(e) => setSetorPrincipal(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zinc-900"
                  >
                    <option value="">Sem setor principal</option>
                    {setoresOficiais.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">
                  Setores em que aparece nos seletores
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {setoresOficiais.map((s) => {
                    const marcado = form.setoresAtuacao.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleSetor(s.id)}
                        className={cn(
                          'rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors',
                          marcado
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100',
                        )}
                      >
                        {s.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-white p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.podeLogar}
                  onChange={(e) =>
                    setForm((p) => (p ? { ...p, podeLogar: e.target.checked } : p))
                  }
                  className="h-4 w-4 accent-zinc-900"
                />
                <div className="text-xs">
                  <span className="font-bold text-zinc-900 flex items-center gap-1">
                    <ShieldCheck className="h-3.5 w-3.5 text-zinc-500" />
                    Pode fazer login no sistema
                  </span>
                  <span className="text-zinc-500">
                    Desmarque para operadores só de chão de fábrica (Kits, Expedição, CQ).
                  </span>
                </div>
              </label>
            </div>

            {/* Dados RH */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field
                label="Nome completo"
                value={form.fullName}
                onChange={(v) => setForm((p) => (p ? { ...p, fullName: v } : p))}
                className="sm:col-span-2"
              />
              <Field label="CPF" value={form.cpf} onChange={(v) => setForm((p) => (p ? { ...p, cpf: v } : p))} />
              <Field label="Telefone" value={form.phone} onChange={(v) => setForm((p) => (p ? { ...p, phone: v } : p))} />
              <Field label="E-mail" value={form.email} onChange={(v) => setForm((p) => (p ? { ...p, email: v } : p))} className="sm:col-span-2" />
              <Field label="Nascimento" value={form.birthDate} onChange={(v) => setForm((p) => (p ? { ...p, birthDate: v } : p))} type="date" />
              <Field label="Admissão" value={form.hireDate} onChange={(v) => setForm((p) => (p ? { ...p, hireDate: v } : p))} type="date" />
              <Field label="Rua" value={form.addressStreet} onChange={(v) => setForm((p) => (p ? { ...p, addressStreet: v } : p))} className="sm:col-span-2" />
              <Field label="Número" value={form.addressNumber} onChange={(v) => setForm((p) => (p ? { ...p, addressNumber: v } : p))} />
              <Field label="Complemento" value={form.addressComplement} onChange={(v) => setForm((p) => (p ? { ...p, addressComplement: v } : p))} />
              <Field label="Bairro" value={form.addressNeighborhood} onChange={(v) => setForm((p) => (p ? { ...p, addressNeighborhood: v } : p))} />
              <Field label="Cidade" value={form.addressCity} onChange={(v) => setForm((p) => (p ? { ...p, addressCity: v } : p))} />
              <Field label="UF" value={form.addressState} onChange={(v) => setForm((p) => (p ? { ...p, addressState: v } : p))} />
              <Field label="CEP" value={form.addressZip} onChange={(v) => setForm((p) => (p ? { ...p, addressZip: v } : p))} />
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Observações</span>
                <textarea
                  value={form.notes}
                  onChange={(e) => setForm((p) => (p ? { ...p, notes: e.target.value } : p))}
                  rows={3}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zinc-900"
                />
              </label>
            </div>

            {!creatingNew && (
              <div className="border-t border-zinc-100 pt-4 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">Atividade recente</h3>
                {activity.length === 0 ? (
                  <p className="text-xs text-zinc-400">Nenhum evento de auditoria.</p>
                ) : (
                  <ul className="space-y-2 max-h-48 overflow-auto">
                    {activity.map((ev) => (
                      <li key={ev.id} className="rounded-lg border border-zinc-100 px-3 py-2 text-xs">
                        <div className="flex justify-between gap-2 text-zinc-400">
                          <span>{new Date(ev.createdAt).toLocaleString('pt-BR')}</span>
                          <span className="font-bold uppercase">{ev.action}</span>
                        </div>
                        <p className="text-zinc-700 mt-0.5">{ev.summary}</p>
                        {ev.moduleKey && <p className="text-zinc-400 mt-0.5">{ev.moduleKey}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </Drawer>
      )}
    </div>
  );
}
