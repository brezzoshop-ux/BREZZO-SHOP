import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { consultar, pool } from '@/lib/db';
import { gerarHashSenha, gerarSegredoTotp, urlCadastroTotp } from '@/lib/seguranca/admin-auth';
import { emailValido } from '@/lib/seguranca/validacoes';
import { limitarRequisicoes } from '@/lib/seguranca/protecao';

/**
 * POST /api/admin/primeiro-acesso { chave, nome, email, senha }
 * Cria o PRIMEIRO usuário do painel (dono). Só funciona enquanto não existir nenhum usuário
 * e exige a chave ADMIN_TOKEN configurada na Vercel. Depois disso, fica desativado.
 */
export async function POST(req: NextRequest) {
  const limite = await limitarRequisicoes(req, 'primeiro_acesso', 5, 15 * 60).catch(() => null);
  if (limite) return limite;

  const { chave, nome, email, senha } = (await req.json().catch(() => ({}))) as Record<string, string>;
  const token = process.env.ADMIN_TOKEN;
  if (!token || !chave || chave.length !== token.length || !timingSafeEqual(Buffer.from(chave), Buffer.from(token))) {
    return NextResponse.json({ erro: 'Chave de instalação incorreta.' }, { status: 401 });
  }

  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ erro: 'Banco de dados não ligado ao site: na Vercel, abra Storage → Create Database → Neon → Connect e faça Redeploy.' }, { status: 503 });
  }
  let total: string;
  try {
    [{ total }] = await consultar<{ total: string }>('SELECT COUNT(*) AS total FROM usuarios_admin');
  } catch {
    return NextResponse.json({ erro: 'As tabelas do banco ainda não foram criadas. Abra /admin/instalar, informe a mesma chave e clique em Instalar.' }, { status: 503 });
  }
  if (Number(total) > 0) {
    return NextResponse.json({ erro: 'O acesso do dono já foi criado. Entre pelo login ou, se não tem o código do celular, use /admin/recuperar-acesso.' }, { status: 409 });
  }
  if (!nome?.trim() || !emailValido(email)) {
    return NextResponse.json({ erro: 'Informe nome e e-mail válidos.' }, { status: 400 });
  }
  if ((senha ?? '').length < 12) {
    return NextResponse.json({ erro: 'A senha precisa ter pelo menos 12 caracteres.' }, { status: 400 });
  }

  const segredo = gerarSegredoTotp();
  await pool.query(
    `INSERT INTO usuarios_admin (nome, email, senha_hash, totp_segredo, papel) VALUES ($1,$2,$3,$4,'dono')`,
    [nome.trim(), email.trim().toLowerCase(), await gerarHashSenha(senha), segredo],
  );
  await pool.query(`INSERT INTO auditoria_admin (acao, entidade, depois) VALUES ('admin.primeiro_acesso', 'usuarios_admin', $1)`,
    [JSON.stringify({ email })]);

  return NextResponse.json({ ok: true, segredo, link: urlCadastroTotp(email.trim().toLowerCase(), segredo) });
}
