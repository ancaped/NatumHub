import React from 'react';
import Drawer from '../../../geral/components/ui/Drawer';
import { BotaoAcao } from '../../../geral/components/ui/ReportKit';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  tokenInput: string;
  onChangeToken: (v: string) => void;
  onSalvar: () => void;
}

export function TokenTinyDrawer({
  isOpen,
  onClose,
  tokenInput,
  onChangeToken,
  onSalvar,
}: Props) {
  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title="Token da API Tiny (Realce E-commerce)"
      subtitle="Configuração exclusiva do supervisor · Nunca exibido após salvo"
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2">
          <BotaoAcao className="max-sm:min-h-[44px]" onClick={onClose}>
            Cancelar
          </BotaoAcao>
          <BotaoAcao
            primario
            className="max-sm:min-h-[44px]"
            disabled={tokenInput.trim().length < 12}
            onClick={onSalvar}
          >
            Pré-visualizar gravação
          </BotaoAcao>
        </div>
      }
    >
      <div className="space-y-3 text-xs">
        <p className="text-zinc-600">
          Cole o token da conta Tiny da <strong>Realce Cosméticos</strong>. Se a variável de
          ambiente <code>TINY_API_TOKEN</code> ou o arquivo <code>Saves/tiny_ecommerce.env</code>{' '}
          estiverem definidos no servidor, eles têm prioridade.
        </p>
        <div className="space-y-1.5">
          <label className="block font-semibold text-zinc-700">Novo token Tiny API v2</label>
          <input
            type="password"
            className="search-input w-full text-base md:text-xs"
            style={{ paddingLeft: 10 }}
            placeholder="Cole aqui o token da API Tiny..."
            value={tokenInput}
            onChange={(e) => onChangeToken(e.target.value)}
          />
        </div>
      </div>
    </Drawer>
  );
}
