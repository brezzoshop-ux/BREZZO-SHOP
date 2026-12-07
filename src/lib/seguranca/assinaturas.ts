import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verificação de assinatura dos webhooks do Mercado Pago.
 * Cabeçalho x-signature: "ts=1704908010,v1=<hmac-sha256-hex>"
 * Texto assinado: "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
 * Segredo: "Assinatura secreta" do painel Suas integrações → Webhooks.
 * Sem assinatura válida, qualquer pessoa poderia "aprovar" um pedido falso.
 */
export function verificarAssinaturaMercadoPago(opcoes: {
  xSignature: string | null;
  xRequestId: string | null;
  dataId: string | null;
  segredo: string;
  toleranciaSegundos?: number;
}): { valida: boolean; motivo?: string } {
  const { xSignature, xRequestId, dataId, segredo } = opcoes;
  if (!xSignature || !dataId) return { valida: false, motivo: 'Cabeçalho x-signature ou data.id ausente.' };

  const partes = Object.fromEntries(
    xSignature.split(',').map((p) => {
      const [k, ...v] = p.trim().split('=');
      return [k, v.join('=')];
    }),
  );
  const ts = partes.ts;
  const v1 = partes.v1;
  if (!ts || !v1) return { valida: false, motivo: 'Formato de x-signature inválido.' };

  // Evita reenvio de notificações antigas capturadas (replay)
  const tolerancia = opcoes.toleranciaSegundos ?? 600;
  const tsSeg = ts.length > 10 ? Number(ts) / 1000 : Number(ts);
  if (Math.abs(Date.now() / 1000 - tsSeg) > tolerancia) {
    return { valida: false, motivo: 'Notificação fora da janela de tempo permitida.' };
  }

  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  let manifesto = `id:${id};`;
  if (xRequestId) manifesto += `request-id:${xRequestId};`;
  manifesto += `ts:${ts};`;

  const esperado = createHmac('sha256', segredo).update(manifesto).digest('hex');
  const a = Buffer.from(esperado, 'hex');
  const b = Buffer.from(v1, 'hex');
  const valida = a.length === b.length && timingSafeEqual(a, b);
  return valida ? { valida } : { valida, motivo: 'Assinatura não confere.' };
}

/** Assinatura HMAC genérica para webhooks do hub/fornecedor que usam segredo compartilhado. */
export function verificarHmacGenerico(corpo: string, assinaturaHex: string | null, segredo: string): boolean {
  if (!assinaturaHex) return false;
  const esperado = createHmac('sha256', segredo).update(corpo).digest();
  const recebido = Buffer.from(assinaturaHex.replace(/^sha256=/, ''), 'hex');
  return esperado.length === recebido.length && timingSafeEqual(esperado, recebido);
}
