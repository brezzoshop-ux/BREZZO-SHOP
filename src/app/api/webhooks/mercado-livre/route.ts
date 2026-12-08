import { after, NextRequest, NextResponse } from 'next/server';
import { pool, registrarLogSync } from '@/lib/db';
import { obterConfig } from '@/lib/config';
import { processarPedidoML } from '@/services/marketplaces/mercado-livre';

/**
 * POST /api/webhooks/mercado-livre — notificações do Mercado Livre (tópico orders_v2).
 *
 * O ML não assina as notificações, então o corpo NUNCA é usado como verdade: só pegamos o ID
 * e consultamos a venda na API com o nosso token (que só enxerga vendas da nossa conta).
 * Responde 200 na hora (o ML exige resposta rápida) e processa em seguida.
 */
export const maxDuration = 60;

interface Notificacao { resource?: string; topic?: string; user_id?: number | string; application_id?: number | string; sent?: string }

export async function POST(req: NextRequest) {
  const n = (await req.json().catch(() => ({}))) as Notificacao;
  const [appId, usuario] = await Promise.all([obterConfig('ML_CLIENT_ID'), obterConfig('ML_USER_ID')]);

  // Notificação de outro aplicativo ou de outra conta: ignora (sem erro, para o ML não reenviar)
  if (!appId || String(n.application_id) !== appId || (usuario && String(n.user_id) !== usuario)) {
    return NextResponse.json({ ok: true, ignorado: true });
  }
  const id = /^\/orders\/(\d{5,20})$/.exec(n.resource ?? '')?.[1];
  if (n.topic !== 'orders_v2' || !id) return NextResponse.json({ ok: true, ignorado: true });

  const idEvento = `${n.resource}:${n.sent ?? Date.now()}`;
  const { rowCount } = await pool.query(
    `INSERT INTO webhooks_recebidos (origem, id_evento, tipo_evento, payload) VALUES ('mercado_livre', $1, $2, $3)
     ON CONFLICT (origem, id_evento) DO NOTHING`,
    [idEvento, n.topic, JSON.stringify(n)],
  );
  if (!rowCount) return NextResponse.json({ ok: true, duplicado: true });

  after(async () => {
    try {
      const resultado = await processarPedidoML(id);
      await pool.query(
        `UPDATE webhooks_recebidos SET processado = true, processado_em = now(), erro = NULL WHERE origem = 'mercado_livre' AND id_evento = $1`,
        [idEvento]);
      if (resultado === 'novo') console.info(`[webhook ML] venda ${id} registrada.`);
    } catch (erro) {
      const mensagem = (erro as Error).message;
      await pool.query(`UPDATE webhooks_recebidos SET erro = $2 WHERE origem = 'mercado_livre' AND id_evento = $1`, [idEvento, mensagem]);
      await registrarLogSync({ direcao: 'entrada', origem: 'mercado_livre', canal: 'mercado_livre', entidade: 'pedido', entidadeId: id,
        status: 'erro', mensagem: `Venda ${id} não registrada: ${mensagem}. O agendador diário tenta de novo.` });
    }
  });
  return NextResponse.json({ ok: true });
}
