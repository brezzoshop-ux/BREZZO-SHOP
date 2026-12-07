import { consultar, pool, registrarLogSync } from '@/lib/db';
import { obterConfig } from '@/lib/config';
import { importarLinhas, type LinhaProduto, type RelatorioImportacao } from '@/services/importar-fornecedor';
import { cotacaoDolar, r2, taxaImportacao, type DetalheProduto, type Plataforma, type ResultadoFornecedor } from '@/services/plataformas/comum';
import { buscarCJ, detalheCJ } from '@/services/plataformas/cj';
import { buscarAliExpress, detalheAliExpress } from '@/services/plataformas/aliexpress';

/**
 * Busca de fornecedores de dropshipping nas plataformas conectadas, com nota de confiança,
 * e importação do produto escolhido como rascunho (preço calculado com a sua margem).
 */

export const NOME_PLATAFORMA: Record<Plataforma, string> = { cj: 'CJ Dropshipping', aliexpress: 'AliExpress' };

export async function plataformasConectadas(): Promise<Plataforma[]> {
  const [cj, aeKey, aeSecret, aeToken, aeRefresh] = await Promise.all([
    obterConfig('CJ_API_KEY'), obterConfig('ALIEXPRESS_APP_KEY'), obterConfig('ALIEXPRESS_APP_SECRET'),
    obterConfig('ALIEXPRESS_ACCESS_TOKEN'), obterConfig('ALIEXPRESS_REFRESH_TOKEN'),
  ]);
  const lista: Plataforma[] = [];
  if (cj) lista.push('cj');
  if (aeKey && aeSecret && (aeToken || aeRefresh)) lista.push('aliexpress');
  return lista;
}

export interface ResultadoBusca {
  resultados: ResultadoFornecedor[];
  erros: { plataforma: Plataforma; mensagem: string }[];
}

export async function buscarFornecedores(termo: string): Promise<ResultadoBusca> {
  const plataformas = await plataformasConectadas();
  const buscadores: Record<Plataforma, (t: string) => Promise<ResultadoFornecedor[]>> = { cj: buscarCJ, aliexpress: buscarAliExpress };
  const respostas = await Promise.allSettled(plataformas.map((p) => buscadores[p](termo)));
  const erros: ResultadoBusca['erros'] = [];
  const resultados = respostas.flatMap((r, i) => {
    if (r.status === 'fulfilled') return r.value;
    const msg = (r.reason as Error).message;
    erros.push({
      plataforma: plataformas[i],
      mensagem: /fetch failed|ENOTFOUND|ETIMEDOUT|aborted|timeout/i.test(msg)
        ? 'Sem resposta da plataforma agora. Tente de novo em alguns minutos.'
        : msg,
    });
    return [];
  });
  resultados.sort((a, b) => b.confianca - a.confianca || a.custoTotal - b.custoTotal);
  return { resultados, erros };
}

async function detalhe(plataforma: Plataforma, id: string, enviaDoBrasil: boolean | null): Promise<DetalheProduto> {
  return plataforma === 'cj' ? detalheCJ(id, enviaDoBrasil) : detalheAliExpress(id);
}

