import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { pedirMotivoExclusao } from '../../producao/lib/useMotivoExclusao';
import {
  Printer,
  Save,
  RotateCcw,
  RotateCw,
  Plus,
  Trash2,
  BookOpen,
  Search,
  ZoomIn,
  ZoomOut,
  Grid,
  Magnet,
  Check,
  Loader2,
  FilePlus2,
  PenLine,
  LayoutTemplate,
  Database,
  Eye,
  EyeOff,
  SlidersHorizontal,
} from 'lucide-react';
import AppLayout, { type SidebarItem } from '../../geral/components/layout/AppLayout';
import Drawer from '../../geral/components/ui/Drawer';
import { useAviso } from '../../geral/components/ui';
import { mensagemErroApi } from '../../geral/lib/apiError';
import { FAMILIAS } from '../etiquetas/lib/familias';
import type { LabelElement, LabelTemplate } from '../etiquetas/lib/types';
import { DEFAULT_LABEL_TEMPLATES } from '../etiquetas/lib/defaultTemplates';
import { mesclarModelos } from '../etiquetas/lib/modelos';
import LabelCanvas from '../etiquetas/components/LabelCanvas';
import ElementPropertiesPanel from '../etiquetas/components/ElementPropertiesPanel';
import ToolbarElements from '../etiquetas/components/ToolbarElements';
import PrintModal from '../etiquetas/components/PrintModal';
import PrintWithSystemDataModal from '../etiquetas/components/PrintWithSystemDataModal';
import SystemVariablesModal from '../etiquetas/components/SystemVariablesModal';
import ProductSearchModal from '../etiquetas/components/ProductSearchModal';
import TemplatesManagerModal from '../etiquetas/components/TemplatesManagerModal';
import { labelsApi, type CatalogProduct, type ProductionLot } from '../etiquetas/lib/labelsApi';
import type { SystemVariable } from '../etiquetas/lib/systemVariables';

interface EditorEtiquetasViewProps {
  onBackToHub?: () => void;
  initialTemplate?: LabelTemplate;
}

