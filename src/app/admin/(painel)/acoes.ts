'use server';

import { revalidatePath } from 'next/cache';
import { consultar, pool } from '@/lib/db';
import { exigirAdminAcao, registrarAuditoria } from '@/lib/admin/sessao';
import { CANAIS } from '@/lib/admin/canais';
import { salvarConfig } from '@/lib/config';
import { importarDaPlataforma } from '@/services/busca-fornecedores';
import { executarRadar } from '@/services/radar-oportunidades';
import { importarPedidosML, publicarNoMercadoLivre, sincronizarAnunciosML } from '@/services/marketplaces/mercado-livre';
import type { ConteudoSeo } from '@/lib/ia/prompts';
import { importarCatalogo, sincronizarFeed, type RelatorioImportacao } from '@/services/importar-fornecedor';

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

// ---------------------------------------------------------------------
// Fornecedores (dropshipping)
// ---------------------------------------------------------------------

export interface EstadoImportacao {
  ok: boolean;
  mensagem: string;
  relatorio?: RelatorioImportacao;
}

/** Cadastra ou atualiza um fornecedor. */
export async function salvarFornecedor(_anterior: EstadoImportacao | null, formulario: FormData): Promise<EstadoImportacao> {
  const admin = await exigirAdminAcao();
  const texto = (campo: string) => String(formulario.get(campo) ?? '').trim() || null;
  const nome = texto('nome');
  if (!nome) return { ok: false, mensagem: 'Informe o nome do fornecedor.' };
  const feed = texto('feed_url');
  if (feed && !/^https:\/\//i.test(feed)) return { ok: false, mensagem: 'O link do feed precisa começar com https://' };
  const whatsapp = texto('whatsapp')?.replace(/\D/g, '') ?? null;
  const prazo = Math.max(0, Math.min(30, Number(formulario.get('prazo')) || 2));
  const id = texto('id');

  const valores = [nome, texto('cnpj'), texto('contato'), whatsapp ? (whatsapp.length <= 11 ? `55${whatsapp}` : whatsapp) : null,
    texto('email'), texto('uf')?.toUpperCase().slice(0, 2) ?? null, prazo, feed ? 'api' : 'planilha', JSON.stringify(feed ? { feed_url: feed } : {})];
  if (id) {
    await pool.query(
      `UPDATE fornecedores SET nome=$2, cnpj=$3, contato_nome=$4, contato_whatsapp=$5, contato_email=$6, uf_origem=$7,
              prazo_postagem_dias=$8, tipo_integracao=$9, api_config = (api_config - 'feed_url') || $10::jsonb WHERE id = $1`,
      [id, ...valores],
    );
  } else {
    await pool.query(
      `INSERT INTO fornecedores (nome, cnpj, contato_nome, contato_whatsapp, contato_email, uf_origem, prazo_postagem_dias, tipo_integracao, api_config)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
      valores,
    );
  }
  await registrarAuditoria(admin, id ? 'fornecedor.alterado' : 'fornecedor.criado', 'fornecedores', id ?? undefined, { nome });
  revalidatePath('/admin/fornecedores');
  return { ok: true, mensagem: `Fornecedor ${nome} salvo.` };
}

/** Importa a planilha CSV enviada para um fornecedor. */
export async function importarPlanilha(_anterior: EstadoImportacao | null, formulario: FormData): Promise<EstadoImportacao> {
  const admin = await exigirAdminAcao();
  const fornecedorId = String(formulario.get('fornecedor_id') ?? '');
  const arquivo = formulario.get('arquivo');
  if (!fornecedorId) return { ok: false, mensagem: 'Escolha o fornecedor.' };
  if (!(arquivo instanceof File) || arquivo.size === 0) return { ok: false, mensagem: 'Escolha o arquivo da planilha (.csv).' };
  if (arquivo.size > 8 * 1024 * 1024) return { ok: false, mensagem: 'Arquivo maior que 8 MB: divida a planilha em partes.' };
  try {
    const relatorio = await importarCatalogo(fornecedorId, await arquivo.text(), 'planilha');
    await registrarAuditoria(admin, 'fornecedor.planilha_importada', 'fornecedores', fornecedorId, { ...relatorio, erros: relatorio.erros.length });
    revalidatePath('/admin/fornecedores');
    revalidatePath('/admin/produtos');
    return { ok: relatorio.variacoes > 0, mensagem: relatorio.variacoes ? 'Importação concluída.' : 'Nenhum produto importado.', relatorio };
  } catch (erro) {
    return { ok: false, mensagem: (erro as Error).message };
  }
}

/** Baixa agora o feed do fornecedor (sem esperar a sincronização diária). */
export async function sincronizarFornecedorAgora(_anterior: EstadoImportacao | null, formulario: FormData): Promise<EstadoImportacao> {
  const admin = await exigirAdminAcao();
  const id = String(formulario.get('id') ?? '');
  const [f] = await consultar<{ feed: string | null }>(`SELECT api_config->>'feed_url' AS feed FROM fornecedores WHERE id = $1`, [id]);
  if (!f?.feed) return { ok: false, mensagem: 'Este fornecedor não tem link de feed cadastrado.' };
  try {
    const relatorio = await sincronizarFeed(id, f.feed);
    await registrarAuditoria(admin, 'fornecedor.feed_sincronizado', 'fornecedores', id);
    revalidatePath('/admin/fornecedores');
    revalidatePath('/admin/produtos');
    return { ok: true, mensagem: 'Sincronização concluída.', relatorio };
  } catch (erro) {
    return { ok: false, mensagem: (erro as Error).message };
  }
}

/**
 * Registra que o pedido foi feito no fornecedor (número do pedido dele e, se já tiver, o rastreio).
 * Quando todos os itens do pedido estão com o fornecedor, o pedido passa para "Enviado ao fornecedor".
 */
export async function registrarPedidoFornecedor(formulario: FormData) {
  const admin = await exigirAdminAcao(['dono', 'operador']);
  const pedidoId = String(formulario.get('pedido_id') ?? '');
  const fornecedorId = String(formulario.get('fornecedor_id') ?? '');
  const numero = String(formulario.get('numero') ?? '').trim().slice(0, 80);
  const rastreio = String(formulario.get('rastreio') ?? '').trim().toUpperCase().slice(0, 40);
  if (!pedidoId || !fornecedorId || !numero) return;

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query(
      `UPDATE pedido_itens SET pedido_fornecedor = $3, status_fornecedor = 'solicitado'
        WHERE pedido_id = $1 AND fornecedor_id = $2`,
      [pedidoId, fornecedorId, numero],
    );
    if (rastreio) {
      await cliente.query(`INSERT INTO envios (pedido_id, codigo_rastreio, status) VALUES ($1, $2, 'postado')`, [pedidoId, rastreio]);
    }
    await cliente.query(
      `UPDATE pedidos SET status = CASE WHEN $2::boolean THEN 'enviado'::status_pedido ELSE 'enviado_fornecedor'::status_pedido END
        WHERE id = $1 AND status = 'pago'
          AND NOT EXISTS (SELECT 1 FROM pedido_itens WHERE pedido_id = $1 AND pedido_fornecedor IS NULL)`,
      [pedidoId, Boolean(rastreio)],
    );
    await cliente.query('COMMIT');
  } catch (erro) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw erro;
  } finally {
    cliente.release();
  }
  await registrarAuditoria(admin, 'pedido.enviado_fornecedor', 'pedidos', pedidoId, { fornecedorId, numero, rastreio });
  revalidatePath('/admin/pedidos');
  revalidatePath('/admin');
}

// ---------------------------------------------------------------------
// Integrações (chaves de API salvas criptografadas no banco)
// ---------------------------------------------------------------------

export async function salvarChavesIntegracao(_anterior: EstadoImportacao | null, formulario: FormData): Promise<EstadoImportacao> {
  const admin = await exigirAdminAcao(['dono']);
  const canal = CANAIS.find((c) => c.codigo === formulario.get('codigo'));
  if (!canal) return { ok: false, mensagem: 'Integração desconhecida.' };
  const alteradas: string[] = [];
  try {
    for (const chave of canal.variaveis) {
      if (formulario.get(`remover_${chave}`) === 'on') {
        await salvarConfig(chave, null);
        alteradas.push(`${chave} (removida)`);
        continue;
      }
      const valor = String(formulario.get(chave) ?? '').trim();
      if (!valor) continue; // em branco = mantém a atual
      if (valor.length > 4000) return { ok: false, mensagem: `${chave}: valor grande demais.` };
      await salvarConfig(chave, valor, !(canal.publicas ?? []).includes(chave));
      alteradas.push(chave);
    }
  } catch (erro) {
    return { ok: false, mensagem: (erro as Error).message };
  }
  if (!alteradas.length) return { ok: false, mensagem: 'Nada para salvar: preencha ao menos um campo.' };
  // Nunca grava o valor na auditoria, só quais chaves mudaram
  await registrarAuditoria(admin, 'integracao.chaves_alteradas', 'configuracoes', canal.codigo, { chaves: alteradas });
  revalidatePath('/admin/canais');
  return { ok: true, mensagem: `Salvo: ${alteradas.join(', ')}.` };
}

/** Importa da CJ/AliExpress o produto escolhido na busca (entra como rascunho). */
export async function importarDaBusca(_anterior: EstadoImportacao | null, formulario: FormData): Promise<EstadoImportacao> {
  const admin = await exigirAdminAcao();
  const plataforma = formulario.get('plataforma');
  const id = String(formulario.get('id') ?? '');
  const envio = formulario.get('envia_do_brasil');
  if ((plataforma !== 'cj' && plataforma !== 'aliexpress') || !id) return { ok: false, mensagem: 'Produto inválido.' };
  try {
    const relatorio = await importarDaPlataforma(plataforma, id, envio === 'true' ? true : envio === 'false' ? false : null);
    await registrarAuditoria(admin, 'produto.importado_plataforma', 'produtos', `${plataforma}:${id}`);
    revalidatePath('/admin/produtos');
    return { ok: relatorio.variacoes > 0, mensagem: relatorio.variacoes ? `Importado com ${relatorio.variacoes} variação(ões). Está em Produtos como rascunho.` : 'Nada importado.', relatorio };
  } catch (erro) {
    return { ok: false, mensagem: (erro as Error).message };
  }
}

// ---------------------------------------------------------------------
// Mercado Livre (anúncios e pedidos)
// ---------------------------------------------------------------------

/** Publica o produto no Mercado Livre (ou, se já publicado, atualiza preço e estoque). */
export async function publicarProdutoML(_anterior: EstadoImportacao | null, formulario: FormData): Promise<EstadoImportacao> {
  const admin = await exigirAdminAcao();
  const id = String(formulario.get('id') ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, mensagem: 'Produto inválido.' };
  try {
    const r = await publicarNoMercadoLivre(id);
    await registrarAuditoria(admin, 'mercado_livre.publicado', 'produtos', id, { item: r.itemId });
    revalidatePath('/admin/produtos');
    return { ok: true, mensagem: [`Publicado no Mercado Livre (${r.itemId}).`, ...r.avisos].join(' ') };
  } catch (erro) {
    revalidatePath('/admin/produtos');
    return { ok: false, mensagem: (erro as Error).message };
  }
}

/** Categoria e atributos extras exigidos pelo Mercado Livre para um produto. */
export async function salvarAjustesML(_anterior: EstadoImportacao | null, formulario: FormData): Promise<EstadoImportacao> {
  const admin = await exigirAdminAcao();
  const id = String(formulario.get('id') ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, mensagem: 'Produto inválido.' };
  const categoria = String(formulario.get('categoria') ?? '').trim().toUpperCase();
  if (categoria && !/^MLB\d{2,12}$/.test(categoria)) return { ok: false, mensagem: 'Categoria deve ser como MLB1234.' };
  const atributos: Record<string, string> = {};
  for (const linha of String(formulario.get('atributos') ?? '').split('\n')) {
    const [chave, ...resto] = linha.split('=');
    const valor = resto.join('=').trim();
    if (!chave.trim() && !valor) continue;
    const idAttr = chave.trim().toUpperCase();
    if (!/^[A-Z0-9_]{2,60}$/.test(idAttr) || !valor) return { ok: false, mensagem: `Linha inválida: "${linha.trim()}". Use ID=valor, ex.: MATERIAL=Algodão` };
    atributos[idAttr] = valor.slice(0, 255);
  }
  await pool.query(`UPDATE produtos SET ml_categoria_id = $2, ml_atributos = $3 WHERE id = $1`,
    [id, categoria || null, JSON.stringify(atributos)]);
  await registrarAuditoria(admin, 'mercado_livre.ajustes', 'produtos', id, { categoria, atributos: Object.keys(atributos) });
  revalidatePath('/admin/produtos');
  return { ok: true, mensagem: 'Ajustes salvos. Clique em Publicar de novo.' };
}

/** Envia preço/estoque a todos os anúncios e busca vendas novas agora. */
export async function sincronizarMLAgora(_anterior: EstadoImportacao | null): Promise<EstadoImportacao> {
  const admin = await exigirAdminAcao();
  try {
    const anuncios = await sincronizarAnunciosML();
    const pedidos = await importarPedidosML(7);
    await registrarAuditoria(admin, 'mercado_livre.sincronizado', 'anuncios_canal');
    revalidatePath('/admin/produtos');
    revalidatePath('/admin/pedidos');
    const erros = [...anuncios.erros, ...pedidos.erros];
    return {
      ok: !erros.length,
      mensagem: `${anuncios.atualizados} anúncio(s) atualizado(s), ${pedidos.novos} venda(s) nova(s).`
        + (erros.length ? ` Erros: ${erros.slice(0, 3).join(' · ')}` : ''),
    };
  } catch (erro) {
    return { ok: false, mensagem: (erro as Error).message };
  }
}
