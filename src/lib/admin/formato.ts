export const reais = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === '' ? '—'
    : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const porcentagem = (v: number | string | null | undefined) =>
  v === null || v === undefined ? '—' : `${(Number(v) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

export const dataHora = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : '—';

export const ROTULO_STATUS_PEDIDO: Record<string, string> = {
  aguardando_pagamento: 'Aguardando pagamento', pago: 'Pago', enviado_fornecedor: 'Enviado ao fornecedor',
  em_separacao: 'Em separação', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado', devolvido: 'Devolvido',
};

export const ROTULO_CANAL: Record<string, string> = {
  loja_propria: 'Loja própria', tiktok_shop: 'TikTok Shop', shopee: 'Shopee', amazon: 'Amazon', mercado_livre: 'Mercado Livre',
};
