import { useEffect, useState } from 'react';
import { apiFetch } from '../../geral/lib/http';
import type { AtributosInfo } from './tipos';

const VAZIO: AtributosInfo = { produtos: {}, familiasPadrao: [] };

/** Atributos base da tabela `produtos` (E2), indexados por código; recarrega quando `gatilho` muda. */
export function useAtributos(gatilho: unknown): AtributosInfo {
  const [info, setInfo] = useState<AtributosInfo>(VAZIO);
  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const res = await apiFetch('/admin/produtos-ativos/atributos');
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelado) {
          setInfo({
            produtos: data?.produtos ?? {},
            familiasPadrao: Array.isArray(data?.familiasPadrao) ? data.familiasPadrao : [],
          });
        }
      } catch {
        /* fallback visual continua operando sem atributos extras */
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [gatilho]);
  return info;
}
