'use server';

import { revalidatePath } from 'next/cache';
import { pool } from '@/lib/db';
import { exigirAdminAcao, registrarAuditoria } from '@/lib/admin/sessao';
import { executarRadar } from '@/services/radar-oportunidades';
import type { ConteudoSeo } from '@/lib/ia/prompts';

/** Aprovar ou descartar uma oportunidade do radar. */
export async function decidirOportunidade(formulario: FormData) {
  const admin = await exigirAdminAcao();
  const id = Number(formulario.get('id'));
  const status = formulario.get('status');
  if (!id || (status !== 'aprovada' && status !== 'descartada')) return;
  await pool.query(
    `UPDATE oportunidades_produto SET status = $2, decidido_por = $3, decidido_em = now() WHERE id = $1`,
    [id, status, admin.id === 'sistema' ? null : admin.id],
  );
  await registrarAuditoria(admin, `oportunidade.${status}`, 'oportunidades_produto', String(id));
  revalidatePath('/admin/oportunidades');
  revalidatePath('/admin');
}

/** Roda o radar na hora, sem esperar o agendamento diário. */
export async function rodarRadarAgora() {
  const admin = await exigirAdminAcao(['dono']);
  const r = await executarRadar();
  await registrarAuditoria(admin, 'radar.executado_manual', 'oportunidades_produto', undefined, r);
  revalidatePath('/admin/oportunidades');
}

/** Ativar, pausar ou arquivar um produto na loja. */
export async function mudarStatusProduto(formulario: FormData) {
  const admin = await exigirAdminAcao();
  const id = String(formulario.get('id') ?? '');
  const status = String(formulario.get('status') ?? '');
  if (!id || !['ativo', 'pausado', 'arquivado'].includes(status)) return;
  await pool.query(`UPDATE produtos SET status = $2 WHERE id = $1`, [id, status]);
  await registrarAuditoria(admin, `produto.${status}`, 'produtos', id);
  revalidatePath('/admin/produtos');
  revalidatePath('/');
}

/** Aplica no produto o texto de SEO mais recente gerado pela IA. */
export async function aprovarConteudoIA(formulario: FormData) {
  const admin = await exigirAdminAcao();
  const id = String(formulario.get('id') ?? '');
  if (!id) return;
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const { rows } = await cliente.query<{ id: string; conteudo: ConteudoSeo }>(
      `SELECT id, conteudo FROM conteudos_ia WHERE produto_id = $1 AND tipo = 'seo_catalogo'
        ORDER BY versao DESC LIMIT 1`,
      [id],
    );
    const ultimo = rows[0];
    if (!ultimo) throw new Error('Nenhum conteúdo gerado para este produto.');
    const c = ultimo.conteudo;
    await cliente.query(
      `UPDATE produtos SET titulo = $2, descricao_html = $3, meta_title = $4, meta_description = $5,
              palavras_chave = $6, conteudo_ia_aprovado = true WHERE id = $1`,
      [id, c.titulo_loja, c.descricao_html, c.meta_title, c.meta_description, c.palavras_chave],
    );
    await cliente.query(`UPDATE conteudos_ia SET aprovado = true, aprovado_por = $2 WHERE id = $1`, [ultimo.id, admin.nome]);
    await cliente.query('COMMIT');
  } catch (erro) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw erro;
  } finally {
    cliente.release();
  }
  await registrarAuditoria(admin, 'produto.conteudo_ia_aprovado', 'produtos', id);
  revalidatePath('/admin/produtos');
}

/** Cliente pediu para sair (respondeu SAIR): remove o consentimento de marketing. */
export async function removerConsentimento(formulario: FormData) {
  const admin = await exigirAdminAcao(['dono', 'operador', 'atendimento']);
  const id = String(formulario.get('id') ?? '');
  if (!id) return;
  await pool.query(`UPDATE clientes SET aceita_marketing = false WHERE id = $1`, [id]);
  await registrarAuditoria(admin, 'cliente.consentimento_removido', 'clientes', id);
  revalidatePath('/admin/clientes');
}

/** Marca que o cliente recebeu uma oferta agora (para não mandar mensagem demais). */
export async function registrarContato(formulario: FormData) {
  const admin = await exigirAdminAcao(['dono', 'operador', 'atendimento']);
  const id = String(formulario.get('id') ?? '');
  if (!id) return;
  await pool.query(`UPDATE clientes SET ultimo_contato_em = now() WHERE id = $1`, [id]);
  await registrarAuditoria(admin, 'cliente.oferta_enviada', 'clientes', id);
  revalidatePath('/admin/clientes');
}
