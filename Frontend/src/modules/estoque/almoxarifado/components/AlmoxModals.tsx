import React, { useRef, useState } from 'react';
import { Camera, Trash2 } from 'lucide-react';
import { apiJson } from '../../../geral/lib/http';
import { BannerAviso, Button, ConfirmDialog, Modal } from '../../../geral/components/ui';
import { useMotivoExclusao } from '../../../producao/lib/useMotivoExclusao';
import type { AlmoxFamilia, AlmoxOpsItem } from '../../ops/types';

export function formatPhotoAge(photoDate?: string | null): { text: string; isOld: boolean; fullDate: string } {
  if (!photoDate) return { text: 'Sem data', isOld: false, fullDate: '—' };
  try {
    const d = new Date(photoDate);
    if (isNaN(d.getTime())) return { text: photoDate, isOld: false, fullDate: photoDate };

    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    const fullDate = d.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    let text = '';
    if (diffDays <= 0) {
      text = 'Registrada hoje';
    } else if (diffDays === 1) {
      text = 'Registrada ontem';
    } else if (diffDays < 30) {
      text = `Registrada há ${diffDays} dias`;
    } else if (diffDays < 365) {
      const meses = Math.floor(diffDays / 30);
      text = meses === 1 ? 'Registrada há 1 mês' : `Registrada há ${meses} meses`;
    } else {
      const anos = Math.floor(diffDays / 365);
      text = anos === 1 ? 'Registrada há 1 ano' : `Registrada há ${anos} anos`;
    }

    const isOld = diffDays >= 180;
    return { text, isOld, fullDate };
  } catch {
    return { text: photoDate, isOld: false, fullDate: photoDate };
  }
}

