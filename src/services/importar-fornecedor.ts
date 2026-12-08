import { randomBytes } from 'node:crypto';
import { consultar, pool, registrarLogSync } from '@/lib/db';
import { aplicarTravaEstoque, type RegraEstoque } from '@/services/trava-estoque';
import { calcularComConfig, carregarConfigPrecificacao, salvarPrecosVariacao } from '@/services/precificacao-db';

/**
 * Importador de catálogo de fornecedor (dropshipping).
 *
 * Lê a planilha CSV do fornecedor (arquivo enviado no painel ou link de feed) e, para cada linha:
 *  - cria o produto como RASCUNHO (ou atualiza custo/estoque se já existir, pelo SKU);
 *  - agrupa cores/tamanhos do mesmo produto em variações;
 *  - aplica a trava de estoque (publica só uma parte do estoque real e zera abaixo do mínimo);
 *  - calcula o preço de venda com a margem alvo em todos os canais.
 * Nada vai para a loja sem você ativar o produto no painel.
 */

export interface LinhaProduto {
  linha: number;
  sku: string;
  skuPai: string;
  titulo: string;
  descricao: string | null;
  categoria: string | null;
  cor: string | null;
  corHex: string | null;
  tamanho: string | null;
  custo: number;
  estoque: number;
  imagens: string[];
  gtin: string | null;
  pesoGramas: number | null;
}

export interface RelatorioImportacao {
  linhasLidas: number;
  produtosNovos: number;
  produtosAtualizados: number;
  variacoes: number;
  semEstoque: number;
  custoAlterado: number;
  erros: string[];
}

// ---------- CSV ----------

