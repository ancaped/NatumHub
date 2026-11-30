import React, { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/http';

export interface ColaboradorResumo {
  id: string;
  displayName: string;
  fullName: string;
  podeLogar: boolean;
  setorPrincipalId: string | null;
  setoresAtuacao: string[];
  noSetor: boolean;
}

export interface SetorResumo {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  modulosPadrao: string[];
}

export function useSetoresOficiais(incluirInativos = false) {
  const [setores, setSetores] = useState<SetorResumo[]>([]);

  useEffect(() => {
    let ativo = true;
    void (async () => {
      try {
        const res = await apiFetch(
          `/auth/setores${incluirInativos ? '?incluirInativos=true' : ''}`,
        );
        if (res.ok && ativo) {
          const data = await res.json();
          if (Array.isArray(data)) setSetores(data);
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      ativo = false;
    };
  }, [incluirInativos]);

  return setores;
}

export function useColaboradores(setor?: string) {
  const [colaboradores, setColaboradores] = useState<ColaboradorResumo[]>([]);

  useEffect(() => {
    let ativo = true;
    void (async () => {
      try {
        const qs = setor ? `?setor=${encodeURIComponent(setor)}` : '';
        const res = await apiFetch(`/auth/colaboradores${qs}`);
        if (res.ok && ativo) {
          const data = await res.json();
          if (Array.isArray(data)) setColaboradores(data);
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      ativo = false;
    };
  }, [setor]);

  return colaboradores;
}

/**
 * Seletor canônico de colaborador oficial (`hub_operators`), priorizando quem atua no `setor` informado
 * e preservando valores históricos já gravados nas ordens/laudos.
 */
export default function SeletorColaborador({
  value,
  onChange,
  setor,
  placeholder = 'Selecionar colaborador…',
  className = '',
  required = false,
}: {
  value: string;
  onChange: (nome: string) => void;
  setor?: string;
  placeholder?: string;
  className?: string;
  required?: boolean;
}) {
  const lista = useColaboradores(setor);
  const doSetor = lista.filter((c) => c.noSetor);
  const outros = lista.filter((c) => !c.noSetor);
  const trimmed = value.trim();
  const temNaLista =
    trimmed !== '' &&
    lista.some((c) => c.displayName.toLowerCase() === trimmed.toLowerCase());

  return (
    <select
      value={value}
      required={required}
      onChange={(e) => onChange(e.target.value)}
      className={
        className ||
        'w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-900 min-h-11 md:min-h-9 focus:outline-none focus:ring-2 focus:ring-zinc-900'
      }
    >
      <option value="">{placeholder}</option>
      {trimmed && !temNaLista && (
        <option value={value}>{value} (registro anterior)</option>
      )}
      {setor && outros.length > 0 ? (
        <>
          {doSetor.length > 0 && (
            <optgroup label="Setor">
              {doSetor.map((c) => (
                <option key={c.id} value={c.displayName}>
                  {c.displayName}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Outros colaboradores">
            {outros.map((c) => (
              <option key={c.id} value={c.displayName}>
                {c.displayName}
              </option>
            ))}
          </optgroup>
        </>
      ) : (
        lista.map((c) => (
          <option key={c.id} value={c.displayName}>
            {c.displayName}
          </option>
        ))
      )}
    </select>
  );
}

/** Seletor de setor oficial (`pop_sectors`), preservando eventual valor legado fora da lista. */
export function SeletorSetor({
  value,
  onChange,
  placeholder = 'Selecionar setor…',
  className = '',
}: {
  value: string;
  onChange: (setorNome: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const setores = useSetoresOficiais();
  const trimmed = value.trim();
  const naLista =
    trimmed !== '' &&
    setores.some((s) => s.name.toLowerCase() === trimmed.toLowerCase() || s.id === trimmed);

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={
        className ||
        'w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm bg-white min-h-11 focus:outline-none focus:ring-2 focus:ring-zinc-900'
      }
    >
      <option value="">{placeholder}</option>
      {trimmed && !naLista && <option value={value}>{value} (legado)</option>}
      {setores.map((s) => (
        <option key={s.id} value={s.name}>
          {s.name}
        </option>
      ))}
    </select>
  );
}
