import { apiFetch } from '../../../geral/lib/http';
import React, { useState, useEffect, useMemo } from 'react';
import { Search, Trash2, Edit2, Plus, EyeOff, Save, ArrowUpDown, ArrowUp, ArrowDown, Info, Calendar, Layers, ClipboardList, ArrowRightLeft, Box } from 'lucide-react';
import { api } from '../../../geral/lib/api';
import { Item, Category } from '../../../geral/lib/types';
import Drawer from '../../../geral/components/ui/Drawer';
import { MovimentacaoInsumoTab } from '../../../estoque/components/MovimentacaoInsumoTab';
import PreviaAcaoDrawer, { type PreviaAcao } from '../../../producao/gerenciamento/components/PreviaAcaoDrawer';
import { pedirMotivoExclusao } from '../../../producao/lib/useMotivoExclusao';
import { useAviso } from '../../../geral/components/ui';
import { mensagemErroApi } from '../../../geral/lib/apiError';


interface ItemRegistryProps {
  mode?: string;
  active?: boolean;
  showIgnoredOnly?: boolean;
}

export default function ItemRegistry({ mode = 'all', active = false, showIgnoredOnly = false }: ItemRegistryProps) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [editingItem, setEditingItem] = useState<(Item & { isNewNexus?: boolean }) | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [previa, setPrevia] = useState<PreviaAcao | null>(null);
  const [sortKey, setSortKey] = useState<'code' | 'description' | 'unit' | 'isIgnored'>('code');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  
  // Details Modal States
  const [detailsItem, setDetailsItem] = useState<any>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsActiveTab, setDetailsActiveTab] = useState<'geral' | 'produtos' | 'compras' | 'movimentacao'>('geral');
  const { avisar, aviso } = useAviso();

  const handleShowDetails = async (code: string) => {
    setDetailsActiveTab('geral');
    setDetailsLoading(true);
    setDetailsOpen(true);
    setDetailsItem(null);
    try {
      const res = await apiFetch(`/compras/insumos/${code}/detalhes`);
      if (res.ok) {
        const data = await res.json();
        setDetailsItem(data);
      } else {
        avisar('Erro ao buscar detalhes do insumo.', 'erro');
      }
    } catch (e) {
      console.error(e);
      avisar('Falha de conexão com o servidor local.', 'erro');
    } finally {
      setDetailsLoading(false);
    }
  };

  useEffect(() => {
    if (active) {
      loadData();
    }
  }, [active]);

  const loadData = async () => {
    setLoading(true);
    try {
      let itemsData: Item[];
      if (mode === 'coloracao' || mode === 'apoio') {
        const res = await apiFetch(`/products?limit=5000&status=${mode}&show_hidden=true`);
        if (res.ok) {
          const data = await res.json();
          itemsData = (data.items || []).map((p: any) => ({
            code: p.codigo,
            description: p.descricao,
            unit: 'UN',
            categoryId: p.categoria_produto || null,
            isIgnored: p.visivel === 0,
            notes: p.observacao || '',
            // Additional product override fields
            estoque_ideal_manual: p.estoque_ideal_manual,
            pedidos_manual: p.pedidos_manual,
            media_manual: p.media_manual,
            is_lancamento_manual: p.is_lancamento_manual,
            linha_prefix_manual: p.linha_prefix_manual,
            status_produto: p.status_produto,
            categoria_produto: p.categoria_produto,
            produzir_apenas_kit: p.produzir_apenas_kit,
            isProduct: true
          }));
        } else {
          itemsData = [];
        }
      } else {
        itemsData = await api.getItems();
      }
      const catsData = await api.getCategories();
      setItems(itemsData);
      setCategories(catsData);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const toNullableNum = (v: number | null | undefined) =>
    v !== null && v !== undefined && Number.isFinite(v) && v > 0 ? v : null;

  const handleUpdateItem = async () => {
    if (!editingItem) return;
    setIsSaving(true);
    try {
      if ((editingItem as any).isProduct) {
        const p = editingItem as any;
        const res = await apiFetch(`/overrides`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            codigo: p.code,
            estoque_ideal_manual: p.estoque_ideal_manual ?? null,
            pedidos_manual: p.pedidos_manual ?? null,
            media_manual: p.media_manual ?? null,
            is_lancamento_manual: p.is_lancamento_manual ?? null,
            visivel: p.isIgnored ? 0 : 1,
            observacao: p.notes?.trim() || null,
            linha_prefix_manual: p.linha_prefix_manual ?? null,
            status_produto: p.status_produto ?? null,
            categoria_produto: p.categoria_produto ?? null,
            produzir_apenas_kit: p.produzir_apenas_kit ?? null
          })
        });
        if (!res.ok) {
          throw new Error("Erro ao salvar overrides do produto");
        }
        await loadData();
        setEditingItem(null);
      } else if (editingItem.isNewNexus) {
        const payload = {
          code: editingItem.code.trim(),
          description: editingItem.description.trim(),
          unit: editingItem.unit.trim() || 'UN',
          categoryId: editingItem.categoryId || null,
          notes: editingItem.notes || null,
          controlaEstoque: editingItem.controlaEstoque ?? !editingItem.isIgnored,
          larguraCm: toNullableNum(editingItem.larguraCm),
          alturaCm: toNullableNum(editingItem.alturaCm),
          comprimentoCm: toNullableNum(editingItem.comprimentoCm),
          pesoTaraKg: toNullableNum(editingItem.pesoTaraKg),
          podeGirar: Boolean(editingItem.podeGirar),
        };
        await api.createItemNexus(payload, false);
        setPrevia({
          titulo: `Cadastrar Item Nexus: ${payload.code}`,
          confirmarRotulo: 'Criar Item',
          linhas: [
            { titulo: 'Descrição', detalhe: `${payload.description} (${payload.unit})` },
            { titulo: 'Controla estoque', detalhe: payload.controlaEstoque ? 'Sim' : 'Não' },
            ...(payload.larguraCm && payload.alturaCm && payload.comprimentoCm
              ? [{ titulo: 'Medidas (L×A×C)', detalhe: `${payload.larguraCm}×${payload.alturaCm}×${payload.comprimentoCm} cm` }]
              : []),
          ],
          executar: async () => {
            await api.createItemNexus(payload, true);
            await loadData();
            setEditingItem(null);
          },
        });
      } else {
        const payload = {
          description: editingItem.origem === 'nexus' ? editingItem.description.trim() : undefined,
          unit: editingItem.origem === 'nexus' ? editingItem.unit.trim() : undefined,
          categoryId: editingItem.categoryId || null,
          notes: editingItem.notes ?? '',
          controlaEstoque: editingItem.controlaEstoque ?? !editingItem.isIgnored,
          larguraCm: toNullableNum(editingItem.larguraCm),
          alturaCm: toNullableNum(editingItem.alturaCm),
          comprimentoCm: toNullableNum(editingItem.comprimentoCm),
          pesoTaraKg: toNullableNum(editingItem.pesoTaraKg),
          podeGirar: Boolean(editingItem.podeGirar),
        };
        await api.updateItemE3(editingItem.code, payload, false);
        setPrevia({
          titulo: `Atualizar Item: ${editingItem.code}`,
          confirmarRotulo: 'Salvar Alterações',
          linhas: [
            { titulo: 'Item', detalhe: editingItem.description },
            { titulo: 'Controla estoque', detalhe: payload.controlaEstoque ? 'Sim' : 'Não' },
            ...(payload.larguraCm && payload.alturaCm && payload.comprimentoCm
              ? [{ titulo: 'Medidas (L×A×C)', detalhe: `${payload.larguraCm}×${payload.alturaCm}×${payload.comprimentoCm} cm` }]
              : []),
          ],
          executar: async () => {
            await api.updateItemE3(editingItem.code, payload, true);
            await loadData();
            setEditingItem(null);
          },
        });
      }
    } catch (e: any) {
      console.error(e);
      avisar(mensagemErroApi(e, 'Erro ao salvar item.'), 'erro');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteNexus = (item: Item) => {
    pedirMotivoExclusao({
      titulo: 'Excluir Item Nexus',
      alvo: `${item.code} — ${item.description}`,
      avisos: ['Somente itens criados no Nexus podem ser excluídos. A remoção é auditada.'],
      executar: async (motivo) => {
        await api.deleteItemNexus(item.code, motivo, true);
        setEditingItem(null);
        await loadData();
      },
    });
  };

  const toggleSort = (key: 'code' | 'description' | 'unit' | 'isIgnored') => {
    if (sortKey === key) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const SortIcon = ({ col }: { col: 'code' | 'description' | 'unit' | 'isIgnored' }) => {
    if (sortKey !== col) return <ArrowUpDown className="h-3 w-3 text-zinc-300" />;
    return sortDir === 'asc'
      ? <ArrowUp className="h-3 w-3 text-zinc-700" />
      : <ArrowDown className="h-3 w-3 text-zinc-700" />;
  };

  const filteredAndSortedItems = useMemo(() => {
    let result = items;
    if (showIgnoredOnly) {
      result = result.filter(i => i.isIgnored);
    }
    if (mode === 'materia_prima') {
      result = result.filter(i => {
        const cat = categories.find(c => c.id === i.categoryId);
        return i.categoryId === 'cat_mp' || (cat && cat.parentId === 'cat_mp');
      });
    } else if (mode === 'embalagens') {
      result = result.filter(i => {
        const cat = categories.find(c => c.id === i.categoryId);
        return i.categoryId === 'cat_emb' || i.categoryId === 'cat_mat' || (cat && (cat.parentId === 'cat_emb' || cat.parentId === 'cat_mat')) || (i.code && (i.code.startsWith('08.') || (!i.code.startsWith('9.15.') && i.code.startsWith('9.'))));
      });
    }

    const filtered = result.filter(i => 
      (i.description || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (i.code || '').toLowerCase().includes(searchTerm.toLowerCase())
    );

    return [...filtered].sort((a, b) => {
      if (sortKey === 'isIgnored') {
        const aNum = a.isIgnored ? 1 : 0;
        const bNum = b.isIgnored ? 1 : 0;
        return sortDir === 'asc' ? aNum - bNum : bNum - aNum;
      }
      const aVal = a[sortKey] || '';
      const bVal = b[sortKey] || '';
      return sortDir === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
    });
  }, [items, categories, searchTerm, sortKey, sortDir, mode, showIgnoredOnly]);

  if (loading) return <div className="p-8 text-center text-zinc-500 font-medium">Carregando cadastro...</div>;

  return (
    <div className="space-y-6">
      {aviso}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold text-zinc-900 tracking-tight">
            {showIgnoredOnly ? 'Itens Suspensos' : 'Cadastro de Insumos'}
          </h2>
          <p className="text-sm text-zinc-500 font-medium">
            {filteredAndSortedItems.length} {showIgnoredOnly ? 'itens suspensos/desconsiderados' : 'itens cadastrados'}
          </p>
        </div>
        <div className="flex flex-wrap gap-3 w-full md:w-auto">
          <div className="relative flex-1 min-w-[200px] md:w-80">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
            <input
              type="text"
              placeholder="Buscar por código ou descrição..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-zinc-900 focus:border-zinc-900 transition-all text-sm"
            />
          </div>
          {!showIgnoredOnly && mode !== 'coloracao' && mode !== 'apoio' && (
            <button
              type="button"
              onClick={() =>
                setEditingItem({
                  isNewNexus: true,
                  code: '',
                  description: '',
                  unit: 'UN',
                  categoryId: mode === 'materia_prima' ? 'cat_mp' : mode === 'embalagens' ? 'cat_emb' : 'cat_mp',
                  line: '',
                  typeCode: '',
                  notes: '',
                  isIgnored: false,
                  controlaEstoque: true,
                  origem: 'nexus',
                })
              }
              className="inline-flex items-center gap-1.5 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold px-4 py-2 rounded-lg cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              Novo Item
            </button>
          )}
        </div>
      </div>

      {/* Mobile Cards */}
      <div className="md:hidden space-y-2.5">
        {filteredAndSortedItems.map((item) => {
          const controla = item.controlaEstoque ?? !item.isIgnored;
          const temMedidas = Boolean(item.larguraCm && item.alturaCm && item.comprimentoCm);
          return (
            <div
              key={item.code}
              onClick={() => handleShowDetails(item.code)}
              className="bg-white border border-zinc-200 rounded-xl p-4 space-y-2 shadow-2xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-xs font-bold text-zinc-600">{item.code}</span>
                    {item.origem === 'nexus' && (
                      <span className="px-1.5 py-0.5 bg-zinc-900 text-white rounded text-[11px] font-bold uppercase">Nexus</span>
                    )}
                    <span className={`px-1.5 py-0.5 rounded text-[11px] font-bold uppercase ${controla ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-500'}`}>
                      {controla ? 'Controla estoque' : 'Sem controle'}
                    </span>
                  </div>
                  <p className="text-sm font-bold text-zinc-900 mt-1">{item.description}</p>
                </div>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setEditingItem(item); }}
                  className="p-2 border border-zinc-200 rounded-lg text-zinc-500 hover:text-zinc-900 shrink-0"
                  title="Editar"
                >
                  <Edit2 className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-3 text-xs text-zinc-500 flex-wrap">
                <span>Un: <strong className="text-zinc-800">{item.unit}</strong></span>
                {temMedidas && (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] bg-zinc-50 px-2 py-0.5 rounded border border-zinc-200">
                    <Box className="w-3 h-3" /> {item.larguraCm}×{item.alturaCm}×{item.comprimentoCm} cm
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="hidden md:block bg-white border border-zinc-200 rounded-xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-zinc-50/80 text-zinc-500 border-b border-zinc-200">
              <tr>
                <th className="px-6 py-4 font-semibold cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('code')}>
                  <span className="flex items-center gap-1">Código <SortIcon col="code" /></span>
                </th>
                <th className="px-6 py-4 font-semibold cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('description')}>
                  <span className="flex items-center gap-1">Descrição <SortIcon col="description" /></span>
                </th>
                <th className="px-6 py-4 font-semibold cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('unit')}>
                  <span className="flex items-center gap-1">Unidade <SortIcon col="unit" /></span>
                </th>
                <th className="px-6 py-4 font-semibold cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('isIgnored')}>
                  <span className="flex items-center gap-1">Status <SortIcon col="isIgnored" /></span>
                </th>
                <th className="px-6 py-4 font-semibold">Observação</th>
                <th className="px-6 py-4 font-semibold text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {filteredAndSortedItems.map((item) => (
                <tr 
                  key={item.code} 
                  className={`hover:bg-zinc-50/50 transition-colors group cursor-pointer ${item.isIgnored ? 'bg-zinc-50/50' : ''}`}
                >
                  <td 
                    onClick={() => handleShowDetails(item.code)} 
                    className="px-6 py-4 font-mono text-zinc-650 font-bold hover:underline"
                  >
                    {item.code}
                  </td>
                  <td 
                    onClick={() => handleShowDetails(item.code)} 
                    className="px-6 py-4 font-semibold text-zinc-800 hover:underline"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <span>{item.description}</span>
                      {item.origem === 'nexus' && (
                        <span className="px-1.5 py-0.5 bg-zinc-900 text-white rounded text-[11px] font-bold uppercase">Nexus</span>
                      )}
                      {item.larguraCm && item.alturaCm && item.comprimentoCm && (
                        <span className="px-1.5 py-0.5 bg-zinc-100 text-zinc-600 border border-zinc-200 rounded font-mono text-[11px]">
                          {item.larguraCm}×{item.alturaCm}×{item.comprimentoCm} cm
                        </span>
                      )}
                      {item.isIgnored && <span title="Sem controle de estoque"><EyeOff className="w-3 h-3 text-zinc-400" /></span>}
                    </div>
                  </td>
                  <td 
                    onClick={() => handleShowDetails(item.code)} 
                    className="px-6 py-4 text-zinc-500"
                  >
                    {item.unit}
                  </td>
                  <td 
                    onClick={() => handleShowDetails(item.code)} 
                    className="px-6 py-4"
                  >
                    {item.isIgnored ? (
                      item.isAutoIgnored ? (
                        <span title={item.ignoredReason || 'Ignorado automaticamente'} className="px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-100 rounded text-[11px] font-bold uppercase cursor-help">
                          Suspenso (Auto)
                        </span>
                      ) : (
                        <span title="Ignorado manualmente" className="px-2 py-0.5 bg-zinc-100 text-zinc-500 rounded text-[11px] font-bold uppercase">
                          Ignorado
                        </span>
                      )
                    ) : (
                      <span className="px-2 py-0.5 bg-emerald-50 text-emerald-600 rounded text-[11px] font-bold uppercase">Ativo</span>
                    )}
                  </td>
                  <td 
                    onClick={() => handleShowDetails(item.code)} 
                    className="px-6 py-4 text-zinc-500 max-w-xs truncate" 
                    title={item.notes || item.ignoredReason || ''}
                  >
                    {item.notes || item.ignoredReason || '-'}
                  </td>
                  <td className="px-6 py-4 text-right flex justify-end">
                    <button 
                      onClick={(e) => { e.stopPropagation(); setEditingItem(item); }}
                      className="p-2 hover:bg-zinc-100 rounded-lg text-zinc-400 hover:text-zinc-650 transition-colors cursor-pointer" 
                      title="Editar"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit / Create Drawer */}
      <Drawer
        isOpen={Boolean(editingItem)}
        onClose={() => setEditingItem(null)}
        badge={editingItem?.isNewNexus ? 'Novo Item Nexus' : editingItem?.origem === 'nexus' ? 'Cadastro Nexus' : 'Item ERP + Atributos Nexus'}
        title={editingItem?.isNewNexus ? 'Cadastrar Novo Item' : (editingItem?.description || 'Editar Item')}
        subtitle={editingItem?.code ? `CÓDIGO: ${editingItem.code}` : undefined}
        size="md"
        footer={
          editingItem && (
            <div className="flex items-center justify-between w-full gap-2">
              <div>
                {editingItem.origem === 'nexus' && !editingItem.isNewNexus && (
                  <button
                    type="button"
                    onClick={() => handleDeleteNexus(editingItem)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-rose-700 border border-rose-200 rounded-xl hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Excluir
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="px-4 py-2 text-xs font-bold text-zinc-600 hover:text-zinc-900 rounded-xl hover:bg-zinc-100 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleUpdateItem}
                  disabled={isSaving || (editingItem.isNewNexus && (!editingItem.code.trim() || !editingItem.description.trim()))}
                  className="inline-flex items-center gap-1.5 bg-zinc-900 text-white px-5 py-2 rounded-xl text-xs font-bold hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isSaving ? 'Preparando...' : editingItem.isProduct ? 'Salvar' : 'Salvar (Prévia)'}
                </button>
              </div>
            </div>
          )
        }
      >
        {editingItem && (
          <div className="space-y-4">
            {editingItem.isNewNexus ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-zinc-600 uppercase block mb-1">Código *</label>
                  <input
                    type="text"
                    value={editingItem.code}
                    onChange={e => setEditingItem({ ...editingItem, code: e.target.value })}
                    placeholder="Ex: 9.04.999"
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm font-mono focus:ring-1 focus:ring-zinc-900 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-bold text-zinc-600 uppercase block mb-1">Descrição *</label>
                  <input
                    type="text"
                    value={editingItem.description}
                    onChange={e => setEditingItem({ ...editingItem, description: e.target.value })}
                    placeholder="Ex: Caixa Papelão 40x30x25"
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm focus:ring-1 focus:ring-zinc-900 focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div>
                <p className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest mb-1">Item</p>
                {editingItem.origem === 'nexus' ? (
                  <input
                    type="text"
                    value={editingItem.description}
                    onChange={e => setEditingItem({ ...editingItem, description: e.target.value })}
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm font-semibold focus:ring-1 focus:ring-zinc-900 focus:outline-none"
                  />
                ) : (
                  <p className="font-bold text-zinc-900">{editingItem.code} - {editingItem.description}</p>
                )}
              </div>
            )}

            {!editingItem.isProduct && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-zinc-600 uppercase block mb-1">Categoria</label>
                  <select
                    value={editingItem.categoryId || ''}
                    onChange={e => setEditingItem({ ...editingItem, categoryId: e.target.value || null })}
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-white focus:ring-1 focus:ring-zinc-900 focus:outline-none"
                  >
                    <option value="">Sem categoria</option>
                    {categories.map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-zinc-600 uppercase block mb-1">Unidade</label>
                  <input
                    type="text"
                    value={editingItem.unit}
                    disabled={editingItem.origem !== 'nexus'}
                    onChange={e => setEditingItem({ ...editingItem, unit: e.target.value.toUpperCase() })}
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-white disabled:bg-zinc-100 focus:ring-1 focus:ring-zinc-900 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {!editingItem.isProduct && (
              <div className="border border-zinc-200 rounded-xl p-3.5 bg-zinc-50/60 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-zinc-800 flex items-center gap-1.5">
                    <Box className="w-4 h-4 text-zinc-600" />
                    Medidas Físicas da Embalagem / Caixa
                  </span>
                  <span className="text-[11px] text-zinc-500">Compartilhado com Expedição</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="text-[11px] font-bold text-zinc-500 uppercase">Largura (cm)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={editingItem.larguraCm ?? ''}
                      onChange={e => setEditingItem({ ...editingItem, larguraCm: e.target.value ? Number(e.target.value) : null })}
                      className="mt-1 w-full border border-zinc-200 rounded-lg px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-zinc-500 uppercase">Altura (cm)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={editingItem.alturaCm ?? ''}
                      onChange={e => setEditingItem({ ...editingItem, alturaCm: e.target.value ? Number(e.target.value) : null })}
                      className="mt-1 w-full border border-zinc-200 rounded-lg px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-zinc-500 uppercase">Compr. (cm)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={editingItem.comprimentoCm ?? ''}
                      onChange={e => setEditingItem({ ...editingItem, comprimentoCm: e.target.value ? Number(e.target.value) : null })}
                      className="mt-1 w-full border border-zinc-200 rounded-lg px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-zinc-500 uppercase">Tara (kg)</label>
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      value={editingItem.pesoTaraKg ?? ''}
                      onChange={e => setEditingItem({ ...editingItem, pesoTaraKg: e.target.value ? Number(e.target.value) : null })}
                      className="mt-1 w-full border border-zinc-200 rounded-lg px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editingItem.podeGirar)}
                    onChange={e => setEditingItem({ ...editingItem, podeGirar: e.target.checked })}
                    className="rounded border-zinc-300 accent-zinc-900 h-4 w-4"
                  />
                  Caixa pode girar na orientação de empilhamento/endereçamento
                </label>
              </div>
            )}

            <div className="space-y-2">
              <label className="text-xs font-bold text-zinc-700 uppercase block">Observações / Notas</label>
              <textarea
                value={editingItem.notes || ''}
                onChange={e => setEditingItem({ ...editingItem, notes: e.target.value })}
                className="w-full border border-zinc-200 rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-zinc-900 focus:outline-none min-h-[88px] resize-none"
                placeholder="Ex: Item terceirizado, especificações da caixa..."
              />
            </div>

            {editingItem.isAutoIgnored && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <EyeOff className="w-3.5 h-3.5" /> Item Suspenso por Linha/Produto
                </div>
                <p>Este insumo foi suspenso automaticamente pois todos os produtos vinculados a ele estão em status ignorado.</p>
                <p className="font-mono text-[11px] text-amber-900/80 leading-tight bg-white/50 p-2 rounded border border-amber-100/50 break-words">{editingItem.ignoredReason}</p>
              </div>
            )}

            <label className="flex items-center gap-3 p-4 bg-zinc-50 rounded-xl border border-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={editingItem.controlaEstoque ?? !editingItem.isIgnored}
                onChange={e =>
                  setEditingItem({
                    ...editingItem,
                    controlaEstoque: e.target.checked,
                    isIgnored: !e.target.checked,
                  })
                }
                disabled={editingItem.isAutoIgnored}
                className="w-4 h-4 rounded border-zinc-300 accent-zinc-900 disabled:opacity-50"
              />
              <span className={`text-sm font-semibold text-zinc-800 ${editingItem.isAutoIgnored ? 'opacity-50' : ''}`}>
                Controla estoque no simulador de compras {editingItem.isAutoIgnored && '(Suspenso Auto)'}
              </span>
            </label>
          </div>
        )}
      </Drawer>
      {previa && <PreviaAcaoDrawer previa={previa} onClose={() => setPrevia(null)} />}

      {/* Details Drawer */}
      <Drawer
        isOpen={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        badge={showIgnoredOnly ? "Ficha de Insumo Suspenso" : "Ficha de Insumo"}
        title={detailsLoading ? 'Carregando detalhes...' : (detailsItem?.description || 'Detalhes do Insumo')}
        subtitle={detailsItem?.code ? `REF: ${detailsItem.code}` : undefined}
        tabs={[
          { id: 'geral', label: 'Geral', icon: Info },
          { id: 'produtos', label: 'Produtos Vinculados', icon: Layers, badge: detailsItem?.productsUsedIn?.length },
          { id: 'compras', label: 'Histórico de Compras', icon: ClipboardList, badge: detailsItem?.recentInvoices?.length },
          { id: 'movimentacao', label: 'Movimentação', icon: ArrowRightLeft },
        ]}
        activeTab={detailsActiveTab}
        onTabChange={(tabId) => setDetailsActiveTab(tabId as any)}
        size="xl"
        loading={detailsLoading}
        loadingText="Carregando dados e histórico..."
        footer={
          <button 
            onClick={() => setDetailsOpen(false)}
            className="px-6 py-2 text-sm font-bold bg-zinc-900 text-white rounded-xl hover:bg-zinc-800 shadow-xs transition-colors cursor-pointer"
          >
            Fechar
          </button>
        }
      >
        {detailsItem ? (
          <div className="space-y-6">
                  {/* TAB CONTENT: GERAL */}
                  {detailsActiveTab === 'geral' && (
                    <div className="space-y-6">
                      {/* Top Overview Grid */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="bg-zinc-50 border border-zinc-100 p-4 rounded-xl shadow-sm text-left">
                          <span className="text-[11px] text-zinc-400 font-bold uppercase block">Estoque Atual</span>
                          <p className="text-lg font-extrabold text-zinc-900 mt-1">
                            {(detailsItem.currentStock ?? 0).toLocaleString('pt-BR')}{' '}
                            <span className="text-xs font-semibold text-zinc-550">{detailsItem.unit}</span>
                          </p>
                        </div>
                        <div className="bg-zinc-50 border border-zinc-100 p-4 rounded-xl shadow-sm text-left">
                          <span className="text-[11px] text-zinc-400 font-bold uppercase block">Categoria</span>
                          <p className="text-base font-extrabold text-zinc-900 mt-1.5 truncate">
                            {detailsItem.categoryName || '-'}
                          </p>
                        </div>
                        <div className="bg-zinc-50 border border-zinc-100 p-4 rounded-xl shadow-sm text-left">
                          <span className="text-[11px] text-zinc-400 font-bold uppercase block">Status Interno</span>
                          <p className="mt-1.5">
                            <span className="inline-flex px-2.5 py-0.5 bg-amber-50 text-amber-700 border border-amber-100 rounded text-[11px] font-bold uppercase">
                              Suspenso
                            </span>
                          </p>
                        </div>
                      </div>

                      {/* Usage and Last Used Dates */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="border border-zinc-150 rounded-xl p-4 space-y-2 text-left bg-zinc-50/20">
                          <div className="flex items-center gap-1.5 text-zinc-700 font-bold text-xs">
                            <Calendar className="w-4 h-4 text-zinc-500" />
                            <span>Último Uso na Produção</span>
                          </div>
                          <div className="space-y-1">
                            <p className="text-sm font-semibold text-zinc-800">
                              Data: {detailsItem.lastUsedDate ? new Date(detailsItem.lastUsedDate).toLocaleDateString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : 'Nunca utilizado na produção'}
                            </p>
                            {detailsItem.lastUsedLote && (
                              <p className="text-xs text-zinc-550 font-mono">
                                Lote de Produção: {detailsItem.lastUsedLote}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="border border-zinc-150 rounded-xl p-4 space-y-2 text-left bg-zinc-50/20">
                          <div className="flex items-center gap-1.5 text-zinc-700 font-bold text-xs">
                            <ClipboardList className="w-4 h-4 text-zinc-500" />
                            <span>Último Recebimento (NF)</span>
                          </div>
                          <div className="space-y-1">
                            <p className="text-sm font-semibold text-zinc-800">
                              Data: {detailsItem.lastReceivedDate ? new Date(detailsItem.lastReceivedDate).toLocaleDateString('pt-BR') : 'Nenhuma nota registrada'}
                            </p>
                            {detailsItem.lastReceivedDoc && (
                              <p className="text-xs text-zinc-550">
                                Documento/NF: {detailsItem.lastReceivedDoc}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Manual Observations */}
                      {detailsItem.notes && (
                        <div className="p-4 bg-zinc-50/55 border border-zinc-150 rounded-xl text-xs space-y-1.5 text-left">
                          <div className="font-bold text-zinc-700">Observações de Suspensão:</div>
                          <p className="text-zinc-600 whitespace-pre-wrap">{detailsItem.notes}</p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB CONTENT: PRODUTOS VINCULADOS */}
                  {detailsActiveTab === 'produtos' && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-100 pb-2">
                        <Layers className="h-4 w-4 text-zinc-650" />
                        <h4 className="font-extrabold text-sm text-zinc-900">Produtos Vinculados</h4>
                      </div>
                      {(!detailsItem.productsUsedIn || detailsItem.productsUsedIn.length === 0) ? (
                        <p className="text-xs text-zinc-450 bg-zinc-50 p-4 rounded-xl text-center border border-zinc-100">Este insumo não está vinculado a nenhuma fórmula de produto.</p>
                      ) : (
                        <div className="bg-white border border-zinc-150 rounded-xl overflow-hidden shadow-sm">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-zinc-50 font-bold text-zinc-555 border-b border-zinc-150">
                              <tr>
                                <th className="px-4 py-3">Código</th>
                                <th className="px-4 py-3">Produto Descrição</th>
                                <th className="px-4 py-3 text-right">Proporção por Unidade</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 font-medium">
                              {detailsItem.productsUsedIn.map((p: any) => (
                                <tr key={p.productCode} className="hover:bg-zinc-50/50 transition-colors">
                                  <td className="px-4 py-2.5 font-mono text-zinc-650">{p.productCode}</td>
                                  <td className="px-4 py-2.5 font-semibold text-zinc-800">{p.description}</td>
                                  <td className="px-4 py-2.5 text-right font-mono text-zinc-650">
                                    {p.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 5 })}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {detailsActiveTab === 'movimentacao' && detailsItem.code && (<MovimentacaoInsumoTab codigo={detailsItem.code} />)}

                  {/* TAB CONTENT: COMPRAS / NOTAS FISCAIS */}
                  {detailsActiveTab === 'compras' && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-100 pb-2">
                        <ClipboardList className="h-4 w-4 text-zinc-650" />
                        <h4 className="font-extrabold text-sm text-zinc-900">Histórico de Compras (Notas Fiscais)</h4>
                      </div>
                      {(!detailsItem.recentInvoices || detailsItem.recentInvoices.length === 0) ? (
                        <p className="text-xs text-zinc-450 bg-zinc-50 p-4 rounded-xl text-center border border-zinc-100">Nenhuma nota fiscal de compra recente registrada para este insumo.</p>
                      ) : (
                        <div className="bg-white border border-zinc-150 rounded-xl overflow-hidden shadow-sm">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-zinc-50 font-bold text-zinc-555 border-b border-zinc-150">
                              <tr>
                                <th className="px-4 py-3">Número NF</th>
                                <th className="px-4 py-3">Fornecedor</th>
                                <th className="px-4 py-3">Data Emissão</th>
                                <th className="px-4 py-3 text-right">Qtd Comprada</th>
                                <th className="px-4 py-3 text-right">Preço Unitário</th>
                                <th className="px-4 py-3 text-right">Valor Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 font-medium">
                              {detailsItem.recentInvoices.map((inv: any, idx: number) => (
                                <tr key={idx} className="hover:bg-zinc-50/50 transition-colors">
                                  <td className="px-4 py-2.5 font-mono text-zinc-650">{inv.invoiceNumber}</td>
                                  <td className="px-4 py-2.5 font-semibold text-zinc-800 max-w-[150px] truncate" title={inv.supplierName}>{inv.supplierName}</td>
                                  <td className="px-4 py-2.5 text-zinc-600">
                                    {new Date(inv.invoiceDate).toLocaleDateString('pt-BR')}
                                  </td>
                                  <td className="px-4 py-2.5 text-right font-mono text-zinc-650">
                                    {inv.quantity.toLocaleString('pt-BR')}
                                  </td>
                                  <td className="px-4 py-2.5 text-right font-mono text-zinc-650">
                                    {inv.unitPrice.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                                  </td>
                                  <td className="px-4 py-2.5 text-right font-mono font-bold text-zinc-900">
                                    {inv.totalValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
          </div>
        ) : (
          <div className="text-center text-zinc-400 py-12">Não foi possível carregar os detalhes.</div>
        )}
      </Drawer>
    </div>
  );
}
