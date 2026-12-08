import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { consultar, pool } from '@/lib/db';
import { hashToken } from '@/lib/seguranca/admin-auth';

/** IP real do visitante (Cloudflare → Render → app). */
export function ipDoCliente(req: NextRequest): string {
  return (
    req.headers.get('cf-connecting-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
    req.headers.get('x-real-ip') ??
    '0.0.0.0'
  );
}

/**
 * Limite de requisições por IP e rota, guardado no PostgreSQL (funciona com várias instâncias).
 * Retorna uma resposta 429 pronta quando o limite estoura, ou null se pode seguir.
 */
export async function limitarRequisicoes(
  req: NextRequest,
  rota: string,
  maximo: number,
  janelaSegundos: number,
): Promise<NextResponse | null> {
  const chave = `${rota}:${ipDoCliente(req)}`;
  const [linha] = await consultar<{ contador: number }>('SELECT fn_contar_requisicao($1, $2) AS contador', [chave, janelaSegundos]);
  if ((linha?.contador ?? 0) > maximo) {
    return NextResponse.json(
      { erro: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' },
      { status: 429, headers: { 'Retry-After': String(janelaSegundos) } },
    );
  }
  return null;
}

/**
 * Cloudflare Turnstile: verificação "não sou robô" invisível, gratuita e sem
 * quebra-cabeça de imagens. Usar no checkout, no login e no cadastro.
 */
export async function verificarTurnstile(
  token: string | null | undefined, ip: string, opcoes: { liberarSemChave?: boolean } = {},
): Promise<boolean> {
  const segredo = process.env.TURNSTILE_SECRET;
  if (!segredo) {
    console.warn('[segurança] TURNSTILE_SECRET não configurado: verificação anti-robô desativada.');
    // No login do painel ainda há senha + código de 2 fatores + bloqueio por tentativas
    return opcoes.liberarSemChave === true || process.env.NODE_ENV !== 'production';
  }
  if (!token) return false;
  try {
    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: segredo, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await resp.json()) as { success: boolean };
    return json.success === true;
  } catch {
    console.error('[segurança] Falha ao consultar o Turnstile.');
    return false;
  }
}

export interface AdminLogado {
  id: string;
  nome: string;
  papel: 'dono' | 'operador' | 'atendimento';
}

/**
 * Exige login no painel. Aceita:
 *  - cookie de sessão "brezzo_sessao" (pessoas, com senha + 2FA)
 *  - Authorization: Bearer <ADMIN_TOKEN> (integrações e jobs internos)
 */
export async function exigirAdmin(
  req: NextRequest,
  papeis: AdminLogado['papel'][] = ['dono', 'operador'],
): Promise<AdminLogado | NextResponse> {
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const tokenSistema = process.env.ADMIN_TOKEN;
  if (bearer && tokenSistema && bearer.length === tokenSistema.length &&
      timingSafeEqual(Buffer.from(bearer), Buffer.from(tokenSistema))) {
    return { id: 'sistema', nome: 'Integração', papel: 'dono' };
  }

  const cookie = req.cookies.get('brezzo_sessao')?.value;
  if (cookie) {
    const [u] = await consultar<AdminLogado>(
      `SELECT u.id, u.nome, u.papel FROM sessoes_admin s JOIN usuarios_admin u ON u.id = s.usuario_id
        WHERE s.token_hash = $1 AND s.expira_em > now() AND u.ativo`,
      [hashToken(cookie)],
    );
    if (u) {
      if (!papeis.includes(u.papel)) return NextResponse.json({ erro: 'Seu perfil não tem permissão para esta ação.' }, { status: 403 });
      return u;
    }
  }
  return NextResponse.json({ erro: 'Acesso não autorizado.' }, { status: 401 });
}

/** Registra na auditoria quem mudou o quê (preço, pedido, configuração…). */
export async function auditar(
  admin: AdminLogado, req: NextRequest, acao: string,
  entidade?: string, entidadeId?: string, antes?: unknown, depois?: unknown,
) {
  await pool
    .query(
      `INSERT INTO auditoria_admin (usuario_id, acao, entidade, entidade_id, antes, depois, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [admin.id === 'sistema' ? null : admin.id, acao, entidade ?? null, entidadeId ?? null,
       antes ? JSON.stringify(antes) : null, depois ? JSON.stringify(depois) : null, ipDoCliente(req)],
    )
    .catch((e) => console.error('[auditoria] Falha ao registrar:', e.message));
}
