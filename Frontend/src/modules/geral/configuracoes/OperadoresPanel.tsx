import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { pedirMotivoExclusao } from '../../producao/lib/useMotivoExclusao';
import {
  Users, Plus, Loader2, Check, X, Shield, ChevronDown, ChevronUp, Save, UserX, Trash2,
  Building2, KeyRound, Sparkles,
} from 'lucide-react';
import {
  fetchOperatorsManage,
  fetchSetores,
  createOperator,
  updateOperator,
  updateSetor,
  deleteOperator,
  isSupervisor,
  type AuthUser,
  type OperatorDetail,
  type SetorOperacional,
} from '../lib/auth';
import GradePermissoes, { type ValorGrade } from './GradePermissoes';
import AgentesPanel from './AgentesPanel';
import { checkServerHealth } from '../lib/connectionConfig';
import { apiJson } from '../lib/http';
import PreviaAcaoDrawer, { type PreviaAcao } from '../../producao/gerenciamento/components/PreviaAcaoDrawer';

interface OperadoresPanelProps {
  currentUser: AuthUser | null;
  setMessage: (msg: { text: string; type: 'success' | 'error' } | null) => void;
}

interface FormState {
  displayName: string;
  role: string;
  active: boolean;
  podeLogar: boolean;
  setorPrincipalId: string | null;
  setoresAtuacao: string[];
  modules: string[];
  permissions: Record<string, 'view' | 'edit'>;
  password: string;
  passwordConfirm: string;
}

interface SetorFormState {
  name: string;
  active: boolean;
  grade: ValorGrade;
}

const EMPTY_FORM: FormState = {
  displayName: '',
  role: 'operador',
  active: true,
  podeLogar: true,
  setorPrincipalId: null,
  setoresAtuacao: [],
  modules: [],
  permissions: {},
  password: '',
  passwordConfirm: '',
};

function normalizarNivelSeguranca(role: string): 'supervisor' | 'operador' {
  const r = role.toLowerCase();
  return r === 'supervisor' || r === 'admin' ? 'supervisor' : 'operador';
}

function garantirPrincipalNosSetores(principal: string | null, setores: string[]): string[] {
  const unicos = Array.from(new Set(setores.filter(Boolean)));
  if (principal && !unicos.includes(principal)) {
    return [principal, ...unicos];
  }
  return unicos;
}

