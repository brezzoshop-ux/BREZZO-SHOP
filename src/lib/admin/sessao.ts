import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { consultar, pool } from '@/lib/db';
import { hashToken } from '@/lib/seguranca/admin-auth';
import type { AdminLogado } from '@/lib/seguranca/protecao';

/**
 * Sessão do painel para páginas e server actions (as rotas de API usam exigirAdmin).
 */
export async function adminDaSessao(): Promise<AdminLogado | null> {
  const token = (await cookies()).get('brezzo_sessao')?.value;
  if (!token || !process.env.DATABASE_URL) return null;
  try {
    const [u] = await consultar<AdminLogado>(
      `SELECT u.id, u.nome, u.papel FROM sessoes_admin s JOIN usuarios_admin u ON u.id = s.usuario_id
        WHERE s.token_hash = $1 AND s.expira_em > now() AND u.ativo`,
      [hashToken(token)],
    );
    return u ?? null;
  } catch {
    return null;
  }
}

/** Usar no topo de páginas do painel: sem sessão válida, volta para o login. */
export async function exigirAdminPagina(papeis: AdminLogado['papel'][] = ['dono', 'operador', 'atendimento']) {
  const admin = await adminDaSessao();
  if (!admin) redirect('/admin/login');
  if (!papeis.includes(admin.papel)) redirect('/admin');
  return admin;
}

/** Usar no início de toda server action: lança erro se não houver permissão. */
export async function exigirAdminAcao(papeis: AdminLogado['papel'][] = ['dono', 'operador']) {
  const admin = await adminDaSessao();
  if (!admin || !papeis.includes(admin.papel)) throw new Error('Acesso não autorizado.');
  return admin;
}

export async function registrarAuditoria(
  admin: AdminLogado, acao: string, entidade?: string, entidadeId?: string, depois?: unknown,
) {
  const h = await headers();
  const ip = h.get('cf-connecting-ip') ?? h.get('x-forwarded-for')?.split(',')[0].trim() ?? null;
  await pool
    .query(
      `INSERT INTO auditoria_admin (usuario_id, acao, entidade, entidade_id, depois, ip) VALUES ($1,$2,$3,$4,$5,$6)`,
      [admin.id === 'sistema' ? null : admin.id, acao, entidade ?? null, entidadeId ?? null,
       depois ? JSON.stringify(depois) : null, ip],
    )
    .catch((e) => console.error('[auditoria] Falha ao registrar:', e.message));
}

/** Consulta tolerante: se a tabela ainda não existir (migração pendente), devolve o valor padrão. */
export async function consultarOuPadrao<T extends Record<string, unknown>>(
  sql: string, parametros: unknown[], padrao: T[],
): Promise<T[]> {
  try {
    return await consultar<T>(sql, parametros);
  } catch {
    return padrao;
  }
}