/** Lê CSV com vírgula ou ponto e vírgula, aspas e quebras de linha dentro de aspas. */
export function lerCsv(texto: string): string[][] {
  const limpo = texto.replace(/^﻿/, '');
  const primeira = limpo.split(/\r?\n/, 1)[0];
  const sep = (primeira.match(/;/g)?.length ?? 0) > (primeira.match(/,/g)?.length ?? 0) ? ';'
    : (primeira.match(/\t/g)?.length ?? 0) > (primeira.match(/,/g)?.length ?? 0) ? '\t' : ',';
  const linhas: string[][] = [];
  let campo = '';
  let linha: string[] = [];
  let aspas = false;
  for (let i = 0; i < limpo.length; i++) {
    const c = limpo[i];
    if (aspas) {
      if (c === '"' && limpo[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && limpo[i + 1] === '\n') i++;
      linha.push(campo); campo = '';
      if (linha.some((v) => v.trim() !== '')) linhas.push(linha);
      linha = [];
    } else campo += c;
  }
  linha.push(campo);
  if (linha.some((v) => v.trim() !== '')) linhas.push(linha);
  return linhas;
}

const normalizar = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** Nomes de coluna aceitos (o fornecedor pode usar qualquer um destes). */
const COLUNAS: Record<keyof Omit<LinhaProduto, 'linha'>, string[]> = {
  sku: ['sku', 'codigo', 'cod', 'sku_variacao', 'referencia', 'ref', 'codigo_sku'],
  skuPai: ['sku_pai', 'codigo_pai', 'produto_pai', 'id_produto', 'grupo', 'modelo', 'sku_produto'],
  titulo: ['titulo', 'nome', 'produto', 'nome_produto', 'descricao_curta', 'title', 'name'],
  descricao: ['descricao', 'descricao_completa', 'detalhes', 'description'],
  categoria: ['categoria', 'departamento', 'category'],
  cor: ['cor', 'color', 'colour'],
  corHex: ['cor_hex', 'hex'],
  tamanho: ['tamanho', 'tam', 'size', 'numeracao', 'variacao'],
  custo: ['custo', 'preco_custo', 'preco', 'valor', 'preco_atacado', 'preco_fornecedor', 'cost', 'price'],
  estoque: ['estoque', 'quantidade', 'qtd', 'saldo', 'disponivel', 'stock'],
  imagens: ['imagens', 'imagem', 'fotos', 'foto', 'url_imagem', 'images', 'image', 'imagem_principal'],
  gtin: ['gtin', 'ean', 'codigo_barras', 'ean13'],
  pesoGramas: ['peso', 'peso_gramas', 'peso_g', 'weight'],
};

/** "R$ 1.234,56" → 1234.56 ; "42.90" → 42.9 */
export function lerNumero(v: string | undefined): number {
  if (!v) return NaN;
  let s = v.replace(/[^\d,.-]/g, '');
  if (s.includes(',') && s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  return Number(s);
}

export function interpretarPlanilha(texto: string): { linhas: LinhaProduto[]; erros: string[] } {
  const tabela = lerCsv(texto);
  if (tabela.length < 2) return { linhas: [], erros: ['A planilha está vazia ou sem cabeçalho.'] };
  const cabecalho = tabela[0].map(normalizar);
  const indice = Object.fromEntries(
    Object.entries(COLUNAS).map(([campo, nomes]) => [campo, cabecalho.findIndex((h) => nomes.includes(h))]),
  ) as Record<keyof typeof COLUNAS, number>;

  const erros: string[] = [];
  if (indice.titulo < 0) erros.push('Coluna de nome do produto não encontrada (use "titulo" ou "nome").');
  if (indice.custo < 0) erros.push('Coluna de custo não encontrada (use "custo" ou "preco_custo").');
  if (erros.length) return { linhas: [], erros };

  const linhas: LinhaProduto[] = [];
  tabela.slice(1).forEach((cols, i) => {
    const n = i + 2;
    const pegar = (campo: keyof typeof COLUNAS) => (indice[campo] >= 0 ? (cols[indice[campo]] ?? '').trim() : '');
    const titulo = pegar('titulo');
    const custo = lerNumero(pegar('custo'));
    if (!titulo) return erros.push(`Linha ${n}: sem nome do produto.`);
    if (!(custo > 0)) return erros.push(`Linha ${n} (${titulo}): custo inválido.`);
    const cor = pegar('cor') || null;
    const tamanho = pegar('tamanho') || null;
    // Sem coluna de SKU pai: tira o tamanho e a cor do fim do SKU ("CAM-01-PRETO-M" → "CAM-01"); sem SKU, usa o nome
    let skuSemVariacao = pegar('sku');
    for (const sufixo of [tamanho, cor]) {
      if (sufixo && skuSemVariacao.toUpperCase().endsWith(normalizar(sufixo).toUpperCase())) {
        skuSemVariacao = skuSemVariacao.slice(0, -normalizar(sufixo).length).replace(/[-_. ]+$/, '');
      }
    }
    const skuPai = (pegar('skuPai') || skuSemVariacao || normalizar(titulo).slice(0, 40)).toUpperCase();
    const sku = (pegar('sku') || [skuPai, cor, tamanho].filter(Boolean).map((x) => normalizar(x!)).join('-')).toUpperCase().slice(0, 80);
    const estoque = Math.max(0, Math.floor(lerNumero(pegar('estoque')) || 0));
    const hex = pegar('corHex');
    linhas.push({
      linha: n,
      sku,
      skuPai: skuPai.slice(0, 60),
      titulo: titulo.slice(0, 200),
      descricao: pegar('descricao') || null,
      categoria: pegar('categoria') || null,
      cor,
      corHex: /^#[0-9a-f]{6}$/i.test(hex) ? hex : null,
      tamanho,
      custo: Math.round(custo * 100) / 100,
      estoque,
      imagens: pegar('imagens').split(/[|\s,;]+/).filter((u) => /^https:\/\//i.test(u)).slice(0, 10),
      gtin: pegar('gtin').replace(/\D/g, '') || null,
      pesoGramas: Number.isFinite(lerNumero(pegar('pesoGramas'))) ? Math.round(lerNumero(pegar('pesoGramas'))) : null,
    });
  });
  return { linhas, erros };
}

// ---------- Gravação ----------

const slugBase = (s: string) => normalizar(s).replace(/_/g, '-').slice(0, 60) || 'produto';

async function regraEstoqueDoFornecedor(fornecedorId: string): Promise<RegraEstoque> {
  const [r] = await consultar<{ percentual_publicado: string; estoque_minimo_pausa: number; estoque_maximo_publicado: number | null }>(
    `SELECT percentual_publicado, estoque_minimo_pausa, estoque_maximo_publicado FROM regras_estoque
      WHERE ativo AND canal IS NULL AND (fornecedor_id = $1 OR fornecedor_id IS NULL)
      ORDER BY fornecedor_id NULLS LAST LIMIT 1`,
    [fornecedorId],
  );
  return r
    ? { percentualPublicado: Number(r.percentual_publicado), estoqueMinimoPausa: r.estoque_minimo_pausa, estoqueMaximoPublicado: r.estoque_maximo_publicado }
    : { percentualPublicado: 0.6, estoqueMinimoPausa: 3, estoqueMaximoPublicado: null };
}

export async function importarCatalogo(fornecedorId: string, texto: string, origem: string): Promise<RelatorioImportacao> {
  const { linhas, erros } = interpretarPlanilha(texto);
  return importarLinhas(fornecedorId, linhas, origem, erros);
}

/** Grava produtos já interpretados (planilha, feed ou API de plataforma de dropshipping). */
export async function importarLinhas(
  fornecedorId: string, linhas: LinhaProduto[], origem: string, erros: string[] = [],
): Promise<RelatorioImportacao> {
  const inicio = Date.now();
  const rel: RelatorioImportacao = {
    linhasLidas: linhas.length, produtosNovos: 0, produtosAtualizados: 0, variacoes: 0, semEstoque: 0, custoAlterado: 0, erros,
  };
  if (!linhas.length) return rel;

  const [regra, cfg] = await Promise.all([regraEstoqueDoFornecedor(fornecedorId), carregarConfigPrecificacao()]);
  const grupos = new Map<string, LinhaProduto[]>();
  for (const l of linhas) grupos.set(l.skuPai, [...(grupos.get(l.skuPai) ?? []), l]);

  const cliente = await pool.connect();
  try {
    for (const [skuPai, itens] of grupos) {
      const base = itens[0];
      try {
        await cliente.query('BEGIN');

        // Categoria (cria se não existir)
        let categoriaId: number | null = null;
        if (base.categoria) {
          const { rows } = await cliente.query<{ id: number }>(
            `INSERT INTO categorias (nome, slug) VALUES ($1, $2)
             ON CONFLICT (slug) DO UPDATE SET nome = categorias.nome RETURNING id`,
            [base.categoria, slugBase(base.categoria)],
          );
          categoriaId = rows[0].id;
        }

        // Produto: o SKU pai é único na loja inteira; se outro fornecedor já usa, recusa a linha
        const existente = await cliente.query<{ id: string; fornecedor_id: string }>(
          'SELECT id, fornecedor_id FROM produtos WHERE sku_pai = $1', [skuPai]);
        let produtoId: string;
        if (existente.rows[0]) {
          if (existente.rows[0].fornecedor_id !== fornecedorId) {
            throw new Error(`SKU ${skuPai} já pertence a outro fornecedor.`);
          }
          produtoId = existente.rows[0].id;
          await cliente.query(
            `UPDATE produtos SET titulo_fornecedor = $2, descricao_fornecedor = COALESCE($3, descricao_fornecedor),
                    categoria_id = COALESCE(categoria_id, $4), peso_gramas = COALESCE($5, peso_gramas) WHERE id = $1`,
            [produtoId, base.titulo, base.descricao, categoriaId, base.pesoGramas],
          );
          rel.produtosAtualizados++;
        } else {
          const slug = `${slugBase(base.titulo)}-${randomBytes(3).toString('hex')}`;
          const { rows } = await cliente.query<{ id: string }>(
            `INSERT INTO produtos (fornecedor_id, categoria_id, sku_pai, slug, titulo_fornecedor, descricao_fornecedor, titulo, peso_gramas, status)
             VALUES ($1,$2,$3,$4,$5,$6,$5,$7,'rascunho') RETURNING id`,
            [fornecedorId, categoriaId, skuPai, slug, base.titulo, base.descricao, base.pesoGramas],
          );
          produtoId = rows[0].id;
          const imagens = [...new Set(itens.flatMap((i) => i.imagens))].slice(0, 10);
          for (const [ordem, url] of imagens.entries()) {
            await cliente.query(
              `INSERT INTO produto_imagens (produto_id, url, url_original, texto_alt, ordem) VALUES ($1,$2,$2,$3,$4)`,
              [produtoId, url, base.titulo, ordem],
            );
          }
          rel.produtosNovos++;
        }

        // Variações + trava de estoque + preços em todos os canais
        for (const v of itens) {
          const trava = aplicarTravaEstoque(v.estoque, regra);
          if (trava.pausar) rel.semEstoque++;
          const { rows } = await cliente.query<{ id: string; custo_antigo: string | null }>(
            `WITH antigo AS (SELECT custo_fornecedor FROM produto_variacoes WHERE sku = $2)
             INSERT INTO produto_variacoes (produto_id, sku, sku_fornecedor, gtin, cor, cor_hex, tamanho,
                                            custo_fornecedor, estoque_fornecedor, estoque_publicado, estoque_atualizado_em)
             VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9, now())
             ON CONFLICT (sku) DO UPDATE SET
               custo_fornecedor = EXCLUDED.custo_fornecedor, estoque_fornecedor = EXCLUDED.estoque_fornecedor,
               estoque_publicado = EXCLUDED.estoque_publicado, estoque_atualizado_em = now(),
               gtin = COALESCE(EXCLUDED.gtin, produto_variacoes.gtin), cor_hex = COALESCE(EXCLUDED.cor_hex, produto_variacoes.cor_hex)
             RETURNING id, (SELECT custo_fornecedor FROM antigo) AS custo_antigo`,
            [produtoId, v.sku, v.gtin, v.cor, v.corHex, v.tamanho, v.custo, v.estoque, trava.estoquePublicado],
          );
          const { id: variacaoId, custo_antigo } = rows[0];
          if (custo_antigo !== null && Number(custo_antigo) !== v.custo) rel.custoAlterado++;
          // Sempre recalcula: pega custo novo e também margem/tarifas que você mudou nas regras
          await salvarPrecosVariacao(cliente, variacaoId, calcularComConfig(v.custo, cfg));
          rel.variacoes++;
        }
        await cliente.query('COMMIT');
      } catch (erro) {
        await cliente.query('ROLLBACK').catch(() => {});
        rel.erros.push(`Produto ${skuPai} (linha ${base.linha}): ${(erro as Error).message}`);
      }
    }
  } finally {
    cliente.release();
  }

  await registrarLogSync({
    direcao: 'entrada', origem: `fornecedor:${origem}`, entidade: 'catalogo', entidadeId: fornecedorId,
    status: rel.erros.length ? (rel.variacoes ? 'parcial' : 'erro') : 'sucesso',
    mensagem: `${rel.produtosNovos} novos, ${rel.produtosAtualizados} atualizados, ${rel.variacoes} variações, ${rel.semEstoque} sem estoque, ${rel.erros.length} erros.`,
    detalhes: rel.erros.length ? { erros: rel.erros.slice(0, 50) } : undefined,
    duracaoMs: Date.now() - inicio,
  });
  return rel;
}

/** Baixa o feed (CSV) do fornecedor pelo link cadastrado e importa. */
export async function sincronizarFeed(fornecedorId: string, url: string): Promise<RelatorioImportacao> {
  if (!/^https:\/\//i.test(url)) throw new Error('O link do feed precisa começar com https://');
  const resp = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!resp.ok) throw new Error(`O fornecedor respondeu HTTP ${resp.status} ao baixar o feed.`);
  const texto = await resp.text();
  if (texto.length > 15_000_000) throw new Error('Feed maior que 15 MB.');
  return importarCatalogo(fornecedorId, texto, 'feed');
}