export async function compressImageFile(file: File, maxDim = 800, quality = 0.75): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(e.target?.result as string);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = e.target?.result as string;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function AddItemModal({
  familias,
  defaultSection,
  onClose,
  onSaved,
  onItemCreated,
}: {
  familias: AlmoxFamilia[];
  defaultSection: string;
  onClose: () => void;
  onSaved: () => void;
  onItemCreated?: (newItem: AlmoxOpsItem) => void;
}) {
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [family, setFamily] = useState(defaultSection || (familias[0]?.id ?? 'supermercado'));
  const [unit, setUnit] = useState('UN');
  const [minQty, setMinQty] = useState('0');
  const [idealQty, setIdealQty] = useState('0');
  const [location, setLocation] = useState('');
  const [hasPack, setHasPack] = useState(false);
  const [defaultPackName, setDefaultPackName] = useState('Fardo');
  const [defaultPackQty, setDefaultPackQty] = useState('12');
  const [photoData, setPhotoData] = useState<string | null>(null);
  const [photoDate, setPhotoDate] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const base64 = await compressImageFile(file, 800, 0.75);
      setPhotoData(base64);
      setPhotoDate(new Date().toISOString());
    } catch {
      setError('Erro ao processar imagem.');
    }
  };

  const saveLocal = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiJson<{ item: AlmoxOpsItem }>('/almox/items/local?confirmar=true', {
        method: 'POST',
        body: JSON.stringify({
          code: code.trim() || undefined,
          description: description.trim(),
          unit: unit.trim().toUpperCase() || 'UN',
          section: family,
          minQty: Number(minQty) || 0,
          idealQty: Number(idealQty) || 0,
          location: location.trim() || null,
          defaultPackQty: hasPack && Number(defaultPackQty) > 0 ? Number(defaultPackQty) : null,
          defaultPackName: hasPack && defaultPackName.trim() ? defaultPackName.trim() : null,
          photoData: photoData || null,
          photoDate: photoDate || null,
        }),
      });
      if (onItemCreated && res.item) {
        onItemCreated(res.item);
      } else {
        onSaved();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao cadastrar o item no estoque.');
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Cadastrar Item no Estoque"
      subtitle="Gestão autônoma no aplicativo (independente de ERP)"
      size="md"
    >
      <form onSubmit={(e) => void saveLocal(e)} className="space-y-4">
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Código do Item (Ref. ERP / Código Interno)
            </span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Opcional. Deixe em branco para gerar automático"
              className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-base md:text-xs focus:outline-none focus:ring-2 focus:ring-zinc-900 min-h-11 font-mono"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Descrição do Item *</span>
            <input
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex: Papel Toalha Interfolha 1000fls"
              className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-base md:text-xs focus:outline-none focus:ring-2 focus:ring-zinc-900 min-h-11"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Família / Categoria</span>
              <select
                value={family}
                onChange={(e) => setFamily(e.target.value)}
                className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-base md:text-xs bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900 min-h-11"
              >
                {familias.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Unidade</span>
              <input
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="UN, CX, KG, L, PCT, ROLO"
                className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-base md:text-xs uppercase focus:outline-none focus:ring-2 focus:ring-zinc-900 min-h-11"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Estoque Mínimo</span>
              <input
                type="number"
                step="any"
                value={minQty}
                onChange={(e) => setMinQty(e.target.value)}
                className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-base md:text-xs focus:outline-none focus:ring-2 focus:ring-zinc-900 min-h-11"
              />
            </label>

            <label className="space-y-1 block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Estoque Ideal</span>
              <input
                type="number"
                step="any"
                value={idealQty}
                onChange={(e) => setIdealQty(e.target.value)}
                className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-base md:text-xs focus:outline-none focus:ring-2 focus:ring-zinc-900 min-h-11"
              />
            </label>
          </div>

          <label className="space-y-1 block">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Localização / Prateleira</span>
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Ex: Prateleira B3, Corredor 2..."
              className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-base md:text-xs focus:outline-none focus:ring-2 focus:ring-zinc-900 min-h-11"
            />
          </label>

          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 space-y-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hasPack}
                onChange={(e) => setHasPack(e.target.checked)}
                className="rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
              />
              <span className="text-xs font-bold text-zinc-800">
                Contar por embalagem fechada? (ex: fardo, caixa, pacote)
              </span>
            </label>

            {hasPack && (
              <div className="grid grid-cols-2 gap-3 pt-2">
                <label className="space-y-1 block">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Nome da Embalagem</span>
                  <input
                    value={defaultPackName}
                    onChange={(e) => setDefaultPackName(e.target.value)}
                    placeholder="Ex: Fardo, Caixa, Pacote"
                    className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-base md:text-xs focus:outline-none focus:ring-2 focus:ring-zinc-900"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Unidades por Embalagem</span>
                  <input
                    type="number"
                    min="1"
                    value={defaultPackQty}
                    onChange={(e) => setDefaultPackQty(e.target.value)}
                    placeholder="Ex: 12"
                    className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-base md:text-xs focus:outline-none focus:ring-2 focus:ring-zinc-900"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-zinc-800 flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-zinc-500" />
                Foto do Item (Opcional)
              </span>
              {photoData && (
                <button
                  type="button"
                  onClick={() => {
                    setPhotoData(null);
                    setPhotoDate(null);
                  }}
                  className="text-[11px] font-bold text-red-700 hover:text-red-900 cursor-pointer"
                >
                  Remover
                </button>
              )}
            </div>

            {photoData ? (
              <div className="flex items-center gap-3 bg-white p-2.5 rounded-xl border border-zinc-200">
                <img src={photoData} alt="Preview" className="w-14 h-14 rounded-lg object-cover border border-zinc-200" />
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-zinc-900">Foto carregada</p>
                  <p className="text-[11px] text-zinc-500">{formatPhotoAge(photoDate).text}</p>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handlePhotoUpload(e)}
                  className="hidden"
                />
                <Button variant="secondary" size="sm" onClick={() => fileInputRef.current?.click()} icon={<Camera className="w-3.5 h-3.5" />}>
                  Tirar Foto ou Carregar Arquivo
                </Button>
              </div>
            )}
          </div>
        </div>

        {error && <BannerAviso variante="erro" mensagem={error} />}

        <div className="flex justify-end gap-2 pt-3 border-t border-zinc-100">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!description.trim()}>
            Salvar Item
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function GerenciarFamiliasModal({
  familias,
  onClose,
  onUpdated,
}: {
  familias: AlmoxFamilia[];
  onClose: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [label, setLabel] = useState('');
  const [color, setColor] = useState('zinc');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { pedirMotivo, elemento: motivoElemento } = useMotivoExclusao();

  const colors = [
    { id: 'emerald', label: 'Verde', bg: 'bg-emerald-500' },
    { id: 'amber', label: 'Âmbar', bg: 'bg-amber-500' },
    { id: 'rose', label: 'Vermelho', bg: 'bg-red-500' },
    { id: 'zinc', label: 'Grafite', bg: 'bg-zinc-600' },
  ];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await apiJson('/almox/familias?confirmar=true', {
        method: 'POST',
        body: JSON.stringify({
          label: label.trim(),
          color,
          sortOrder: familias.length + 1,
        }),
      });
      setLabel('');
      await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar família.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = (id: string) => {
    const nome = familias.find((f) => f.id === id)?.label ?? id;
    pedirMotivo({
      titulo: 'Remover família',
      alvo: `Família "${nome}"`,
      avisos: ['Os itens cadastrados nela passam para "outros" e mantêm seus dados.'],
      confirmarRotulo: 'OK, remover',
      executar: async (motivo) => {
        setError(null);
        await apiJson(`/almox/familias/${encodeURIComponent(id)}?confirmar=true&motivo=${encodeURIComponent(motivo)}`, {
          method: 'DELETE',
        });
        await onUpdated();
      },
    });
  };

  return (
    <>
      <Modal isOpen onClose={onClose} title="Famílias de Produtos" size="sm">
        <div className="space-y-4">
          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {familias.map((f) => {
              const isProtected = ['supermercado', 'escritorio', 'limpeza'].includes(f.id);
              return (
                <div key={f.id} className="flex items-center justify-between p-2.5 rounded-xl border border-zinc-200 bg-zinc-50">
                  <div className="flex items-center gap-2.5">
                    <div className={`w-3 h-3 rounded-full ${colors.find((c) => c.id === f.color)?.bg || 'bg-zinc-400'}`} />
                    <div>
                      <p className="text-xs font-bold text-zinc-900">{f.label}</p>
                      <p className="text-[11px] font-mono text-zinc-500">{f.id}</p>
                    </div>
                  </div>

                  {!isProtected && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(f.id)}
                      disabled={busy}
                      className="p-1.5 text-zinc-400 hover:text-red-700 rounded-lg hover:bg-red-50 transition-colors cursor-pointer"
                      title="Excluir família personalizada"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <form onSubmit={(e) => void handleCreate(e)} className="border-t border-zinc-200 pt-3 space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Adicionar Nova Família</p>
            <div className="space-y-2">
              <input
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Ex: Uniformes & EPIs, Embalagens..."
                className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-base md:text-xs focus:outline-none focus:ring-2 focus:ring-zinc-900 min-h-10"
              />
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-zinc-500">Cor:</span>
                <div className="flex items-center gap-1.5">
                  {colors.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setColor(c.id)}
                      className={`w-6 h-6 rounded-full ${c.bg} transition-transform cursor-pointer ${
                        color === c.id ? 'ring-2 ring-zinc-900 ring-offset-2 scale-110' : 'opacity-70 hover:opacity-100'
                      }`}
                      title={c.label}
                    />
                  ))}
                </div>
              </div>
            </div>

            {error && <BannerAviso variante="erro" mensagem={error} />}

            <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!label.trim()}>
              Adicionar Família
            </Button>
          </form>

          <div className="pt-2 border-t border-zinc-200 flex justify-end">
            <Button variant="secondary" onClick={onClose}>
              Fechar
            </Button>
          </div>
        </div>
      </Modal>
      {motivoElemento}
    </>
  );
}

export function PhotoLightboxModal({
  item,
  onClose,
  onPhotoUpdated,
}: {
  item: AlmoxOpsItem;
  onClose: () => void;
  onPhotoUpdated: (item: AlmoxOpsItem) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemoverFoto, setConfirmRemoverFoto] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoAge = formatPhotoAge(item.photoDate);

  const handleUploadNew = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const base64 = await compressImageFile(file, 800, 0.75);
      const newDate = new Date().toISOString();
      const res = await apiJson<{ item: AlmoxOpsItem }>(`/almox/items/${encodeURIComponent(item.code)}/config?confirmar=true`, {
        method: 'PUT',
        body: JSON.stringify({
          photoData: base64,
          photoDate: newDate,
        }),
      });
      onPhotoUpdated(res.item);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar foto.');
    } finally {
      setBusy(false);
    }
  };

  const executarRemoverFoto = async () => {
    setConfirmRemoverFoto(false);
    setBusy(true);
    setError(null);
    try {
      const res = await apiJson<{ item: AlmoxOpsItem }>(`/almox/items/${encodeURIComponent(item.code)}/config?confirmar=true`, {
        method: 'PUT',
        body: JSON.stringify({
          photoData: null,
          photoDate: null,
        }),
      });
      onPhotoUpdated(res.item);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao remover foto.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title={item.description} subtitle={item.code} size="md">
      <div className="space-y-4">
        <div className="relative aspect-square w-full rounded-2xl overflow-hidden bg-zinc-900 flex items-center justify-center border border-zinc-200">
          {item.photoData ? (
            <img src={item.photoData} alt={item.description} className="w-full h-full object-contain" />
          ) : (
            <div className="flex flex-col items-center justify-center text-zinc-400 space-y-2">
              <Camera className="w-12 h-12 stroke-[1.5]" />
              <span className="text-xs font-semibold">Nenhuma foto cadastrada para este item</span>
            </div>
          )}
        </div>

        {item.photoData && (
          <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between text-xs font-bold text-zinc-700">
              <span>Data do Registro:</span>
              <span className="font-mono">{photoAge.fullDate}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-500">Idade da Foto:</span>
              <span className={`font-bold ${photoAge.isOld ? 'text-amber-700' : 'text-zinc-900'}`}>{photoAge.text}</span>
            </div>
            {photoAge.isOld && (
              <p className="text-[11px] text-amber-800 font-medium bg-amber-50 p-2 rounded-lg border border-amber-200 mt-2">
                Esta foto foi registrada há mais de 6 meses. Se a embalagem ou apresentação mudou, atualize a foto.
              </p>
            )}
          </div>
        )}

        {error && <BannerAviso variante="erro" mensagem={error} />}

        <div className="flex items-center justify-between pt-2 border-t border-zinc-200">
          <input ref={fileInputRef} type="file" accept="image/*" onChange={(e) => void handleUploadNew(e)} className="hidden" />

          {item.photoData ? (
            <Button variant="danger" size="sm" disabled={busy} onClick={() => setConfirmRemoverFoto(true)} icon={<Trash2 className="w-3.5 h-3.5" />}>
              Remover Foto
            </Button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <Button variant="primary" size="sm" disabled={busy} onClick={() => fileInputRef.current?.click()} icon={<Camera className="w-3.5 h-3.5" />}>
              {item.photoData ? 'Substituir Foto' : 'Tirar / Carregar Foto'}
            </Button>
            <Button variant="secondary" size="sm" onClick={onClose}>
              Fechar
            </Button>
          </div>
        </div>
      </div>
      <ConfirmDialog
        aberto={confirmRemoverFoto}
        titulo="Remover foto"
        mensagem="Deseja realmente remover a foto deste item?"
        confirmarTexto="Remover"
        variante="perigo"
        carregando={busy}
        onConfirmar={() => void executarRemoverFoto()}
        onFechar={() => setConfirmRemoverFoto(false)}
      />
    </Modal>
  );
}
