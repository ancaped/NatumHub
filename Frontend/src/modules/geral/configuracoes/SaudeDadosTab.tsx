import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiJson } from '../lib/http';
import {
  BannerAviso,
  Drawer,
  EmptyState,
  LoadingState,
  StatusBadge,
  TabelaResponsiva,
  type BadgeVariante,
} from '../components/ui';

type Severidade = 'ok' | 'aviso' | 'critico';

interface Checagem {
  chave: string;
  titulo: string;
  severidade: Severidade;
  quantidade: number;
  exemplos: string[];
  explicacao: string;
}

interface ExecucaoResumo {
  id: number;
  executadoEm: string;
  origem: string;
  criticos: number;
  avisos: number;
}

interface RespostaSaude {
  ultima: (ExecucaoResumo & { resultado?: { checagens?: Checagem[] } }) | null;
  anteriores: ExecucaoResumo[];
}

const ROTULO: Record<Severidade, string> = { ok: 'OK', aviso: 'Aviso', critico: 'Crítico' };
const ORDEM: Record<Severidade, number> = { critico: 0, aviso: 1, ok: 2 };
const VARIANTE: Record<Severidade, BadgeVariante> = {
  ok: 'sucesso',
  aviso: 'alerta',
  critico: 'erro',
};

const formatarData = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export default function SaudeDadosTab() {
  const [dados, setDados] = useState<RespostaSaude | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [checando, setChecando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aberta, setAberta] = useState<Checagem | null>(null);

  const carregar = useCallback(async () => {
    try {
      setDados(await apiJson<RespostaSaude>('/import/saude'));
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao carregar a saúde dos dados.');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const checarAgora = async () => {
    setChecando(true);
    try {
      await apiJson('/import/saude/checar', { method: 'POST' });
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao checar.');
    } finally {
      setChecando(false);
    }
  };

  const ultima = dados?.ultima ?? null;
  const checagens = [...(ultima?.resultado?.checagens ?? [])].sort(
    (a, b) => ORDEM[a.severidade] - ORDEM[b.severidade],
  );

  return (
    <div className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <h3 className="text-sm font-bold text-zinc-900">Integridade dos Dados Importados</h3>
          <p className="text-xs text-zinc-500">
            {ultima
              ? `Última checagem: ${formatarData(ultima.executadoEm)} (${ultima.origem === 'sync' ? 'após o sync' : 'manual'}) — ${ultima.criticos} crítico(s), ${ultima.avisos} aviso(s)`
              : 'Nenhuma checagem executada ainda.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void checarAgora()}
          disabled={checando}
          className="min-h-11 sm:min-h-9 px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-xs font-bold transition-all disabled:opacity-50 flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checando ? 'animate-spin' : ''}`} />
          <span>{checando ? 'Checando...' : 'Checar agora'}</span>
        </button>
      </div>

      {erro && <BannerAviso variante="erro" mensagem={erro} />}

      {carregando ? (
        <LoadingState mensagem="Carregando checagens de saúde..." />
      ) : checagens.length === 0 ? (
        !erro && (
          <EmptyState
            titulo="Nenhuma checagem registrada"
            descricao='Clique em "Checar agora" para validar inconsistências nos dados espelhados.'
          />
        )
      ) : (
        <TabelaResponsiva
          mobileCards={checagens.map((c) => (
            <button
              key={c.chave}
              type="button"
              onClick={() => setAberta(c)}
              className="w-full text-left bg-white border border-zinc-200 rounded-xl p-3.5 space-y-1.5 cursor-pointer hover:border-zinc-300"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-bold text-zinc-900">{c.titulo}</span>
                <StatusBadge variante={VARIANTE[c.severidade]}>{ROTULO[c.severidade]}</StatusBadge>
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                <span>Toque para ver detalhes</span>
                <span className="font-mono font-bold text-zinc-900">
                  {c.quantidade.toLocaleString('pt-BR')} ocorrência(s)
                </span>
              </div>
            </button>
          ))}
        >
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-zinc-50 border-b border-zinc-200 text-zinc-500 text-[11px] uppercase">
                <th className="py-2.5 px-3 font-semibold">Checagem</th>
                <th className="py-2.5 px-3 font-semibold">Situação</th>
                <th className="py-2.5 px-3 font-semibold text-right">Quantidade</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {checagens.map((c) => (
                <tr
                  key={c.chave}
                  onClick={() => setAberta(c)}
                  className="hover:bg-zinc-50 transition-colors cursor-pointer"
                >
                  <td className="py-2.5 px-3 font-semibold text-zinc-800">{c.titulo}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <StatusBadge variante={VARIANTE[c.severidade]}>{ROTULO[c.severidade]}</StatusBadge>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-zinc-900">
                    {c.quantidade.toLocaleString('pt-BR')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TabelaResponsiva>
      )}

      {aberta && (
        <Drawer
          isOpen
          onClose={() => setAberta(null)}
          title={aberta.titulo}
          badge={<StatusBadge variante={VARIANTE[aberta.severidade]}>{ROTULO[aberta.severidade]}</StatusBadge>}
          size="md"
        >
          <div className="space-y-4 p-4">
            <p className="text-sm text-zinc-700 leading-relaxed">{aberta.explicacao}</p>
            <p className="text-xs text-zinc-500">
              Quantidade: <b className="font-mono text-zinc-900">{aberta.quantidade.toLocaleString('pt-BR')}</b>
            </p>
            {aberta.exemplos.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Exemplos</p>
                <ul className="space-y-1">
                  {aberta.exemplos.map((ex, i) => (
                    <li
                      key={i}
                      className="text-xs font-mono text-zinc-700 bg-zinc-50 border border-zinc-200 rounded-lg px-2.5 py-1.5 break-all"
                    >
                      {ex}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Drawer>
      )}
    </div>
  );
}