/** Fornecedor interno que representa a plataforma (CJ) ou a loja do AliExpress. */
async function fornecedorDaPlataforma(plataforma: Plataforma, det: DetalheProduto): Promise<string> {
  const lojaId = det.lojaId ?? plataforma;
  const [existente] = await consultar<{ id: string }>(
    `SELECT id FROM fornecedores WHERE api_config->>'plataforma' = $1 AND api_config->>'loja_id' = $2 LIMIT 1`,
    [plataforma, lojaId],
  );
  if (existente) return existente.id;
  const nome = plataforma === 'cj' ? 'CJ Dropshipping' : `AliExpress · ${det.lojaNome ?? lojaId}`;
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO fornecedores (nome, tipo_integracao, prazo_postagem_dias, api_config)
     VALUES ($1, 'api', $2, $3) RETURNING id`,
    [nome, det.enviaDoBrasil ? 2 : 5, JSON.stringify({ plataforma, loja_id: lojaId })],
  );
  return rows[0].id;
}

async function linhasDoDetalhe(plataforma: Plataforma, id: string, det: DetalheProduto): Promise<LinhaProduto[]> {
  const dolar = det.moeda === 'USD' ? await cotacaoDolar() : 1;
  const taxa = det.enviaDoBrasil ? 0 : await taxaImportacao();
  const estoquePadrao = Number(await obterConfig('ESTOQUE_PADRAO_PLATAFORMA')) || 10;
  const skuPai = `${plataforma === 'cj' ? 'CJ' : 'AE'}-${id}`.toUpperCase().slice(0, 60);
  return det.variacoes.map((v, n) => ({
    linha: n + 1,
    sku: v.sku.slice(0, 80),
    skuPai,
    titulo: det.titulo.slice(0, 200),
    descricao: det.descricao,
    categoria: null,
    cor: v.cor,
    corHex: null,
    tamanho: v.tamanho,
    custo: r2(v.precoOriginal * dolar * (1 + taxa)),
    estoque: v.estoque ?? estoquePadrao,
    imagens: n === 0 ? det.imagens : (v.imagem?.startsWith('https://') ? [v.imagem] : []),
    gtin: null,
    pesoGramas: null,
  }));
}

export async function importarDaPlataforma(
  plataforma: Plataforma, id: string, enviaDoBrasil: boolean | null,
): Promise<RelatorioImportacao> {
  const det = await detalhe(plataforma, id, enviaDoBrasil);
  if (enviaDoBrasil !== null && det.enviaDoBrasil === null) det.enviaDoBrasil = enviaDoBrasil;
  if (!det.variacoes.length) throw new Error('A plataforma não devolveu variações com preço para este produto.');
  const fornecedorId = await fornecedorDaPlataforma(plataforma, det);
  const rel = await importarLinhas(fornecedorId, await linhasDoDetalhe(plataforma, id, det), plataforma);
  await pool.query(
    `UPDATE produtos SET plataforma_origem = $2, id_na_plataforma = $3, envia_do_brasil = $4 WHERE sku_pai = $1`,
    [`${plataforma === 'cj' ? 'CJ' : 'AE'}-${id}`.toUpperCase(), plataforma, id, det.enviaDoBrasil],
  );
  return rel;
}

/** Sincronização diária: atualiza custo e estoque dos produtos vindos de plataformas. */
export async function sincronizarPlataformas(limite = 40) {
  const produtos = await consultar<{ fornecedor_id: string; plataforma_origem: Plataforma; id_na_plataforma: string; envia_do_brasil: boolean | null }>(
    `SELECT fornecedor_id, plataforma_origem, id_na_plataforma, envia_do_brasil FROM produtos
      WHERE plataforma_origem IS NOT NULL AND status <> 'arquivado'
      ORDER BY atualizado_em LIMIT $1`,
    [limite],
  );
  let ok = 0;
  const erros: string[] = [];
  for (const p of produtos) {
    try {
      const det = await detalhe(p.plataforma_origem, p.id_na_plataforma, p.envia_do_brasil);
      if (det.enviaDoBrasil === null) det.enviaDoBrasil = p.envia_do_brasil;
      await importarLinhas(p.fornecedor_id, await linhasDoDetalhe(p.plataforma_origem, p.id_na_plataforma, det), `${p.plataforma_origem}:sync`);
      await pool.query(`UPDATE produtos SET atualizado_em = now() WHERE plataforma_origem = $1 AND id_na_plataforma = $2`,
        [p.plataforma_origem, p.id_na_plataforma]);
      ok++;
    } catch (erro) {
      erros.push(`${p.plataforma_origem} ${p.id_na_plataforma}: ${(erro as Error).message}`);
    }
  }
  if (produtos.length) {
    await registrarLogSync({
      direcao: 'entrada', origem: 'plataformas:sync', entidade: 'catalogo', status: erros.length ? (ok ? 'parcial' : 'erro') : 'sucesso',
      mensagem: `${ok} de ${produtos.length} produtos de plataformas atualizados.`, detalhes: erros.length ? { erros } : undefined,
    });
  }
  return { atualizados: ok, erros };
}
