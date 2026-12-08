import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { PLATAFORMAS_OAUTH, trocarCodigo, urlRetorno, type PlataformaOAuth } from '@/lib/oauth';

/**
 * GET /api/integracoes/:plataforma/retorno?code=…&state=…
 * A plataforma devolve o dono para cá depois da autorização. O "state" de uso único prova
 * que foi o dono logado quem iniciou a conexão (o cookie do painel não vem em retornos de outros sites).
 */
function voltarAoPainel(mensagem: string, ok: boolean) {
  const destino = `/admin/canais?${ok ? 'conectado' : 'erro'}=${encodeURIComponent(mensagem)}`;
  // Página intermediária: a navegação seguinte parte do próprio site, então o cookie de sessão volta a valer
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${destino}">
<title>Voltando ao painel…</title></head><body style="font-family:system-ui;padding:40px">
<p>${ok ? 'Conta conectada!' : 'Não foi possível conectar.'} <a href="${destino}">Voltar ao painel</a></p></body></html>`;
  return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ plataforma: string }> }) {
  const { plataforma } = await ctx.params;
  if (!PLATAFORMAS_OAUTH.includes(plataforma as PlataformaOAuth)) return NextResponse.json({ erro: 'Plataforma desconhecida.' }, { status: 404 });
  const codigo = req.nextUrl.searchParams.get('code');
  const estado = req.nextUrl.searchParams.get('state') ?? '';

  const { rowCount } = await pool.query(
    `DELETE FROM oauth_estados WHERE estado = $1 AND plataforma = $2 AND expira_em > now()`, [estado, plataforma]);
  if (!rowCount) return voltarAoPainel('Autorização expirada ou inválida. Clique em Conectar de novo.', false);
  if (!codigo) return voltarAoPainel('A plataforma não autorizou o acesso.', false);

  try {
    await trocarCodigo(plataforma as PlataformaOAuth, codigo, urlRetorno(req, plataforma as PlataformaOAuth));
    await pool.query(`INSERT INTO auditoria_admin (acao, entidade, entidade_id) VALUES ('integracao.conectada', 'configuracoes', $1)`, [plataforma]);
    return voltarAoPainel(plataforma === 'aliexpress' ? 'AliExpress' : 'Mercado Livre', true);
  } catch (erro) {
    return voltarAoPainel((erro as Error).message, false);
  }
}
