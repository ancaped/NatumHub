/**
 * Extração padronizada de mensagens amigáveis de erro vindas da API / rede / ERP.
 * Nunca exibe objetos crus ou stack traces para o usuário final.
 */

export function extrairMensagemCorpoApi(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const obj = body as Record<string, unknown>;

  if (obj.erro && typeof obj.erro === 'object') {
    const msg = (obj.erro as Record<string, unknown>).mensagem;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  }
  if (typeof obj.error === 'string' && obj.error.trim()) {
    return obj.error.trim();
  }
  if (typeof obj.message === 'string' && obj.message.trim()) {
    return obj.message.trim();
  }
  return null;
}

export function mensagemPorStatusHttp(status: number): string | null {
  switch (status) {
    case 0:
      return 'Sem comunicação com o servidor do Nexus. Verifique a rede ou se o serviço está ativo.';
    case 401:
      return 'Sua sessão expirou. Faça login novamente para continuar.';
    case 403:
      return 'Você não tem permissão para executar esta ação.';
    case 404:
      return 'Registro ou rota não encontrada.';
    case 409:
      return 'Esta ação conflita com o estado atual dos dados.';
    case 502:
    case 503:
    case 504:
      return 'O servidor ou a integração com o ERP demorou para responder. Tente novamente em instantes.';
    default:
      if (status >= 500) {
        return 'Erro interno no servidor. Tente novamente ou contate o suporte.';
      }
      return null;
  }
}

/**
 * Converte qualquer erro capturado (`ApiError`, `Response`, `Error`, `unknown`)
 * em uma mensagem limpa em português pronta para UI (`useAviso`, banners ou modais).
 */
export function mensagemErroApi(
  erro: unknown,
  fallback = 'Não foi possível concluir a operação.',
): string {
  if (erro && typeof erro === 'object') {
    const reg = erro as Record<string, unknown>;
    const bodyMsg = extrairMensagemCorpoApi(reg.body);
    if (bodyMsg) return bodyMsg;

    const status = typeof reg.status === 'number' ? reg.status : null;
    if (status !== null && status >= 500) {
      return mensagemPorStatusHttp(status) || fallback;
    }

    if (erro instanceof Error) {
      const m = erro.message.trim();
      if (m === 'Failed to fetch' || m.startsWith('NetworkError')) {
        return mensagemPorStatusHttp(0) || fallback;
      }
      if (m && !m.startsWith('{') && !m.startsWith('[')) {
        return m;
      }
    }

    if (status !== null) {
      return mensagemPorStatusHttp(status) || fallback;
    }
  }

  if (typeof erro === 'string' && erro.trim()) {
    const m = erro.trim();
    if (!m.startsWith('{') && !m.startsWith('[')) return m;
  }

  return fallback;
}
