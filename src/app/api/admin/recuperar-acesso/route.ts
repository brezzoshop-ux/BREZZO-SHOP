import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { consultar, pool } from '@/lib/db';
import { gerarHashSenha, gerarSegredoTotp, urlCadastroTotp } from '@/lib/seguranca/admin-auth';
import { ipDoCliente, limitarRequisicoes } from '@/lib/seguranca/protecao';

/**
 * POST /api/admin/recuperar-acesso { chave, email, senha }
 * O dono perdeu o código do app autenticador (ou a senha): com a chave de instalação (ADMIN_TOKEN)
 * define senha nova e gera uma chave de 2 fatores nova. Encerra todas as sessões abertas.
 */
export async function POST(req: NextRequest) {
  const limite = await limitarRequisicoes(req, 'recuperar_acesso', 5, 15 * 60).catch(() => null);
  if (limite) return limite;

  const { chave, email, senha } = (await req.json().catch(() => ({}))) as Record<string, string>;
  const token = process.env.ADMIN_TOKEN;
  if (!token || !chave || chave.length !== token.length || !timingSafeEqual(Buffer.from(chave), Buffer.from(token))) {
    return NextResponse.json({ erro: 'Chave de instalação incorreta.' }, { status: 401 });
  }
  if ((senha ?? '').length < 12) return NextResponse.json({ erro: 'A senha precisa ter pelo menos 12 caracteres.' }, { status: 400 });

  let donos: { id: string; email: string }[];
  try {
    donos = await consultar<{ id: string; email: string }>(`SELECT id, email FROM usuarios_admin WHERE papel = 'dono' AND ativo`);
  } catch {
    return NextResponse.json({ erro: 'As tabelas do banco ainda não foram criadas. Abra /admin/instalar.' }, { status: 503 });
  }
  if (!donos.length) {
    return NextResponse.json({ erro: 'Ainda não existe acesso do dono. Use "Criar o acesso do dono".' }, { status: 404 });
  }
  const dono = donos.find((d) => d.email.toLowerCase() === String(email ?? '').trim().toLowerCase());
  if (!dono) return NextResponse.json({ erro: 'Este e-mail não é o do dono do painel.' }, { status: 404 });

  const segredo = gerarSegredoTotp();
  await pool.query(
    `UPDATE usuarios_admin SET senha_hash = $2, totp_segredo = $3, tentativas_falhas = 0, bloqueado_ate = NULL WHERE id = $1`,
    [dono.id, await gerarHashSenha(senha), segredo]);
  await pool.query(`DELETE FROM sessoes_admin WHERE usuario_id = $1`, [dono.id]);
  await pool.query(`INSERT INTO auditoria_admin (usuario_id, acao, entidade, entidade_id, ip) VALUES ($1, 'admin.acesso_recuperado', 'usuarios_admin', $1, $2)`,
    [dono.id, ipDoCliente(req)]).catch(() => {});

  return NextResponse.json({ ok: true, segredo, link: urlCadastroTotp(dono.email.toLowerCase(), segredo) });
}
