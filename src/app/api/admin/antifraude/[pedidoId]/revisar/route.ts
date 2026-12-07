import { NextRequest, NextResponse } from 'next/server';
import { consultar, pool } from '@/lib/db';
import { bloquearDadosDoPedido } from '@/lib/seguranca/coletar-sinais';
import { auditar, exigirAdmin } from '@/lib/seguranca/protecao';

/**
 * GET  /api/admin/antifraude/:pedidoId/revisar  → análise e regras que dispararam
 * POST /api/admin/antifraude/:pedidoId/revisar  { decisao: "aprovar" | "recusar", bloquear?: boolean }
 *
 * Dica de revisão: ligue ou mande WhatsApp para o comprador confirmando o pedido.
 * Fraudador quase nunca atende.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ pedidoId: string }> }) {
  const admin = await exigirAdmin(req, ['dono', 'operador', 'atendimento']);
  if (admin instanceof NextResponse) return admin;
  const { pedidoId } = await ctx.params;
  const analises = await consultar(
    `SELECT pontuacao, decisao, regras_acionadas, decisao_final, revisado_por, criado_em
       FROM avaliacoes_risco WHERE pedido_id = $1 ORDER BY criado_em DESC`,
    [pedidoId],
  );
  return NextResponse.json({ pedidoId, analises });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ pedidoId: string }> }) {
  const admin = await exigirAdmin(req, ['dono', 'operador']);
  if (admin instanceof NextResponse) return admin;
  const { pedidoId } = await ctx.params;
  const { decisao, bloquear } = (await req.json().catch(() => ({}))) as { decisao?: string; bloquear?: boolean };
  if (decisao !== 'aprovar' && decisao !== 'recusar') {
    return NextResponse.json({ erro: 'Decisão deve ser "aprovar" ou "recusar".' }, { status: 400 });
  }

  await pool.query(
    `UPDATE avaliacoes_risco SET decisao_final = $2, revisado_por = $3, revisado_em = now()
      WHERE id = (SELECT id FROM avaliacoes_risco WHERE pedido_id = $1 ORDER BY criado_em DESC LIMIT 1)`,
    [pedidoId, decisao, admin.nome],
  );
  await pool.query(`UPDATE pedidos SET status_risco = $2 WHERE id = $1`, [pedidoId, decisao]);

  if (decisao === 'recusar') {
    // TODO: estornar o pagamento via API do Mercado Pago (POST /v1/payments/{id}/refunds)
    await pool.query(`UPDATE pedidos SET status = 'cancelado' WHERE id = $1`, [pedidoId]);
    if (bloquear) await bloquearDadosDoPedido(pedidoId, 'Fraude confirmada na revisão manual', admin.nome);
  }
  await auditar(admin, req, `antifraude.${decisao}`, 'pedido', pedidoId, null, { bloquear: !!bloquear });

  return NextResponse.json({ ok: true, pedidoId, decisao });
}
