import { NextRequest, NextResponse } from 'next/server';
import { consultar, pool } from '@/lib/db';
import {
  conferirSenha, conferirTotp, novoTokenSessao,
  HORAS_SESSAO, MAX_TENTATIVAS_LOGIN, MINUTOS_BLOQUEIO_LOGIN,
} from '@/lib/seguranca/admin-auth';
import { ipDoCliente, limitarRequisicoes, verificarTurnstile } from '@/lib/seguranca/protecao';

/**
 * POST /api/admin/login  { email, senha, codigo2fa, turnstileToken }
 * Senha + código do app autenticador. 5 erros bloqueiam a conta por 15 min.
 */
export async function POST(req: NextRequest) {
  const limite = await limitarRequisicoes(req, 'login_admin', 10, 15 * 60);
  if (limite) return limite;

  const ip = ipDoCliente(req);
  const { email, senha, codigo2fa, turnstileToken } = (await req.json().catch(() => ({}))) as Record<string, string>;
  if (!(await verificarTurnstile(turnstileToken, ip, { liberarSemChave: true }))) {
    return NextResponse.json({ erro: 'Verificação anti-robô falhou.' }, { status: 403 });
  }

  const negar = () => NextResponse.json({ erro: 'E-mail, senha ou código inválidos.' }, { status: 401 });
  const [u] = await consultar<{
    id: string; senha_hash: string; totp_segredo: string | null; tentativas_falhas: number; bloqueado_ate: Date | null;
  }>('SELECT id, senha_hash, totp_segredo, tentativas_falhas, bloqueado_ate FROM usuarios_admin WHERE email = $1 AND ativo', [email ?? '']);

  if (!u) return negar();
  if (u.bloqueado_ate && u.bloqueado_ate > new Date()) {
    return NextResponse.json({ erro: 'Conta temporariamente bloqueada por excesso de tentativas.' }, { status: 423 });
  }

  const ok = (await conferirSenha(senha ?? '', u.senha_hash)) && !!u.totp_segredo && conferirTotp(u.totp_segredo, codigo2fa ?? '');
  if (!ok) {
    const falhas = u.tentativas_falhas + 1;
    await pool.query(
      `UPDATE usuarios_admin
          SET tentativas_falhas = CASE WHEN $2::int >= $3::int THEN 0 ELSE $2::int END,
              bloqueado_ate     = CASE WHEN $2::int >= $3::int THEN now() + make_interval(mins => $4::int) END
        WHERE id = $1`,
      [u.id, falhas, MAX_TENTATIVAS_LOGIN, MINUTOS_BLOQUEIO_LOGIN],
    );
    await pool.query(`INSERT INTO auditoria_admin (usuario_id, acao, ip) VALUES ($1, 'login.falhou', $2)`, [u.id, ip]);
    return negar();
  }

  const { token, hash } = novoTokenSessao();
  await pool.query(
    `INSERT INTO sessoes_admin (token_hash, usuario_id, ip, user_agent, expira_em)
     VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5::int))`,
    [hash, u.id, ip, req.headers.get('user-agent'), HORAS_SESSAO],
  );
  await pool.query(`UPDATE usuarios_admin SET tentativas_falhas = 0, bloqueado_ate = NULL, ultimo_login_em = now() WHERE id = $1`, [u.id]);
  await pool.query(`INSERT INTO auditoria_admin (usuario_id, acao, ip) VALUES ($1, 'login.sucesso', $2)`, [u.id, ip]);

  const resp = NextResponse.json({ ok: true });
  resp.cookies.set('brezzo_sessao', token, {
    httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: HORAS_SESSAO * 3600,
  });
  return resp;
}
