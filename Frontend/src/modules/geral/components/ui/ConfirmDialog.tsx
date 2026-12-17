import React from 'react';
import Modal from './Modal';
import { Button } from './Button';

interface ConfirmDialogProps {
  aberto: boolean;
  titulo: string;
  mensagem: React.ReactNode;
  confirmarTexto?: string;
  cancelarTexto?: string;
  variante?: 'padrao' | 'perigo';
  carregando?: boolean;
  onConfirmar: () => void | Promise<void>;
  onFechar: () => void;
}

/**
 * Caixa de confirmação acessível em cima de `<Modal>` (substitui `window.confirm`/`alert`).
 */
export function ConfirmDialog({
  aberto,
  titulo,
  mensagem,
  confirmarTexto = 'Confirmar',
  cancelarTexto = 'Cancelar',
  variante = 'padrao',
  carregando = false,
  onConfirmar,
  onFechar,
}: ConfirmDialogProps) {
  return (
    <Modal isOpen={aberto} onClose={onFechar} title={titulo} size="sm">
      <div className="space-y-4">
        <div className="text-xs sm:text-sm text-zinc-700 leading-relaxed">{mensagem}</div>
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-zinc-200">
          <Button variant="secondary" onClick={onFechar} disabled={carregando}>
            {cancelarTexto}
          </Button>
          <Button
            variant={variante === 'perigo' ? 'danger' : 'primary'}
            loading={carregando}
            onClick={onConfirmar}
          >
            {confirmarTexto}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
