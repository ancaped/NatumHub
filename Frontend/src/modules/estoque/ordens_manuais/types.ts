export type ManualOrderKind = 'entrada' | 'saida';

export type ManualOrderDraftItem = {
  itemCode: string;
  description: string;
  unit: string;
  qty?: number;
};

/** Pré-preenchimento enviado por outra tela (Estoque / Contagem) ao abrir Ordens Manuais. */
export type ManualOrderPrefill = {
  kind: ManualOrderKind;
  recordType?: string;
  partnerName?: string;
  notes?: string;
  items: ManualOrderDraftItem[];
};