export default function OperadoresPanel({
  currentUser,
  setMessage,
}: OperadoresPanelProps) {
  const [operators, setOperators] = useState<OperatorDetail[]>([]);
  const [setores, setSetores] = useState<SetorOperacional[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showNewForm, setShowNewForm] = useState(false);
  const [showSetores, setShowSetores] = useState(false);
  const [expandedSetorId, setExpandedSetorId] = useState<string | null>(null);
  const [restricaoLigada, setRestricaoLigada] = useState<boolean | null>(null);
  const [previaDrawer, setPreviaDrawer] = useState<PreviaAcao | null>(null);

  const [newForm, setNewForm] = useState<FormState>(EMPTY_FORM);
  const [editForms, setEditForms] = useState<Record<string, FormState>>({});
  const [setorForms, setSetorForms] = useState<Record<string, SetorFormState>>({});

  const setoresById = useMemo(() => {
    const map = new Map<string, SetorOperacional>();
    for (const s of setores) map.set(s.id, s);
    return map;
  }, [setores]);

  const setoresAtivos = useMemo(() => setores.filter((s) => s.active), [setores]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const health = await checkServerHealth();
      if (!health.ok) {
        throw new Error(health.error || 'Servidor offline. Verifique a conexão deste dispositivo.');
      }
      const [ops, listaSetores] = await Promise.all([
        fetchOperatorsManage(),
        fetchSetores(true),
      ]);
      setOperators(ops);
      setSetores(listaSetores);

      const forms: Record<string, FormState> = {};
      for (const op of ops) {
        const perms: Record<string, 'view' | 'edit'> = {};
        for (const m of op.modules) {
          perms[m] = op.permissions?.[m] === 'view' ? 'view' : 'edit';
        }
        forms[op.id] = {
          displayName: op.displayName,
          role: normalizarNivelSeguranca(op.role),
          active: op.active,
          podeLogar: op.podeLogar,
          setorPrincipalId: op.setorPrincipalId,
          setoresAtuacao: garantirPrincipalNosSetores(op.setorPrincipalId, op.setoresAtuacao),
          modules: [...op.modules],
          permissions: perms,
          password: '',
          passwordConfirm: '',
        };
      }
      setEditForms(forms);

      const sForms: Record<string, SetorFormState> = {};
      for (const s of listaSetores) {
        const perms: Record<string, 'view' | 'edit'> = {};
        for (const m of s.modulosPadrao) perms[m] = 'edit';
        sForms[s.id] = {
          name: s.name,
          active: s.active,
          grade: { modules: [...s.modulosPadrao], permissions: perms },
        };
      }
      setSetorForms(sForms);
    } catch (e: any) {
      const msg = e?.message || 'Erro ao carregar usuários';
      setLoadError(msg);
      setMessage({ text: msg, type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [setMessage]);

  useEffect(() => {
    if (isSupervisor(currentUser)) load();
  }, [load, currentUser]);

  useEffect(() => {
    if (!isSupervisor(currentUser)) return;
    apiJson<{ ligada: boolean }>('/admin/permissoes/restricao-leitura')
      .then((r) => setRestricaoLigada(Boolean(r.ligada)))
      .catch(() => setRestricaoLigada(null));
  }, [currentUser]);

  if (!isSupervisor(currentUser)) {
    return null;
  }

  const aplicarModulosDoSetor = (form: FormState, setorId: string | null): FormState => {
    if (!setorId) return form;
    const setor = setoresById.get(setorId);
    if (!setor) return form;
    const perms: Record<string, 'view' | 'edit'> = {};
    for (const m of setor.modulosPadrao) {
      perms[m] = form.permissions[m] ?? 'view';
    }
    return {
      ...form,
      modules: [...setor.modulosPadrao],
      permissions: perms,
    };
  };

  const validatePasswordPair = (password: string, confirm: string, required: boolean, role?: string) => {
    if (!required && !password.trim()) return true;
    const minLen = normalizarNivelSeguranca(role ?? '') === 'supervisor' ? 8 : 4;
    if (password.length < minLen) {
      setMessage({
        text: `Senha deve ter no mínimo ${minLen} caracteres.`,
        type: 'error',
      });
      return false;
    }
    if (password !== confirm) {
      setMessage({ text: 'Senha e confirmação não conferem.', type: 'error' });
      return false;
    }
    return true;
  };

  const handleCreate = async () => {
    if (!newForm.displayName.trim()) {
      setMessage({ text: 'Informe o nome do usuário.', type: 'error' });
      return;
    }
    if (newForm.podeLogar && !validatePasswordPair(newForm.password, newForm.passwordConfirm, true, newForm.role)) {
      return;
    }
    if (!newForm.podeLogar && newForm.password.trim()) {
      if (!validatePasswordPair(newForm.password, newForm.passwordConfirm, false, newForm.role)) return;
    }
    setSaving(true);
    try {
      await createOperator({
        displayName: newForm.displayName,
        role: newForm.role,
        podeLogar: newForm.podeLogar,
        setorPrincipalId: newForm.setorPrincipalId,
        setoresAtuacao: garantirPrincipalNosSetores(newForm.setorPrincipalId, newForm.setoresAtuacao),
        modules: newForm.modules,
        permissions: newForm.permissions,
        password: newForm.podeLogar && newForm.password.trim() ? newForm.password : undefined,
      });
      setMessage({ text: 'Usuário criado com sucesso.', type: 'success' });
      setShowNewForm(false);
      setNewForm(EMPTY_FORM);
      await load();
    } catch (e: any) {
      setMessage({ text: e?.message || 'Erro ao criar usuário', type: 'error' });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 4000);
    }
  };

  const handleSave = async (op: OperatorDetail) => {
    const form = editForms[op.id];
    if (!form?.displayName.trim()) {
      setMessage({ text: 'Nome é obrigatório.', type: 'error' });
      return;
    }
    const changingPassword = Boolean(form.password.trim());
    const needsPasswordNow = form.podeLogar && !op.hasPassword && !changingPassword;
    if (needsPasswordNow) {
      setMessage({ text: 'Defina uma senha para liberar o login deste usuário.', type: 'error' });
      return;
    }
    if (!validatePasswordPair(form.password, form.passwordConfirm, changingPassword, form.role)) return;
    setSaving(true);
    try {
      await updateOperator(op.id, {
        displayName: form.displayName,
        role: form.role,
        active: form.active,
        podeLogar: form.podeLogar,
        setorPrincipalId: form.setorPrincipalId,
        setoresAtuacao: garantirPrincipalNosSetores(form.setorPrincipalId, form.setoresAtuacao),
        modules: form.modules,
        permissions: form.permissions,
        password: form.podeLogar && changingPassword ? form.password : undefined,
      });
      setMessage({
        text: changingPassword
          ? 'Usuário atualizado. Senha alterada com sucesso.'
          : 'Usuário atualizado.',
        type: 'success',
      });
      await load();
    } catch (e: any) {
      setMessage({ text: e?.message || 'Erro ao salvar usuário', type: 'error' });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 4000);
    }
  };

  const alternarRestricao = async () => {
    if (restricaoLigada === null) return;
    const ligada = !restricaoLigada;
    const chamar = (confirmar: boolean) =>
      apiJson<{ resultado: { operadoresAtivos: number; operadoresSemModulo: number; operadores: { nome: string; modulos: number }[] } }>(
        '/admin/permissoes/restricao-leitura',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ligada, confirmar }) }
      );
    try {
      const { resultado } = await chamar(false);
      setPreviaDrawer({
        titulo: ligada ? 'Ligar restrição de leitura' : 'Desligar restrição de leitura',
        confirmarRotulo: ligada ? 'Ligar' : 'Desligar',
        avisos: ligada
          ? [
              'Cada operador passa a ver só os módulos marcados para ele.',
              ...(resultado.operadoresSemModulo > 0 ? [`${resultado.operadoresSemModulo} operador(es) sem nenhum módulo ficarão sem acesso às telas.`] : []),
            ]
          : ['Todos os operadores voltam a ver todas as telas.'],
        linhas: resultado.operadores.map((o) => ({
          titulo: o.nome,
          detalhe: `${o.modulos} ${o.modulos === 1 ? 'módulo' : 'módulos'}`,
        })),
        executar: async () => {
          await chamar(true);
          setRestricaoLigada(ligada);
        },
      });
    } catch (e: any) {
      setMessage({ text: e?.message || 'Erro ao consultar a restrição de leitura', type: 'error' });
      setTimeout(() => setMessage(null), 4000);
    }
  };

  const handleSaveSetor = async (setor: SetorOperacional) => {
    const sf = setorForms[setor.id];
    if (!sf) return;
    if (!sf.name.trim()) {
      setMessage({ text: 'Nome do setor não pode ser vazio.', type: 'error' });
      return;
    }
    try {
      await updateSetor(setor.id, {
        name: sf.name.trim(),
        active: sf.active,
        modulosPadrao: sf.grade.modules,
        confirmar: false,
      });
      const linhas: { titulo: string; detalhe: string }[] = [];
      if (sf.name.trim() !== setor.name) {
        linhas.push({ titulo: 'Nome', detalhe: `${setor.name} → ${sf.name.trim()}` });
      }
      if (sf.active !== setor.active) {
        linhas.push({ titulo: 'Status', detalhe: `${setor.active ? 'Ativo' : 'Inativo'} → ${sf.active ? 'Ativo' : 'Inativo'}` });
      }
      linhas.push({
        titulo: 'Módulos padrão',
        detalhe: `${setor.modulosPadrao.length} → ${sf.grade.modules.length} módulo(s)`,
      });
      setPreviaDrawer({
        titulo: `Atualizar setor: ${setor.name}`,
        confirmarRotulo: 'Salvar Setor',
        avisos: ['Define os módulos sugeridos automaticamente ao vincular novos usuários a este setor.'],
        linhas,
        executar: async () => {
          await updateSetor(setor.id, {
            name: sf.name.trim(),
            active: sf.active,
            modulosPadrao: sf.grade.modules,
            confirmar: true,
          });
          setMessage({ text: `Setor "${sf.name.trim()}" atualizado.`, type: 'success' });
          setTimeout(() => setMessage(null), 4000);
          await load();
        },
      });
    } catch (e: any) {
      setMessage({ text: e?.message || 'Erro ao preparar alteração do setor', type: 'error' });
      setTimeout(() => setMessage(null), 4000);
    }
  };

  const handleDelete = async (op: OperatorDetail) => {
    if (currentUser?.id === op.id) {
      setMessage({ text: 'Você não pode excluir sua própria conta.', type: 'error' });
      return;
    }
    pedirMotivoExclusao({
      titulo: 'Excluir usuário',
      alvo: `Usuário "${op.displayName}"`,
      avisos: ['Sessões ativas serão encerradas. Para só bloquear o acesso, desative o usuário.'],
      executar: async (motivo) => {
        setSaving(true);
        try {
          await deleteOperator(op.id, motivo);
          setMessage({ text: 'Usuário excluído.', type: 'success' });
          if (expandedId === op.id) setExpandedId(null);
          await load();
        } finally {
          setSaving(false);
          setTimeout(() => setMessage(null), 4000);
        }
      },
    });
  };

  const updateFormState = (formKey: 'new' | string, updater: (prev: FormState) => FormState) => {
    if (formKey === 'new') {
      setNewForm(updater);
    } else {
      setEditForms((p) => (p[formKey] ? { ...p, [formKey]: updater(p[formKey]) } : p));
    }
  };

  const renderOperatorForm = (form: FormState, formKey: 'new' | string) => {
    const nivel = normalizarNivelSeguranca(form.role);
    const isSup = nivel === 'supervisor';

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Nome de usuário</label>
            <input
              type="text"
              value={form.displayName}
              onChange={(e) => updateFormState(formKey, (p) => ({ ...p, displayName: e.target.value }))}
              placeholder="Ex: João Silva"
              className="mt-1 w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-zinc-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900 focus:border-zinc-900 transition-all font-medium"
            />
          </div>
          <div>
            <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Nível de Segurança</label>
            {isSup ? (
              <div className="mt-1 w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-zinc-100 text-zinc-900 font-bold flex items-center justify-between">
                <span>Supervisor Master</span>
                <Shield className="h-4 w-4 text-zinc-700" />
              </div>
            ) : (
              <div className="mt-1 w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-zinc-50 text-zinc-800 font-semibold flex items-center justify-between">
                <span>Operador</span>
                <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-bold">Módulos & Setor</span>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
          <div>
            <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider flex items-center gap-1">
              <Building2 className="h-3 w-3" /> Setor Principal
            </label>
            <div className="mt-1 flex gap-2">
              <select
                value={form.setorPrincipalId ?? ''}
                onChange={(e) => {
                  const nextPrincipal = e.target.value || null;
                  updateFormState(formKey, (p) => {
                    const updated: FormState = {
                      ...p,
                      setorPrincipalId: nextPrincipal,
                      setoresAtuacao: garantirPrincipalNosSetores(nextPrincipal, p.setoresAtuacao),
                    };
                    if (formKey === 'new' && nextPrincipal) {
                      return aplicarModulosDoSetor(updated, nextPrincipal);
                    }
                    return updated;
                  });
                }}
                className="flex-1 border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-zinc-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900 focus:border-zinc-900 transition-all font-medium cursor-pointer"
              >
                <option value="">Sem setor definido</option>
                {setoresAtivos.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {form.setorPrincipalId && !isSup && (
                <button
                  type="button"
                  onClick={() => updateFormState(formKey, (p) => aplicarModulosDoSetor(p, p.setorPrincipalId))}
                  title="Preencher módulos padrão deste setor na grade abaixo"
                  className="shrink-0 inline-flex items-center gap-1 text-[11px] font-bold text-zinc-700 bg-zinc-100 hover:bg-zinc-200 px-3 py-2 rounded-xl cursor-pointer transition-colors"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Padrão
                </button>
              )}
            </div>
          </div>

          <div className="pt-1 sm:pt-5">
            <label className="flex items-start gap-2.5 text-sm font-bold text-zinc-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isSup ? true : form.podeLogar}
                disabled={isSup}
                onChange={(e) =>
                  updateFormState(formKey, (p) => ({
                    ...p,
                    podeLogar: e.target.checked,
                    password: e.target.checked ? p.password : '',
                    passwordConfirm: e.target.checked ? p.passwordConfirm : '',
                  }))
                }
                className="mt-0.5 rounded border-zinc-300 accent-zinc-900 h-4 w-4"
              />
              <span>
                <span className="inline-flex items-center gap-1">
                  <KeyRound className="h-3.5 w-3.5 text-zinc-500" />
                  Permitir login no Nexus
                </span>
                <span className="block text-[11px] font-normal text-zinc-500">
                  Desmarcado = cadastro operacional sem usuário na tela de login (chão de fábrica / crachá).
                </span>
              </span>
            </label>
          </div>
        </div>

        <div>
          <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">
            Setores de Atuação (múltiplos)
          </label>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {setoresAtivos.map((s) => {
              const isPrincipal = form.setorPrincipalId === s.id;
              const selected = isPrincipal || form.setoresAtuacao.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    if (isPrincipal) return;
                    updateFormState(formKey, (p) => {
                      const exists = p.setoresAtuacao.includes(s.id);
                      const next = exists
                        ? p.setoresAtuacao.filter((x) => x !== s.id)
                        : [...p.setoresAtuacao, s.id];
                      return {
                        ...p,
                        setoresAtuacao: garantirPrincipalNosSetores(p.setorPrincipalId, next),
                      };
                    });
                  }}
                  className={`text-xs font-semibold px-3 py-1.5 rounded-xl border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400'
                  } ${isPrincipal ? 'opacity-90 cursor-default' : ''}`}
                >
                  {s.name}
                  {isPrincipal ? ' · Principal' : ''}
                </button>
              );
            })}
          </div>
        </div>

        {(isSup || form.podeLogar) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">
                {formKey === 'new' ? 'Senha inicial' : 'Nova senha (opcional)'}
              </label>
              <input
                type="password"
                value={form.password}
                onChange={(e) => updateFormState(formKey, (p) => ({ ...p, password: e.target.value }))}
                placeholder={
                  isSup
                    ? (formKey === 'new' ? 'Mín. 8 caracteres' : 'Mín. 8 — vazio mantém')
                    : (formKey === 'new' ? 'Mín. 4 caracteres' : 'Deixe vazio para manter')
                }
                className="mt-1 w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-zinc-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900 focus:border-zinc-900 transition-all"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">
                Confirmar senha
              </label>
              <input
                type="password"
                value={form.passwordConfirm}
                onChange={(e) => updateFormState(formKey, (p) => ({ ...p, passwordConfirm: e.target.value }))}
                placeholder="Repita a senha"
                className="mt-1 w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-zinc-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900 focus:border-zinc-900 transition-all"
              />
            </div>
          </div>
        )}

        {formKey !== 'new' && (
          <label className="flex items-center gap-2 text-sm font-bold text-zinc-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={form.active}
              disabled={currentUser?.id === formKey}
              onChange={(e) =>
                updateFormState(formKey, (p) => ({ ...p, active: e.target.checked }))
              }
              className="rounded border-zinc-300 accent-zinc-900 text-zinc-900 focus:ring-1 focus:ring-zinc-900 h-4 w-4"
            />
            <span>Cadastro ativo</span>
            {currentUser?.id === formKey && (
              <span className="text-xs text-zinc-400 font-normal ml-1">— não pode desativar a própria conta</span>
            )}
          </label>
        )}

        {!isSup && (
          <GradePermissoes
            value={{ modules: form.modules, permissions: form.permissions }}
            onChange={(v) => updateFormState(formKey, (p) => ({ ...p, ...v }))}
          />
        )}
      </div>
    );
  };

  return (
    <div className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 shadow-sm space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-zinc-100 pb-4 gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-zinc-100 text-zinc-900 rounded-xl border border-zinc-200">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-black text-sm tracking-tight text-zinc-900">Gestão de Usuários</h3>
            <p className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider">
              Usuários, setores de atuação e permissões por módulo
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowSetores((v) => !v)}
            className="flex items-center justify-center gap-1.5 border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-bold px-3.5 py-2.5 rounded-xl transition-all cursor-pointer"
          >
            <Building2 className="h-3.5 w-3.5" />
            Setores ({setores.length})
          </button>
          <button
            type="button"
            onClick={() => setShowNewForm(!showNewForm)}
            className="flex items-center justify-center gap-1.5 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition-all shadow-2xs cursor-pointer active:scale-98"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Usuário
          </button>
        </div>
      </div>

      {restricaoLigada !== null && (
        <div className="flex items-center justify-between gap-3 border border-zinc-200 bg-zinc-50 rounded-xl px-3 py-2">
          <div>
            <div className="text-xs font-bold text-zinc-900">Restringir leitura por módulo</div>
            <p className="text-[10px] text-zinc-500 font-medium">
              Desligado: todos os operadores veem todas as telas; só gravam onde têm "editar". Ligado: cada operador só vê os módulos marcados.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={restricaoLigada}
            onClick={alternarRestricao}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer ${restricaoLigada ? 'bg-zinc-900' : 'bg-zinc-300'}`}
          >
            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${restricaoLigada ? 'left-[18px]' : 'left-0.5'}`} />
          </button>
        </div>
      )}
      {previaDrawer && <PreviaAcaoDrawer previa={previaDrawer} onClose={() => setPreviaDrawer(null)} />}

      {loading ? (
        <div className="flex items-center justify-center py-10 text-zinc-400 gap-2">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-500" />
          <span className="text-sm font-medium">Carregando usuários do sistema...</span>
        </div>
      ) : loadError ? (
        <div className="text-center py-6 space-y-3">
          <p className="text-sm text-rose-700 bg-rose-50 border border-rose-100 rounded-xl px-4 py-3 font-medium">{loadError}</p>
          <button
            onClick={load}
            className="text-xs font-bold text-zinc-700 bg-zinc-100 hover:bg-zinc-200 px-4 py-2 rounded-xl cursor-pointer transition-colors"
          >
            Tentar novamente
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {showSetores && (
            <div className="border border-zinc-300 bg-zinc-50/70 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-zinc-200 pb-2.5">
                <div>
                  <p className="text-xs font-black text-zinc-900 uppercase tracking-wider flex items-center gap-1.5">
                    <Building2 className="h-4 w-4 text-zinc-700" /> Setores Operacionais & Módulos Padrão
                  </p>
                  <p className="text-[10px] text-zinc-500">
                    Define os módulos padrão aplicados ao criar ou atualizar usuários de cada setor.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSetores(false)}
                  className="text-zinc-400 hover:text-zinc-700 p-1 rounded-lg hover:bg-zinc-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-2">
                {setores.map((setor) => {
                  const sf = setorForms[setor.id];
                  const aberto = expandedSetorId === setor.id;
                  return (
                    <div key={setor.id} className="border border-zinc-200 bg-white rounded-xl overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setExpandedSetorId(aberto ? null : setor.id)}
                        className="w-full flex items-center justify-between px-4 py-2.5 text-left hover:bg-zinc-50 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-zinc-900">{setor.name}</span>
                            <span className="text-[10px] font-mono text-zinc-400">{setor.id}</span>
                            {!setor.active && (
                              <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">
                                INATIVO
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-zinc-500">
                            {setor.modulosPadrao.length} módulo(s) padrão
                          </p>
                        </div>
                        {aberto ? <ChevronUp className="h-4 w-4 text-zinc-400" /> : <ChevronDown className="h-4 w-4 text-zinc-400" />}
                      </button>
                      {aberto && sf && (
                        <div className="border-t border-zinc-100 p-4 space-y-3 bg-zinc-50/40">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                            <div>
                              <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Nome do setor</label>
                              <input
                                type="text"
                                value={sf.name}
                                onChange={(e) =>
                                  setSetorForms((prev) => ({
                                    ...prev,
                                    [setor.id]: { ...prev[setor.id], name: e.target.value },
                                  }))
                                }
                                className="mt-1 w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900"
                              />
                            </div>
                            <label className="flex items-center gap-2 text-xs font-bold text-zinc-700 cursor-pointer pb-2">
                              <input
                                type="checkbox"
                                checked={sf.active}
                                onChange={(e) =>
                                  setSetorForms((prev) => ({
                                    ...prev,
                                    [setor.id]: { ...prev[setor.id], active: e.target.checked },
                                  }))
                                }
                                className="rounded border-zinc-300 accent-zinc-900 h-4 w-4"
                              />
                              Setor ativo
                            </label>
                          </div>
                          <GradePermissoes
                            value={sf.grade}
                            descricao="Marque quais módulos compõem o perfil padrão deste setor."
                            onChange={(next) =>
                              setSetorForms((prev) => ({
                                ...prev,
                                [setor.id]: { ...prev[setor.id], grade: next },
                              }))
                            }
                          />
                          <div className="flex justify-end pt-1">
                            <button
                              type="button"
                              onClick={() => handleSaveSetor(setor)}
                              className="flex items-center gap-1.5 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold px-4 py-2 rounded-xl cursor-pointer"
                            >
                              <Save className="h-3.5 w-3.5" />
                              Salvar Setor (Prévia)
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {showNewForm && (
            <div className="border border-zinc-300 bg-zinc-50/70 rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm animate-in fade-in duration-200">
              <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
                <p className="text-xs font-black text-zinc-900 flex items-center gap-1.5 uppercase tracking-wider">
                  <Shield className="h-4 w-4 text-zinc-700" /> Cadastrar Novo Usuário
                </p>
                <button
                  onClick={() => setShowNewForm(false)}
                  className="text-zinc-400 hover:text-zinc-600 p-1 rounded-lg hover:bg-zinc-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {renderOperatorForm(newForm, 'new')}
              <div className="flex gap-2 justify-end pt-2 border-t border-zinc-200">
                <button
                  onClick={() => setShowNewForm(false)}
                  className="text-xs font-bold text-zinc-600 px-4 py-2 rounded-xl hover:bg-zinc-100 cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleCreate}
                  disabled={saving}
                  className="flex items-center gap-1.5 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold px-5 py-2.5 rounded-xl disabled:opacity-50 cursor-pointer shadow-2xs transition-all active:scale-98"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  Cadastrar Usuário
                </button>
              </div>
            </div>
          )}

          {operators.map((op) => {
            const form = editForms[op.id];
            const isExpanded = expandedId === op.id;
            const isSelf = currentUser?.id === op.id;
            const principalNome = op.setorPrincipalId
              ? setoresById.get(op.setorPrincipalId)?.name ?? op.setorPrincipalId
              : null;

            const totalModules = op.modules.length;
            const viewCount = op.modules.filter((m) => op.permissions?.[m] === 'view').length;
            const editCount = totalModules - viewCount;

            return (
              <div
                key={op.id}
                className={`border rounded-2xl overflow-hidden transition-all duration-200 ${
                  op.active ? 'border-zinc-200/90 bg-white hover:border-zinc-300 shadow-xs' : 'border-zinc-200 bg-zinc-50/80 opacity-75'
                }`}
              >
                <button
                  onClick={() => setExpandedId(isExpanded ? null : op.id)}
                  className="w-full flex items-center justify-between px-4 sm:px-5 py-3.5 text-left hover:bg-zinc-50/60 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className={`h-9 w-9 shrink-0 rounded-xl flex items-center justify-center text-xs font-black uppercase shadow-2xs ${
                      op.active
                        ? 'bg-zinc-900 text-white'
                        : 'bg-zinc-300 text-zinc-600'
                    }`}>
                      {op.displayName.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-sm font-black text-zinc-900 truncate">
                          {op.displayName}
                        </p>
                        {isSelf && (
                          <span className="text-[10px] font-bold bg-zinc-100 text-zinc-600 px-1.5 py-0.5 rounded-md border border-zinc-200">
                            Você
                          </span>
                        )}
                        {normalizarNivelSeguranca(op.role) === 'supervisor' && (
                          <span className="text-[10px] font-bold bg-zinc-100 text-zinc-800 px-1.5 py-0.5 rounded-md border border-zinc-200">
                            Supervisor
                          </span>
                        )}
                        {principalNome && (
                          <span className="text-[10px] font-bold bg-zinc-100 text-zinc-700 px-1.5 py-0.5 rounded-md border border-zinc-200">
                            {principalNome}
                          </span>
                        )}
                        {!op.podeLogar && (
                          <span className="text-[10px] font-bold bg-zinc-100 text-zinc-500 px-1.5 py-0.5 rounded-md border border-zinc-200">
                            Sem login
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-wrap mt-0.5 text-[11px] text-zinc-500">
                        <span className="font-semibold capitalize">{normalizarNivelSeguranca(op.role)}</span>
                        <span>·</span>
                        <span className="flex items-center gap-1 font-medium">
                          <span>{totalModules} módulo(s)</span>
                          {totalModules > 0 && (
                            <span className="text-[10px] text-zinc-400">
                              ({editCount} alterar · {viewCount} ver)
                            </span>
                          )}
                        </span>
                        {op.podeLogar && !op.hasPassword && <span className="text-rose-600 font-bold">· SEM SENHA</span>}
                        {!op.active && <span className="text-amber-700 font-bold">· INATIVO</span>}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-zinc-400">
                    {isExpanded ? (
                      <ChevronUp className="h-5 w-5" />
                    ) : (
                      <ChevronDown className="h-5 w-5" />
                    )}
                  </div>
                </button>

                {isExpanded && form && (
                  <div className="px-4 sm:px-5 pb-5 border-t border-zinc-200 pt-4 space-y-4 bg-zinc-50/30">
                    {renderOperatorForm(form, op.id)}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleDelete(op)}
                        disabled={saving || isSelf}
                        className="flex items-center gap-1.5 border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-bold px-4 py-2 rounded-xl disabled:opacity-40 cursor-pointer transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Excluir Usuário
                      </button>
                      <button
                        onClick={() => handleSave(op)}
                        disabled={saving}
                        className="flex items-center gap-1.5 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold px-5 py-2.5 rounded-xl disabled:opacity-50 cursor-pointer shadow-xs transition-all active:scale-98"
                      >
                        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                        Salvar Alterações
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {operators.length === 0 && (
            <p className="text-sm text-zinc-500 text-center py-6">Nenhum usuário cadastrado.</p>
          )}

          <div className="p-3 bg-zinc-50 border border-zinc-200/80 rounded-xl text-[11px] text-zinc-500 flex items-start gap-2 mt-4">
            <UserX className="h-4 w-4 shrink-0 text-zinc-400 mt-0.5" />
            <p className="leading-relaxed">
              Usuários com login habilitado acessam com nome e senha. Usuários sem login ficam cadastrados em seus setores para vínculo operacional sem aparecer na tela de entrada. Desativar ou desligar login encerra sessões abertas imediatamente.
            </p>
          </div>
        </div>
      )}

      <AgentesPanel setMessage={setMessage} />
    </div>
  );
}
