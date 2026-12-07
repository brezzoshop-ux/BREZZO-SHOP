import { NextRequest, NextResponse } from 'next/server';
import { consultar, pool, registrarLogSync } from '@/lib/db';
import { verificarAssinaturaMercadoPago } from '@/lib/seguranca/assinaturas';
import { bloquearDadosDoPedido } from '@/lib/seguranca/coletar-sinais';

/**
 * POST /api/webhooks/mercado-pago
 *
 * Proteções contra "pagamento falso":
 *  1. Assinatura HMAC (x-signature) obrigatória
 *  2. Idempotência: o mesmo evento nunca é processado duas vezes
 *  3. NUNCA confia no corpo da notificação: consulta o pagamento na API do Mercado Pago
 *  4. Confere se o valor pago é igual ao total do pedido
 *  5. Pedido marcado para revisão antifraude NÃO é enviado ao fornecedor automaticamente
 *  6. Chargeback → abre contestação e bloqueia CPF, e-mail, telefone, IP e aparelho
 */
export async function POST(req: NextRequest) {
  const segredo = process.env.MERCADO_PAGO_WEBHOOK_SECRET;
  const corpoTexto = await req.text();
  const corpo = JSON.parse(corpoTexto || '{}');
  const dataId = req.nextUrl.searchParams.get('data.id') ?? corpo?.data?.id ?? null;
  const tipo: string = corpo?.type ?? req.nextUrl.searchParams.get('type') ?? '';

  if (!segredo) {
    console.error('[webhook MP] MERCADO_PAGO_WEBHOOK_SECRET não configurado: notificação rejeitada.');
    return NextResponse.json({ erro: 'Webhook não configurado.' }, { status: 500 });
  }
  const assinatura = verificarAssinaturaMercadoPago({
    xSignature: req.headers.get('x-signature'),
    xRequestId: req.headers.get('x-request-id'),
    dataId: dataId ? String(dataId) : null,
    segredo,
  });
  if (!assinatura.valida) {
    await registrarLogSync({ direcao: 'entrada', origem: 'mercado_pago', entidade: 'webhook', status: 'erro',
      mensagem: `Webhook rejeitado: ${assinatura.motivo}`, detalhes: { dataId, tipo } });
    return NextResponse.json({ erro: 'Assinatura inválida.' }, { status: 401 });
  }

  // Idempotência
  const idEvento = `${tipo}:${dataId}:${corpo?.action ?? ''}`;
  const { rowCount } = await pool.query(
    `INSERT INTO webhooks_recebidos (origem, id_evento, tipo_evento, payload)
     VALUES ('mercado_pago', $1, $2, $3) ON CONFLICT (origem, id_evento) DO NOTHING`,
    [idEvento, tipo, corpoTexto],
  );
  if (!rowCount) return NextResponse.json({ ok: true, duplicado: true });

  try {
    if (tipo === 'payment') await processarPagamento(String(dataId));
    else if (tipo === 'chargebacks' || tipo === 'topic_chargebacks_wh') await processarChargeback(String(dataId));

    await pool.query(
      `UPDATE webhooks_recebidos SET processado = true, processado_em = now() WHERE origem = 'mercado_pago' AND id_evento = $1`,
      [idEvento],
    );
    return NextResponse.json({ ok: true });
  } catch (erro) {
    await pool.query(
      `UPDATE webhooks_recebidos SET erro = $2 WHERE origem = 'mercado_pago' AND id_evento = $1`,
      [idEvento, (erro as Error).message],
    );
    // 500 faz o Mercado Pago reenviar mais tarde
    return NextResponse.json({ erro: 'Falha ao processar notificação.' }, { status: 500 });
  }
}