function useCelular() {
  const q = '(max-width: 1023px)';
  const [v, setV] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setV(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return v;
}

export default function EditorEtiquetasView({
  onBackToHub,
  initialTemplate,
}: EditorEtiquetasViewProps) {
  // Active template state
  const [template, setTemplate] = useState<LabelTemplate>(() => initialTemplate || DEFAULT_LABEL_TEMPLATES[0]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const celular = useCelular();
  const [painelCelular, setPainelCelular] = useState<'elementos' | 'propriedades' | null>(null);

  // History stack for Undo / Redo
  const [history, setHistory] = useState<LabelElement[][]>([template.elements_json]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);

  // UI state
  const [zoomScale, setZoomScale] = useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth < 640 ? 0.6 : 1.25
  ); // 125% no desktop; menor no celular
  const [showGrid, setShowGrid] = useState<boolean>(true);
  // giro só da visão de edição; o que imprime não muda
  const [viewRotation, setViewRotation] = useState<number>(0);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const { avisar, aviso } = useAviso();

  // Real Data Preview Mode
  const [previewMode, setPreviewMode] = useState<boolean>(false);
  const [catalogProducts, setCatalogProducts] = useState<CatalogProduct[]>([]);
  const [productionLots, setProductionLots] = useState<ProductionLot[]>([]);
  const [selectedPreviewLot, setSelectedPreviewLot] = useState<ProductionLot | null>(null);
  const [selectedPreviewProduct, setSelectedPreviewProduct] = useState<CatalogProduct | null>(null);

  // Modals
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [isSystemPrintModalOpen, setIsSystemPrintModalOpen] = useState(false);
  const [isSaveAsModalOpen, setIsSaveAsModalOpen] = useState(false);
  const [isSystemVariablesModalOpen, setIsSystemVariablesModalOpen] = useState(false);
  const [isProductSearchOpen, setIsProductSearchOpen] = useState(false);
  const [isTemplatesModalOpen, setIsTemplatesModalOpen] = useState(false);
  const [savedTemplates, setSavedTemplates] = useState<LabelTemplate[]>(DEFAULT_LABEL_TEMPLATES);

  const [saveAsName, setSaveAsName] = useState('');
  const [saveAsCategory, setSaveAsCategory] = useState('custom');

  // Load preview data from database
  useEffect(() => {
    labelsApi.listCatalogProducts().then((data) => {
      const items = Array.isArray(data) ? data : [];
      setCatalogProducts(items);
      if (items.length > 0) setSelectedPreviewProduct(items[0]);
    }).catch(console.warn);

    labelsApi.listProductionLots().then((data) => {
      const items = Array.isArray(data) ? data : [];
      setProductionLots(items);
      if (items.length > 0) setSelectedPreviewLot(items[0]);
    }).catch(console.warn);
  }, []);

  // Push new state to undo/redo history
  const pushHistoryState = useCallback(
    (newElements: LabelElement[]) => {
      setHistory((prev) => {
        const next = prev.slice(0, historyIndex + 1);
        return [...next, JSON.parse(JSON.stringify(newElements))];
      });
      setHistoryIndex((prev) => prev + 1);
    },
    [historyIndex]
  );

  // Update elements
  const handleElementsChange = useCallback(
    (newElements: LabelElement[], recordHistory = true) => {
      setTemplate((prev) => ({
        ...prev,
        elements_json: newElements,
      }));

      if (recordHistory) {
        pushHistoryState(newElements);
      }
    },
    [pushHistoryState]
  );

  // Element Selection Handler
  const handleSelectElement = useCallback((id: string | null, isMulti = false) => {
    if (!id) {
      setSelectedIds([]);
      return;
    }
    if (isMulti) {
      setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    } else {
      setSelectedIds([id]);
    }
  }, []);

  const handleSelectAll = useCallback(() => {
    setSelectedIds(template.elements_json.map((el) => el.id));
  }, [template.elements_json]);

  // Update single element
  const handleUpdateElement = useCallback(
    (id: string, updates: Partial<LabelElement>, commitHistory = true) => {
      const nextElements = template.elements_json.map((el) => {
        if (el.id === id) {
          return {
            ...el,
            ...updates,
            props: {
              ...el.props,
              ...(updates.props || {}),
            },
          };
        }
        return el;
      });
      handleElementsChange(nextElements, commitHistory);
    },
    [template.elements_json, handleElementsChange]
  );

  // Update single element props
  const handleUpdateProps = useCallback(
    (id: string, newProps: Record<string, any>) => {
      const nextElements = template.elements_json.map((el) => {
        if (el.id === id) {
          return {
            ...el,
            props: {
              ...newProps,
            },
          };
        }
        return el;
      });
      handleElementsChange(nextElements, true);
    },
    [template.elements_json, handleElementsChange]
  );

  // Update multiple elements batch
  const handleUpdateMultipleElements = useCallback(
    (batch: { id: string; updates: Partial<LabelElement> }[], commitHistory = true) => {
      const map = new Map(batch.map((b) => [b.id, b.updates]));
      const nextElements = template.elements_json.map((el) => {
        if (map.has(el.id)) {
          const upd = map.get(el.id)!;
          return {
            ...el,
            ...upd,
            props: {
              ...el.props,
              ...(upd.props || {}),
            },
          };
        }
        return el;
      });
      handleElementsChange(nextElements, commitHistory);
    },
    [template.elements_json, handleElementsChange]
  );

  // Delete element
  const handleDeleteElement = useCallback(
    (id: string) => {
      const nextElements = template.elements_json.filter((el) => el.id !== id);
      handleElementsChange(nextElements, true);
      setSelectedIds((prev) => prev.filter((x) => x !== id));
    },
    [template.elements_json, handleElementsChange]
  );

  // Delete multiple elements
  const handleDeleteMultipleElements = useCallback(
    (ids: string[]) => {
      const set = new Set(ids);
      const nextElements = template.elements_json.filter((el) => !set.has(el.id));
      handleElementsChange(nextElements, true);
      setSelectedIds((prev) => prev.filter((x) => !set.has(x)));
    },
    [template.elements_json, handleElementsChange]
  );

  // Duplicate element
  const handleDuplicateElement = useCallback(
    (id: string) => {
      const el = template.elements_json.find((item) => item.id === id);
      if (!el) return;
      const copy: LabelElement = {
        ...JSON.parse(JSON.stringify(el)),
        id: `elem_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        x_mm: el.x_mm + 2,
        y_mm: el.y_mm + 2,
        zIndex: template.elements_json.length + 1,
      };
      const nextElements = [...template.elements_json, copy];
      handleElementsChange(nextElements, true);
      setSelectedIds([copy.id]);
    },
    [template.elements_json, handleElementsChange]
  );

  /**
   * Alinhamento trabalha na caixa VISUAL do campo (um campo girado 90°/270° ocupa largura×altura trocadas,
   * em torno do mesmo centro) e no espaço da TELA (com "Girar visão", esquerda/topo são os da tela).
   */
  const alinharNaTela = useCallback(
    (
      alvos: LabelElement[],
      aplicar: (caixas: { x: number; y: number; w: number; h: number }[], telaW: number, telaH: number) => void
    ) => {
      if (alvos.length === 0) return;
      const retrato = template.orientation === 'portrait';
      const W = retrato ? template.height_mm : template.width_mm;
      const H = retrato ? template.width_mm : template.height_mm;
      const v = ((viewRotation % 360) + 360) % 360;
      const impar = v === 90 || v === 270;
      const telaW = impar ? H : W;
      const telaH = impar ? W : H;

      const visual = (el: LabelElement) => {
        const g = (((Number(el.rotation) || 0) % 360) + 360) % 360;
        const troca = g === 90 || g === 270;
        const w = troca ? el.height_mm : el.width_mm;
        const h = troca ? el.width_mm : el.height_mm;
        return { x: el.x_mm + el.width_mm / 2 - w / 2, y: el.y_mm + el.height_mm / 2 - h / 2, w, h };
      };
      const paraTela = (b: { x: number; y: number; w: number; h: number }) => {
        if (v === 90) return { x: H - b.y - b.h, y: b.x, w: b.h, h: b.w };
        if (v === 180) return { x: W - b.x - b.w, y: H - b.y - b.h, w: b.w, h: b.h };
        if (v === 270) return { x: b.y, y: W - b.x - b.w, w: b.h, h: b.w };
        return b;
      };
      const daTela = (b: { x: number; y: number; w: number; h: number }) => {
        if (v === 90) return { x: b.y, y: H - b.x - b.w, w: b.h, h: b.w };
        if (v === 180) return { x: W - b.x - b.w, y: H - b.y - b.h, w: b.w, h: b.h };
        if (v === 270) return { x: W - b.y - b.h, y: b.x, w: b.h, h: b.w };
        return b;
      };

      const caixas = alvos.map((el) => paraTela(visual(el)));
      aplicar(caixas, telaW, telaH);
      handleUpdateMultipleElements(
        alvos.map((el, i) => {
          const d = daTela(caixas[i]);
          return {
            id: el.id,
            updates: { x_mm: d.x + d.w / 2 - el.width_mm / 2, y_mm: d.y + d.h / 2 - el.height_mm / 2 },
          };
        }),
        true
      );
    },
    [template.orientation, template.width_mm, template.height_mm, viewRotation, handleUpdateMultipleElements]
  );

  // Align single element
  const handleAlignElement = useCallback(
    (id: string, alignment: 'left' | 'center_h' | 'right' | 'top' | 'center_v' | 'bottom') => {
      const el = template.elements_json.find((item) => item.id === id);
      if (!el) return;
      alinharNaTela([el], ([c], telaW, telaH) => {
        if (alignment === 'left') c.x = 1;
        else if (alignment === 'center_h') c.x = (telaW - c.w) / 2;
        else if (alignment === 'right') c.x = telaW - c.w - 1;
        else if (alignment === 'top') c.y = 1;
        else if (alignment === 'center_v') c.y = (telaH - c.h) / 2;
        else if (alignment === 'bottom') c.y = telaH - c.h - 1;
      });
    },
    [template.elements_json, alinharNaTela]
  );

  // Align Group
  const handleAlignGroup = useCallback(
    (
      alignment:
        | 'left'
        | 'center_h'
        | 'right'
        | 'top'
        | 'center_v'
        | 'bottom'
        | 'distribute_v'
        | 'distribute_h'
        | 'same_width'
        | 'same_height'
        | 'stack_column'
    ) => {
      const targets =
        selectedIds.length > 0
          ? template.elements_json.filter((el) => selectedIds.includes(el.id))
          : template.elements_json;

      if (targets.length === 0) return;

      alinharNaTela(targets, (caixas) => {
        if (alignment === 'stack_column') {
          const ordem = caixas.map((_, i) => i).sort((i, j) => caixas[i].y - caixas[j].y);
          let currY = 2;
          for (const i of ordem) {
            caixas[i].x = 3;
            caixas[i].y = currY;
            currY += caixas[i].h + 1.5;
          }
        } else if (alignment === 'left') {
          const minX = Math.min(...caixas.map((c) => c.x));
          caixas.forEach((c) => (c.x = minX));
        } else if (alignment === 'top') {
          const minY = Math.min(...caixas.map((c) => c.y));
          caixas.forEach((c) => (c.y = minY));
        } else if (alignment === 'center_h') {
          const mid = (Math.min(...caixas.map((c) => c.x)) + Math.max(...caixas.map((c) => c.x + c.w))) / 2;
          caixas.forEach((c) => (c.x = mid - c.w / 2));
        } else if (alignment === 'right') {
          const maxX = Math.max(...caixas.map((c) => c.x + c.w));
          caixas.forEach((c) => (c.x = maxX - c.w));
        } else if (alignment === 'bottom') {
          const maxY = Math.max(...caixas.map((c) => c.y + c.h));
          caixas.forEach((c) => (c.y = maxY - c.h));
        } else if (alignment === 'center_v') {
          const mid = (Math.min(...caixas.map((c) => c.y)) + Math.max(...caixas.map((c) => c.y + c.h))) / 2;
          caixas.forEach((c) => (c.y = mid - c.h / 2));
        }
      });
    },
    [selectedIds, template.elements_json, alinharNaTela]
  );

  // Undo
  const handleUndo = useCallback(() => {
    if (historyIndex > 0) {
      const nextIdx = historyIndex - 1;
      const targetState = history[nextIdx];
      setHistoryIndex(nextIdx);
      setTemplate((prev) => ({
        ...prev,
        elements_json: JSON.parse(JSON.stringify(targetState)),
      }));
    }
  }, [history, historyIndex]);

  // Redo
  const handleRedo = useCallback(() => {
    if (historyIndex < history.length - 1) {
      const nextIdx = historyIndex + 1;
      const targetState = history[nextIdx];
      setHistoryIndex(nextIdx);
      setTemplate((prev) => ({
        ...prev,
        elements_json: JSON.parse(JSON.stringify(targetState)),
      }));
    }
  }, [history, historyIndex]);

  // Add new element
  const handleAddElement = (newElement: LabelElement) => {
    const nextElements = [...template.elements_json, newElement];
    handleElementsChange(nextElements, true);
    setSelectedIds([newElement.id]);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.length > 0) {
          handleDeleteMultipleElements(selectedIds);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        if (selectedIds.length === 1) {
          handleDuplicateElement(selectedIds[0]);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setIsPrintModalOpen(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo, selectedIds, handleDeleteMultipleElements, handleDuplicateElement]);

  // Insert Variable handlers
  const handleInsertVariableAsText = (v: SystemVariable) => {
    const newEl: LabelElement = {
      id: `txt_${Date.now()}`,
      type: 'text',
      x_mm: 5,
      y_mm: 10,
      width_mm: v.token.includes('name') ? 85 : 45,
      height_mm: v.token.includes('name') ? 7 : 5,
      zIndex: 10,
      props: {
        text: v.token,
        fontSize: v.token.includes('name') ? 10 : 8,
        fontWeight: v.token.includes('name') || v.token.includes('code') ? 'bold' : 'normal',
        fontFamily: v.token.includes('code') || v.token.includes('lot') ? 'JetBrains Mono' : 'Inter',
        textAlign: 'left',
        color: '#18181b',
        uppercase: true,
      },
    };
    handleAddElement(newEl);
  };

  const handleInsertVariableAsBarcode = (v: SystemVariable) => {
    const newEl: LabelElement = {
      id: `bar_${Date.now()}`,
      type: 'barcode',
      x_mm: 10,
      y_mm: 20,
      width_mm: 55,
      height_mm: 15,
      zIndex: 10,
      props: {
        value: v.token,
        format: v.token === '{barcode}' ? 'ean13' : 'code128',
        showText: true,
        fontSize: 7.5,
      },
    };
    handleAddElement(newEl);
  };

  const handleInsertVariableIntoActive = (token: string) => {
    if (selectedIds.length !== 1) return;
    const el = template.elements_json.find((item) => item.id === selectedIds[0]);
    if (!el) return;

    if (el.type === 'text' || el.type === 'badge') {
      const current = el.props?.text || '';
      handleUpdateProps(el.id, { text: current ? `${current} ${token}` : token });
    } else if (el.type === 'barcode' || el.type === 'qrcode') {
      handleUpdateProps(el.id, { value: token });
    }
  };

  // Build hydrated template for preview
  const displayTemplate = useMemo(() => {
    if (!previewMode) return template;

    const temItem = Boolean(selectedPreviewLot || selectedPreviewProduct);
    const pCode = selectedPreviewLot?.codigo || selectedPreviewProduct?.codigo || '1.13.035';
    const pName = selectedPreviewLot?.descricao || selectedPreviewProduct?.descricao || 'MÁSCARA THERMO RESTORE 250G';
    const pLot = selectedPreviewLot?.lote || '15527';
    const pEan = selectedPreviewLot?.codigo_barras || selectedPreviewProduct?.codigo_barras || (temItem ? '' : '7898553231964');
    const pDun = selectedPreviewLot?.codigo_barras_caixa || selectedPreviewProduct?.codigo_barras_caixa || (temItem ? '' : '17898553231961');
    const pBoxQty = selectedPreviewProduct?.quantidade_caixa
      ? `${selectedPreviewProduct.quantidade_caixa} un.`
      : '';
    const pFab = selectedPreviewLot?.data_producao || new Date().toLocaleDateString('pt-BR');
    const dVal = new Date();
    dVal.setFullYear(dVal.getFullYear() + 2);
    const pVal = dVal.toLocaleDateString('pt-BR');

    const hydratedElements = template.elements_json.map((el) => {
      const cloned = JSON.parse(JSON.stringify(el)) as LabelElement;

      if (cloned.type === 'text' || cloned.type === 'badge') {
        let text = (cloned.props.text || '') as string;
        text = text
          .replace(/{product_code}/g, pCode)
          .replace(/{product_name}/g, pName)
          .replace(/{lot}/g, pLot)
          .replace(/{manufacturing_date}/g, pFab)
          .replace(/{expiry_date}/g, pVal)
          .replace(/{barcode}/g, pEan)
          .replace(/{box_barcode}/g, pDun)
          .replace(/{box_qty}/g, pBoxQty)
          .replace(/{seq}/g, '01')
          .replace(/{total}/g, '60')
          .replace(/{box_sequence}/g, 'Caixa 01 de 60')
          .replace(/{company_name}/g, 'Nátum Cosméticos Ind. e Com. Ltda')
          .replace(/{brand_name}/g, 'NÁTUM COSMÉTICOS')
          .replace(/{company_cnpj}/g, '00.000.000/0001-00')
          .replace(/{company_city}/g, 'Franca - SP / Ind. Brasileira')
          .replace(/{company_sac}/g, 'sac@natumcosmeticos.com.br')
          .replace(/{date}/g, new Date().toLocaleDateString('pt-BR'));

        cloned.props.text = text;
      }

      if (cloned.type === 'barcode') {
        let val = (cloned.props.value || '') as string;
        if (val.includes('{barcode}')) val = pEan;
        else if (val.includes('{box_barcode}')) val = pDun;
        else if (val.includes('{product_code}')) val = pCode;
        else if (val.includes('{lot}')) val = pLot;
        cloned.props.value = val;
      }

      return cloned;
    });

    return {
      ...template,
      elements_json: hydratedElements,
    };
  }, [template, previewMode, selectedPreviewLot, selectedPreviewProduct]);

  // Save current template
  const handleSaveCurrent = async () => {
    try {
      setSaving(true);
      setStatusMessage(null);
      const saved = await labelsApi.saveTemplate(template);
      setTemplate(saved);
      setStatusMessage({ text: 'Modelo salvo com sucesso no catálogo!', type: 'success' });
    } catch (err: any) {
      setStatusMessage({ text: err.message || 'Erro ao salvar modelo.', type: 'error' });
    } finally {
      setSaving(false);
      setTimeout(() => setStatusMessage(null), 4000);
    }
  };

  // Save as new template
  // Modelos do banco por cima dos padrões (mesma regra da tela Etiquetas).
  const loadSavedTemplates = useCallback(async () => {
    try {
      const apiList = await labelsApi.listTemplates();
      setSavedTemplates(mesclarModelos(apiList));
    } catch (e) {
      console.warn('Erro ao carregar modelos da API:', e);
      setSavedTemplates(DEFAULT_LABEL_TEMPLATES);
    }
  }, []);

  useEffect(() => {
    if (isTemplatesModalOpen) void loadSavedTemplates();
  }, [isTemplatesModalOpen, loadSavedTemplates]);

  const saveTemplateCopy = async (tpl: LabelTemplate, name: string) => {
    // Cópia é modelo editável: sem a chave do sistema (a chave é única).
    const { id: _id, chave: _chave, ...rest } = tpl;
    const saved = await labelsApi.saveTemplate({ ...rest, name, is_default: false });
    await loadSavedTemplates();
    return saved;
  };

  const handleSaveAsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveAsName.trim()) return;

    try {
      setSaving(true);
      const newTpl: Partial<LabelTemplate> = {
        name: saveAsName.trim(),
        description: template.description || 'Modelo personalizado criado pelo usuário.',
        category: saveAsCategory || 'custom',
        width_mm: template.width_mm,
        height_mm: template.height_mm,
        orientation: template.orientation,
        elements_json: template.elements_json,
        is_default: false,
      };

      const saved = await labelsApi.saveTemplate(newTpl);
      setTemplate(saved);
      setIsSaveAsModalOpen(false);
      setSaveAsName('');
      setStatusMessage({ text: `Modelo "${saved.name}" salvo com sucesso!`, type: 'success' });
    } catch (err: any) {
      avisar(mensagemErroApi(err, 'Erro ao salvar novo modelo.'), 'erro');
    } finally {
      setSaving(false);
      setTimeout(() => setStatusMessage(null), 4000);
    }
  };

  const editorNav: SidebarItem[] = [
    { id: 'desenho', label: 'Desenho', icon: PenLine },
    { id: 'modelos', label: 'Modelos', icon: LayoutTemplate },
  ];

  const toolbar = (
      <ToolbarElements
        onAddElement={(el) => {
        handleAddElement(el);
        setPainelCelular(null);
      }}
        onOpenProductSearch={() => {
        setPainelCelular(null);
        setIsProductSearchOpen(true);
      }}
        onOpenTemplatesModal={() => {
        setPainelCelular(null);
        setIsTemplatesModalOpen(true);
      }}
        onOpenSystemVariablesModal={() => {
        setPainelCelular(null);
        setIsSystemVariablesModalOpen(true);
      }}
      />
  );

  const propriedades = (
      <ElementPropertiesPanel
        template={template}
        selectedIds={selectedIds}
        onSelectAll={handleSelectAll}
        onUpdateElement={handleUpdateElement}
        onUpdateProps={handleUpdateProps}
        onDeleteElement={handleDeleteElement}
        onDeleteMultipleElements={handleDeleteMultipleElements}
        onDuplicateElement={handleDuplicateElement}
        onAlignElement={handleAlignElement}
        onAlignGroup={handleAlignGroup}
        onTemplateChange={(updates) => setTemplate((prev) => ({ ...prev, ...updates }))}
        onOpenSystemVariablesModal={() => {
        setPainelCelular(null);
        setIsSystemVariablesModalOpen(true);
      }}
      />
  );

  return (
    <AppLayout
      studio
      moduleTitle="Editor"
      onBackToHub={onBackToHub || (() => {})}
      sidebarItems={editorNav}
      activeTab="desenho"
      onTabChange={(id) => {
        if (id === 'modelos') setIsTemplatesModalOpen(true);
      }}
      headerActions={
        <>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setPreviewMode(!previewMode)}
              className={`flex items-center gap-1.5 h-11 lg:h-8 px-3 shrink-0 whitespace-nowrap rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                previewMode
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
              title="Troca as tags {var} pelos dados do lote"
            >
              {previewMode ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              <span>Dados do lote</span>
            </button>
            {previewMode && (
              <select
                value={selectedPreviewLot?.id || ''}
                onChange={(e) => {
                  const match = productionLots.find((l) => String(l.id) === e.target.value);
                  if (match) setSelectedPreviewLot(match);
                }}
                className="h-11 lg:h-8 text-xs font-mono bg-white border border-zinc-200 rounded-lg px-2 focus:outline-none focus:border-zinc-900"
              >
                {productionLots.map((lot) => (
                  <option key={lot.id} value={lot.id}>
                    Lote {lot.lote} — {lot.codigo}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="h-5 w-px bg-zinc-200 shrink-0" />
          <button
            type="button"
            onClick={() => {
              setSaveAsName(`${template.name} (Cópia)`);
              setSaveAsCategory(template.category || 'custom');
              setIsSaveAsModalOpen(true);
            }}
            className="flex items-center gap-1.5 h-11 lg:h-8 px-3 shrink-0 whitespace-nowrap rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer transition-colors disabled:opacity-50"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            <span>Salvar como</span>
          </button>
          <button type="button" onClick={() => setIsPrintModalOpen(true)} className="flex items-center gap-1.5 h-11 lg:h-8 px-3 shrink-0 whitespace-nowrap rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer transition-colors disabled:opacity-50">
            <Printer className="h-3.5 w-3.5" />
            <span>Imprimir</span>
          </button>
          <button type="button" onClick={() => setIsSystemPrintModalOpen(true)} className="flex items-center gap-1.5 h-11 lg:h-8 px-3 shrink-0 whitespace-nowrap rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer transition-colors disabled:opacity-50">
            <span>Imprimir com lote</span>
          </button>
          <button
            type="button"
            onClick={handleSaveCurrent}
            disabled={saving}
            className="flex items-center gap-1.5 h-11 lg:h-8 px-4 shrink-0 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            <span>Salvar</span>
          </button>
        </>
      }
    >

      {/* Status Bar */}
      {statusMessage && (
        <div
          className={`mx-3 lg:mx-6 mt-3 p-3 rounded-xl border text-xs font-bold flex items-center justify-between animate-in fade-in duration-150 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-red-50 text-red-800 border-red-200'
          }`}
        >
          <span>{statusMessage.text}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="font-bold underline text-[11px] cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Main Studio Area */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Toolbar */}
        {!celular && toolbar}

        {/* Central Canvas Studio */}
        <div className="flex-1 flex flex-col bg-zinc-200/70 overflow-hidden relative">
          {/* Studio Top Control Bar */}
          <div className="bg-white border-b border-zinc-200 px-3 lg:px-4 py-2 lg:py-2.5 flex flex-wrap items-center justify-between gap-2 lg:gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-2 lg:gap-3">
              <div className="flex items-center gap-1 bg-zinc-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={historyIndex === 0}
                  className="p-3 lg:p-1.5 text-zinc-600 hover:text-zinc-900 hover:bg-white rounded-lg disabled:opacity-30 cursor-pointer transition-colors"
                  title="Desfazer (Ctrl+Z)"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={historyIndex >= history.length - 1}
                  className="p-3 lg:p-1.5 text-zinc-600 hover:text-zinc-900 hover:bg-white rounded-lg disabled:opacity-30 cursor-pointer transition-colors"
                  title="Refazer (Ctrl+Y)"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
              </div>

              <div className="hidden sm:block h-4 w-[1px] bg-zinc-200" />

              {/* Zoom Controls */}
              <div className="flex items-center gap-1 bg-zinc-100 p-1 rounded-xl text-xs font-bold text-zinc-700">
                <button
                  type="button"
                  onClick={() => setZoomScale((z) => Math.max(0.6, z - 0.15))}
                  className="min-h-11 min-w-11 flex items-center justify-center lg:min-h-0 lg:min-w-0 lg:p-1 hover:bg-white rounded-md cursor-pointer"
                  title="Diminuir Zoom"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="px-1.5 font-mono">{Math.round(zoomScale * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoomScale((z) => Math.min(2.5, z + 0.15))}
                  className="min-h-11 min-w-11 flex items-center justify-center lg:min-h-0 lg:min-w-0 lg:p-1 hover:bg-white rounded-md cursor-pointer"
                  title="Aumentar Zoom"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Grid & Snap */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setViewRotation((v) => (v + 90) % 360)}
                  className={`p-3 lg:p-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                    viewRotation
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                  }`}
                  title="Girar a visão de edição 90° (não muda o que imprime)"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline text-[11px]">Girar visão{viewRotation ? ` ${viewRotation}°` : ''}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowGrid(!showGrid)}
                  className={`p-3 lg:p-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                    showGrid
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                  }`}
                  title="Alternar Grade Milimétrica"
                >
                  <Grid className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline text-[11px]">Grade</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSnapToGrid(!snapToGrid)}
                  className={`p-3 lg:p-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                    snapToGrid
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                  }`}
                  title="Alinhar Automaticamente à Grade"
                >
                  <Magnet className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline text-[11px]">Encaixe</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-bold text-zinc-700 truncate">{template.name}</span>
              <span className="text-[11px] font-mono bg-zinc-100 text-zinc-600 px-2 py-0.5 rounded-md font-semibold">
                {template.width_mm}x{template.height_mm}mm ({template.orientation})
              </span>
            </div>
          </div>

          {/* Canvas Area */}
          <div className="flex-1 min-h-0 overflow-auto p-1 lg:p-8 flex items-start lg:items-center justify-center">
            <LabelCanvas
              template={displayTemplate}
              selectedIds={selectedIds}
              onSelectElement={handleSelectElement}
              onUpdateElement={handleUpdateElement}
              onUpdateMultipleElements={handleUpdateMultipleElements}
              onDeleteElement={handleDeleteElement}
              onDeleteMultipleElements={handleDeleteMultipleElements}
              zoomScale={zoomScale}
              showGrid={showGrid}
              snapToGrid={snapToGrid}
              viewRotation={viewRotation}
            />
          </div>
        </div>

        {/* Right Properties Panel */}
        {!celular && propriedades}
      </div>

      {/* Celular: barra de baixo abre os painéis em Drawer */}
      {celular && (
        <div className="shrink-0 grid grid-cols-2 gap-2 p-2 bg-white border-t border-zinc-200 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => setPainelCelular('elementos')}
            className="h-11 flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-700 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Adicionar</span>
          </button>
          <button
            type="button"
            onClick={() => setPainelCelular('propriedades')}
            className="h-11 flex items-center justify-center gap-1.5 rounded-lg bg-zinc-900 text-xs font-semibold text-white cursor-pointer"
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span>Propriedades{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}</span>
          </button>
        </div>
      )}
      {celular && painelCelular === 'elementos' && (
        <Drawer onClose={() => setPainelCelular(null)} title="Adicionar elemento" size="sm">
          {toolbar}
        </Drawer>
      )}
      {celular && painelCelular === 'propriedades' && (
        <Drawer
          onClose={() => setPainelCelular(null)}
          title={selectedIds.length === 0 ? 'Etiqueta' : 'Propriedades'}
          size="sm"
        >
          {propriedades}
        </Drawer>
      )}

      {/* MODAL: System Variables Library */}
      <SystemVariablesModal
        isOpen={isSystemVariablesModalOpen}
        onClose={() => setIsSystemVariablesModalOpen(false)}
        onInsertAsText={handleInsertVariableAsText}
        onInsertAsBarcode={handleInsertVariableAsBarcode}
        onInsertIntoActiveElement={handleInsertVariableIntoActive}
        hasActiveElement={selectedIds.length === 1}
      />

      {/* MODAL: Product Search */}
      <ProductSearchModal
        isOpen={isProductSearchOpen}
        onClose={() => setIsProductSearchOpen(false)}
        onSelectProduct={(prod) => {
          setSelectedPreviewProduct({
            codigo: prod.code,
            descricao: prod.name,
            codigo_barras: prod.barcode ?? null,
            categoria: prod.category ?? null,
          });
          setIsProductSearchOpen(false);
        }}
      />

      {/* MODAL: Templates Manager */}
      <TemplatesManagerModal
        isOpen={isTemplatesModalOpen}
        onClose={() => setIsTemplatesModalOpen(false)}
        savedTemplates={savedTemplates}
        activeTemplateId={template.id}
        onSelectTemplate={(tpl) => {
          setTemplate(tpl);
          setIsTemplatesModalOpen(false);
        }}
        onDeleteTemplate={(id) => {
          pedirMotivoExclusao({
            titulo: 'Excluir modelo de etiqueta',
            alvo: `Modelo "${savedTemplates.find((t) => t.id === id)?.name ?? id}"`,
            executar: async (motivo) => {
              await labelsApi.deleteTemplate(id, motivo);
              await loadSavedTemplates();
            },
          });
        }}
        onDuplicateTemplate={async (tpl) => {
          try {
            await saveTemplateCopy(tpl, `${tpl.name} (cópia)`);
          } catch (err: any) {
            avisar(mensagemErroApi(err, 'Erro ao duplicar modelo.'), 'erro');
          }
        }}
        onImportTemplate={async (tpl) => {
          try {
            setTemplate(await saveTemplateCopy(tpl, tpl.name));
            setIsTemplatesModalOpen(false);
          } catch (err: any) {
            avisar(mensagemErroApi(err, 'Erro ao importar modelo.'), 'erro');
          }
        }}
      />

      {/* MODAL: Print with System Data */}
      <PrintWithSystemDataModal
        template={template}
        isOpen={isSystemPrintModalOpen}
        onClose={() => setIsSystemPrintModalOpen(false)}
      />

      {/* MODAL: Simple Quick Print */}
      <PrintModal
        template={template}
        isOpen={isPrintModalOpen}
        onClose={() => setIsPrintModalOpen(false)}
      />

      {/* Salvar como: painel lateral */}
      {isSaveAsModalOpen && (
        <Drawer
          onClose={() => setIsSaveAsModalOpen(false)}
          title="Salvar como novo modelo"
          subtitle="O modelo atual não é alterado"
          size="sm"
          footer={
            <div className="flex justify-end gap-2 p-3">
              <button type="button" onClick={() => setIsSaveAsModalOpen(false)} className="flex items-center gap-1.5 h-11 lg:h-8 px-3 shrink-0 whitespace-nowrap rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer transition-colors disabled:opacity-50">
                Cancelar
              </button>
              <button
                type="submit"
                form="salvar-como-form"
                disabled={saving}
                className="h-8 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Salvando...' : 'Salvar modelo'}
              </button>
            </div>
          }
        >
          <form id="salvar-como-form" onSubmit={handleSaveAsSubmit} className="p-4 space-y-4">
            <div>
              <label className="text-[11px] text-zinc-500 block mb-1">Nome do modelo</label>
              <input
                type="text"
                required
                autoFocus
                value={saveAsName}
                onChange={(e) => setSaveAsName(e.target.value)}
                className="w-full h-8 px-2.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-900"
              />
            </div>
            <div>
              <label className="text-[11px] text-zinc-500 block mb-1">Família no catálogo</label>
              <select
                value={saveAsCategory}
                onChange={(e) => setSaveAsCategory(e.target.value)}
                className="w-full h-8 px-2 text-xs border border-zinc-200 rounded-lg bg-white focus:outline-none focus:border-zinc-900"
              >
                {Object.entries(FAMILIAS).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </form>
        </Drawer>
      )}
      {aviso}
    </AppLayout>
  );
}
