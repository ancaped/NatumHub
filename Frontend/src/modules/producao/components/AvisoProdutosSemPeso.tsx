import { useEffect, useState } from 'react';
import { apiJson } from '../../geral/lib/http';
import {
  BannerAviso,
  Card,
  CardBody,
  Drawer,
  EmptyState,
  FilterToolbar,
  StatusBadge,
  TabelaResponsiva,
} from '../../geral/components/ui';

interface ProdutoSemPeso {
  codigo: string;
  descricao: string;
  linha: string;
}

/**
 * Aviso integrado de produtos ativos sem medida na descrição ("500ML", "1KG").
 * Exibe faixa padronizada (`BannerAviso`) com contador e abertura da lista em `<Drawer>`.
 */
export default function AvisoProdutosSemPeso({ className = '' }: { className?: string }) {
  const [itens, setItens] = useState<ProdutoSemPeso[]>([]);
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');

  useEffect(() => {
    let vivo = true;
    apiJson<{ itens: ProdutoSemPeso[] }>('/api/producao/produtos-sem-peso')
      .then((r) => {
        if (vivo) setItens(Array.isArray(r?.itens) ? r.itens : []);
      })
      .catch(() => {
        /* aviso opcional: sem permissão ou rede, oculta */
      });
    return () => {
      vivo = false;
    };
  }, []);

  if (itens.length === 0) return null;

  const termo = busca.trim().toLowerCase();
  const filtrados = termo
    ? itens.filter((i) => `${i.codigo} ${i.descricao} ${i.linha}`.toLowerCase().includes(termo))
    : itens;

  return (
    <>
      <BannerAviso
        variante="alerta"
        contador={itens.length}
        mensagem={
          itens.length === 1
            ? 'produto ativo sem peso na descrição (conversão un ↔ kg indisponível)'
            : 'produtos ativos sem peso na descrição (conversão un ↔ kg indisponível)'
        }
        acaoLabel="Ver lista"
        onAcao={() => setAberto(true)}
        title="Produtos ativos cuja descrição não traz medida (ML, L, G ou KG)"
        className={className}
      />

      {aberto && (
        <Drawer
          isOpen={aberto}
          onClose={() => setAberto(false)}
          title="Produtos sem peso na descrição"
          subtitle="Sem medida (ML, L, G, KG) na descrição, o sistema não converte unidades em kg. Ajuste a descrição no ERP."
          badge={itens.length}
          size="lg"
        >
          <div className="space-y-3">
            <FilterToolbar
              search={busca}
              onSearchChange={setBusca}
              placeholder="Buscar por código, descrição ou linha…"
            />

            {filtrados.length === 0 ? (
              <EmptyState
                titulo="Nenhum produto encontrado"
                descricao="Tente limpar ou alterar o termo de busca."
              />
            ) : (
              <TabelaResponsiva
                mobileCards={filtrados.map((i) => (
                  <Card key={i.codigo}>
                    <CardBody className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-zinc-900">{i.codigo}</span>
                        <StatusBadge variante="neutro">{i.linha}</StatusBadge>
                      </div>
                      <p className="text-xs text-zinc-700 leading-snug">{i.descricao}</p>
                    </CardBody>
                  </Card>
                ))}
              >
                <thead>
                  <tr className="text-left text-zinc-600 bg-zinc-50 border-b border-zinc-200">
                    <th className="py-2 px-3 font-semibold">Código</th>
                    <th className="py-2 px-3 font-semibold">Descrição</th>
                    <th className="py-2 px-3 font-semibold">Linha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {filtrados.map((i) => (
                    <tr key={i.codigo} className="hover:bg-zinc-50/70">
                      <td className="py-2 px-3 font-mono font-semibold text-zinc-900 whitespace-nowrap">{i.codigo}</td>
                      <td className="py-2 px-3 text-zinc-800">{i.descricao}</td>
                      <td className="py-2 px-3 text-zinc-600 whitespace-nowrap">{i.linha}</td>
                    </tr>
                  ))}
                </tbody>
              </TabelaResponsiva>
            )}
          </div>
        </Drawer>
      )}
    </>
  );
}
