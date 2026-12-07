import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { exigirAdmin } from '@/lib/seguranca/protecao';
import { novoEstado, PLATAFORMAS_OAUTH, urlAutorizacao, urlRetorno, type PlataformaOAuth } from '@/lib/oauth';

/** GET /api/integracoes/:plataforma/conectar — leva o dono à tela de autorização da plataforma. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ plataforma: string }> }) {
  const admin = await exigirAdmin(req, ['dono']);
  if (admin instanceof NextResponse) return admin;
  const { plataforma } = await ctx.params;
  if (!PLATAFORMAS_OAUTH.includes(plataforma as PlataformaOAuth)) {
    return NextResponse.json({ erro: 'Plataforma desconhecida.' }, { status: 404 });
  }
  const estado = novoEstado();
  await pool.query(`DELETE FROM oauth_estados WHERE expira_em < now()`);
  await pool.query(`INSERT INTO oauth_estados (estado, plataforma, usuario_id) VALUES ($1, $2, $3)`,
    [estado, plataforma, admin.id === 'sistema' ? null : admin.id]);
  try {
    return NextResponse.redirect(await urlAutorizacao(plataforma as PlataformaOAuth, urlRetorno(req, plataforma as PlataformaOAuth), estado));
  } catch (erro) {
    return NextResponse.redirect(new URL(`/admin/canais?erro=${encodeURIComponent((erro as Error).message)}`, req.url));
  }
}