async function apiMercadoPago(caminho: string) {
  const r = await fetch(`https://api.mercadopago.com${caminho}`, {
    headers: { Authorization: `Bearer ${process.env.MERCADO_PAGO_ACCESS_TOKEN}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) throw new Error(`Mercado Pago respondeu HTTP ${r.status} em ${caminho}`);
  return r.json();
}

async function processarPagamento(idPagamento: string) {
  const mp = await apiMercadoPago(`/v1/payments/${idPagamento}`);
  const pedidoId: string | undefined = mp.external_reference;
  if (!pedidoId) throw new Error('Pagamento sem external_reference.');

  const [pedido] = await consultar<{ total: string; status: string; status_risco: string | null }>(
    'SELECT total, status, status_risco FROM pedidos WHERE id = $1',
    [pedidoId],
  );
  if (!pedido) throw new Error(`Pedido ${pedidoId} não encontrado.`);

  const mapa: Record<string, string> = {
    approved: 'aprovado', rejected: 'recusado', cancelled: 'expirado', refunded: 'estornado', charged_back: 'estornado',
  };
  const statusPg = mapa[mp.status] ?? 'pendente';
  await pool.query(
    `UPDATE pagamentos SET status = $2::status_pagamento, aprovado_em = CASE WHEN $2::text = 'aprovado' THEN now() END,
            payload = $3 WHERE id_gateway = $1`,
    [idPagamento, statusPg, JSON.stringify({ status: mp.status, detalhe: mp.status_detail })],
  );

  if (mp.status === 'approved') {
    if (Math.abs(Number(mp.transaction_amount) - Number(pedido.total)) > 0.01) {
      await registrarLogSync({ direcao: 'entrada', origem: 'mercado_pago', entidade: 'pedido', entidadeId: pedidoId,
        status: 'erro', mensagem: `ALERTA: valor pago (R$ ${mp.transaction_amount}) diferente do total do pedido (R$ ${pedido.total}). Pedido retido.` });
      await pool.query(`UPDATE pedidos SET status_risco = 'revisar' WHERE id = $1`, [pedidoId]);
      return;
    }
    await pool.query(`UPDATE pedidos SET status = 'pago' WHERE id = $1 AND status = 'aguardando_pagamento'`, [pedidoId]);
    await pool.query(`UPDATE carrinhos SET status = 'convertido' WHERE id = (SELECT carrinho_id FROM pedidos WHERE id = $1)`, [pedidoId]);
    await pool.query(`UPDATE recuperacoes SET status_envio = 'cancelado' WHERE status_envio = 'agendado'
                        AND (pedido_id = $1 OR carrinho_id = (SELECT carrinho_id FROM pedidos WHERE id = $1))`, [pedidoId]);

    if (pedido.status_risco === 'revisar') {
      // Pago, mas fica parado até alguém aprovar no painel /admin/antifraude
      await registrarLogSync({ direcao: 'entrada', origem: 'mercado_pago', entidade: 'pedido', entidadeId: pedidoId,
        status: 'parcial', mensagem: 'Pagamento aprovado; pedido aguardando revisão antifraude antes de ir ao fornecedor.' });
    } else {
      // TODO Fase 1: enfileirar envio ao fornecedor e ao hub
      await registrarLogSync({ direcao: 'entrada', origem: 'mercado_pago', entidade: 'pedido', entidadeId: pedidoId,
        status: 'sucesso', mensagem: 'Pagamento aprovado; pedido liberado para o fornecedor.' });
    }
  } else if (['rejected', 'cancelled'].includes(mp.status)) {
    await pool.query(`UPDATE pedidos SET status = 'cancelado' WHERE id = $1 AND status = 'aguardando_pagamento'`, [pedidoId]);
  } else if (mp.status === 'charged_back') {
    await pool.query(`UPDATE pedidos SET status = 'cancelado' WHERE id = $1`, [pedidoId]);
    await bloquearDadosDoPedido(pedidoId, 'Chargeback no cartão');
  }
}

async function processarChargeback(idChargeback: string) {
  const cb = await apiMercadoPago(`/v1/chargebacks/${idChargeback}`);
  const idPagamento = cb.payments?.[0];
  const [pag] = await consultar<{ pedido_id: string }>('SELECT pedido_id FROM pagamentos WHERE id_gateway = $1', [String(idPagamento)]);
  if (!pag) throw new Error(`Chargeback ${idChargeback} sem pagamento correspondente.`);

  await pool.query(
    `INSERT INTO contestacoes (pedido_id, id_gateway, motivo, valor, prazo_resposta)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id_gateway) DO NOTHING`,
    [pag.pedido_id, idChargeback, cb.reason ?? null, cb.amount ?? 0, cb.date_documentation_deadline?.slice(0, 10) ?? null],
  );
  await bloquearDadosDoPedido(pag.pedido_id, 'Chargeback aberto');
  await registrarLogSync({ direcao: 'entrada', origem: 'mercado_pago', entidade: 'contestacao', entidadeId: pag.pedido_id,
    status: 'parcial', mensagem: 'Chargeback recebido: envie rastreio e comprovante de entrega antes do prazo.' });
}
